(function initializeExplorer(global) {
    'use strict';

    const CLICK_LIMIT = 60;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const withoutHash = url => String(url).split('#')[0];

    // Runs in the page's own world: dialogs are refused and new windows only report their address.
    function tame() {
        window.alert = () => {};
        window.confirm = () => false;
        window.prompt = () => null;
        window.open = url => {
            if (url) document.documentElement.setAttribute('data-dc-opened', new URL(url, location.href).href);
            return null;
        };
    }

    // A dialog kept by the page can leave a script unanswered forever.
    function bounded(task, ms = 10000) {
        let timer;
        const late = new Promise((_, reject) => { timer = setTimeout(reject, ms, new Error('The page stopped answering.')); });
        return Promise.race([task, late]).finally(() => clearTimeout(timer));
    }

    async function inPage(tabId, func, args = []) {
        const [result] = await bounded(chrome.scripting.executeScript({ target: { tabId }, func, args }));
        return result?.result;
    }

    async function loaded(tabId) {
        for (let i = 0; i < 60; i++) {
            const tab = await chrome.tabs.get(tabId);
            if (tab.status === 'complete') return tab;
            await wait(250);
        }
        return chrome.tabs.get(tabId);
    }

    async function prepare(tabId) {
        await loaded(tabId);
        await bounded(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: 'MAIN', func: tame }));
        await bounded(chrome.scripting.executeScript({ target: { tabId }, files: [...global.CatClonerCapture.FILES] }));
        return inPage(tabId, () => CatClonerInteract.stamp());
    }

    // Chrome may never answer a script whose page navigated away, so leaving the page also ends the wait.
    async function unlessLeft(tabId, task) {
        let listener;
        let timer;
        const left = new Promise(resolve => {
            listener = (id, info) => { if (id === tabId && info.status === 'loading') resolve(null); };
            chrome.tabs.onUpdated.addListener(listener);
            timer = setTimeout(resolve, 8000, null);
        });
        try {
            return await Promise.race([task.catch(() => null), left]);
        } finally {
            chrome.tabs.onUpdated.removeListener(listener);
            clearTimeout(timer);
        }
    }

    const sameOrigin = (value, origin) => {
        try { return new URL(String(value).replace(/^blob:/, '')).origin === origin; } catch (_) { return false; }
    };

    // What a click starts outside the page: a download or a new tab. Both are stopped and reported.
    // A download counts only if it comes from the explored page, so the user's own are left alone.
    async function watchSideEffects(tabId, url, task) {
        const origin = new URL(url).origin;
        const found = {};
        const onDownload = item => {
            if (!sameOrigin(item.finalUrl || item.url, origin) || withoutHash(item.referrer) !== withoutHash(url)) return;
            found.download = item.finalUrl || item.url;
            chrome.downloads.cancel(item.id).catch(() => {}).then(() => chrome.downloads.erase({ id: item.id }));
        };
        const onTab = tab => {
            if (tab.openerTabId !== tabId) return;
            found.opened = tab.pendingUrl || tab.url;
            chrome.tabs.remove(tab.id).catch(() => {});
        };
        chrome.downloads.onCreated.addListener(onDownload);
        chrome.tabs.onCreated.addListener(onTab);
        try {
            const result = await task();
            return { result, ...found };
        } finally {
            chrome.downloads.onCreated.removeListener(onDownload);
            chrome.tabs.onCreated.removeListener(onTab);
        }
    }

    // `buttons` were stamped before the page was captured, so their numbers match the saved copy.
    // `seen` keeps the outcome of each button for the other pages that show it too.
    async function explore(tabId, url, buttons, { redact, seen, assertWanted }) {
        const rules = global.CatClonerClickRules;
        const links = global.CatClonerLinkEngine;
        const origin = new URL(url).origin;
        const found = { marks: [], fragments: [], links: [], attachments: [], assets: [], skipped: [] };
        const skip = (button, reason) => {
            const label = button.text || button.label || button.title || button.id || 'unnamed';
            found.skipped.push({ label: (redact ? global.CatClonerPrivacyEngine.redactText(label) : label).slice(0, 60), reason });
        };
        const mark = (id, attribute, value) => found.marks.push({ id, attribute, value });

        function apply(button, outcome) {
            if (outcome.kind === 'go') {
                (outcome.file ? found.attachments : found.links).push(outcome.url);
                mark(button.stampId, 'data-dc-go', outcome.url);
            } else if (outcome.kind === 'revealed') {
                const id = `dc-f${found.fragments.length + 1}`;
                found.fragments.push({ id, html: outcome.html });
                found.assets.push(...outcome.assets);
                found.links.push(...outcome.links);
                found.attachments.push(...outcome.attachments);
                mark(button.stampId, 'data-dc-show', id);
            }
        }

        // `id` in a description is the element's own id; the stamp number is its position.
        const list = buttons.map((button, stampId) => ({ ...button, stampId }));
        let clicks = 0;
        await global.CatClonerGuard.readOnly(tabId, new URL(url).hostname);
        try {
            let dirty = true;
            let current = [];
            for (const button of list) {
                assertWanted();
                const reason = rules.skipReason(button);
                if (reason) { if (reason !== 'link') skip(button, reason); continue; }
                const key = rules.signature(button);
                if (seen.has(key)) { apply(button, seen.get(key)); continue; }
                if (clicks >= CLICK_LIMIT) { skip(button, 'click limit'); continue; }
                clicks++;
                if (dirty) {
                    // Loaded again under the read-only rules, so sockets opened before them are gone.
                    await chrome.tabs.update(tabId, { url });
                    await wait(200);
                    try { current = await prepare(tabId); }
                    catch (_) { skip(button, 'page stopped answering'); continue; }
                    dirty = false;
                }
                const position = rules.matchButton(list, button.stampId, current);
                if (position < 0) { skip(button, 'changed'); continue; }
                const { result, download, opened } = await watchSideEffects(tabId, url, async () => {
                    const clicked = await unlessLeft(tabId, (async () => {
                        const result = await inPage(tabId, (id, expected) => CatClonerInteract.beginClick(id, expected),
                            [position, rules.signature(button)]);
                        if (result?.kind !== 'started') return result;
                        const deadline = Date.now() + 3000;
                        while (Date.now() < deadline) {
                            assertWanted();
                            await wait(100);
                            if (await inPage(tabId, () => CatClonerInteract.settled())) break;
                        }
                        return inPage(tabId, hide => CatClonerInteract.finishClick(hide), [redact]);
                    })());
                    await wait(200);
                    await loaded(tabId);
                    return clicked;
                });
                if (result?.kind === 'changed') { skip(button, 'changed'); dirty = true; continue; }
                const tab = await chrome.tabs.get(tabId);
                let outcome = { kind: 'none' };
                const target = download || opened || (withoutHash(tab.url) !== withoutHash(url) ? tab.url : result?.kind === 'opened' ? result.url : null);
                if (target) {
                    const address = links.normalize(target, url);
                    const kind = address ? links.classify(address, url) : 'external';
                    if (kind === 'page' || kind === 'attachment' || (download && address)) {
                        outcome = { kind: 'go', url: address, file: Boolean(download) || kind === 'attachment' };
                    } else skip(button, kind === 'blocked' ? 'destructive' : 'leaves the site');
                } else if (result?.kind === 'revealed') outcome = result;
                seen.set(key, outcome);
                apply(button, outcome);
                // Go back to the page as it was before the next click.
                if (target || result?.kind !== 'none') dirty = true;
            }
        } finally { await global.CatClonerGuard.writable(); }
        return found;
    }

    // Turn the numbers left in the saved HTML into the actions found for them.
    function rewire(html, { marks, fragments }) {
        const attribute = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const actions = new Map(marks.map(mark => [String(mark.id), ` ${mark.attribute}="${attribute(mark.value)}"`]));
        const wired = html.replace(/ data-dc-id="(\d+)"/g, (match, id) => actions.get(id) || '');
        const templates = fragments.map(fragment => `<template id="${fragment.id}">${fragment.html}</template>`).join('');
        return wired.includes('</body>') ? wired.replace('</body>', () => `${templates}</body>`) : wired + templates;
    }

    global.CatClonerExplorer = Object.freeze({ explore, rewire, stamp: prepare });
})(globalThis);
