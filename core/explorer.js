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

    async function inPage(tabId, func, args = []) {
        const [result] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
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
        await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: tame });
        await chrome.scripting.executeScript({ target: { tabId }, files: [...global.CatClonerCapture.FILES] });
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

    // A click that starts a download must not leave the file in the user's Downloads folder.
    async function watchDownloads(origin, task) {
        const found = [];
        const listener = item => {
            if (![item.url, item.finalUrl, item.referrer].some(url => url?.startsWith(origin) || url?.startsWith(`blob:${origin}`))) return;
            found.push(item.finalUrl || item.url);
            chrome.downloads.cancel(item.id).catch(() => {}).then(() => chrome.downloads.erase({ id: item.id }));
        };
        chrome.downloads.onCreated.addListener(listener);
        try {
            const result = await task();
            return { result, download: found[0] };
        } finally { chrome.downloads.onCreated.removeListener(listener); }
    }

    // `buttons` were stamped before the page was captured, so their numbers match the saved copy.
    // `seen` keeps the outcome of each button for the other pages that show it too.
    async function explore(tabId, url, buttons, { redact, seen, assertWanted }) {
        const rules = global.CatClonerClickRules;
        const links = global.CatClonerLinkEngine;
        const origin = new URL(url).origin;
        const found = { marks: [], fragments: [], links: [], attachments: [], assets: [], skipped: [] };
        const skip = (button, reason) => found.skipped.push({ label: (button.text || button.label || button.title || button.id || 'unnamed').slice(0, 60), reason });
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
        await global.CatClonerGuard.readOnly(tabId);
        try {
            let dirty = true;
            for (const button of list) {
                assertWanted();
                const reason = rules.skipReason(button);
                if (reason) { if (reason !== 'link') skip(button, reason); continue; }
                const key = rules.signature(button);
                if (seen.has(key)) { apply(button, seen.get(key)); continue; }
                if (clicks >= CLICK_LIMIT) { skip(button, 'click limit'); continue; }
                clicks++;
                if (dirty) {
                    await prepare(tabId);
                    dirty = false;
                }
                const { result, download } = await watchDownloads(origin, async () => {
                    const clicked = await unlessLeft(tabId, inPage(tabId, (id, hide) => CatClonerInteract.click(id, hide), [button.stampId, redact]));
                    await wait(200);
                    await loaded(tabId);
                    return clicked;
                });
                const tab = await chrome.tabs.get(tabId);
                let outcome = { kind: 'none' };
                const target = download || (withoutHash(tab.url) !== withoutHash(url) ? tab.url : result?.kind === 'opened' ? result.url : null);
                if (target) {
                    const address = links.normalize(target, url);
                    const kind = address ? links.classify(address, url) : 'external';
                    if (kind === 'page' || kind === 'attachment' || (download && address)) {
                        outcome = { kind: 'go', url: address, file: Boolean(download) || kind === 'attachment' };
                    } else skip(button, kind === 'blocked' ? 'destructive' : 'leaves the site');
                } else if (result?.kind === 'revealed') outcome = result;
                seen.set(key, outcome);
                apply(button, outcome);
                if (target || result?.kind !== 'none') {
                    // Go back to the page as it was before the next click.
                    await chrome.tabs.update(tabId, { url });
                    await wait(200);
                    dirty = true;
                }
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
