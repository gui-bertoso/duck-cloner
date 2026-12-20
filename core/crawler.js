(function initializeCrawler(global) {
    'use strict';

    const CONCURRENCY = 10;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const isCaptchaUrl = value => /\/verify\/(?:captcha|traffic)(?:\/|\?|$)/i.test(value || '');

    // Runs in the captured tab until the content stops changing.
    async function waitUntilRendered(url) {
        const isShopeeProduct = /shopee\./i.test(url) && /-i\.\d+\.\d+/i.test(url);
        const deadline = Date.now() + 30000;
        let previous = '';
        let stableSamples = 0;
        let textLength = 0;
        while (Date.now() < deadline) {
            textLength = document.body?.innerText?.trim().length || 0;
            const imageCount = document.images?.length || 0;
            const elementCount = document.body?.getElementsByTagName('*').length || 0;
            if (/\/verify\/(?:captcha|traffic)(?:\/|\?|$)/i.test(location.href)) return { ready: false, captcha: true };
            const hasProductRoot = !isShopeeProduct || Boolean(
                document.getElementById('sll2-normal-pdp-main')?.childElementCount > 0 ||
                document.querySelector('[data-testid*="product"], [class*="product-briefing"]')
            );
            const fingerprint = `${textLength}:${imageCount}:${elementCount}`;
            stableSamples = fingerprint === previous ? stableSamples + 1 : 0;
            previous = fingerprint;
            const siteReady = isShopeeProduct
                ? hasProductRoot && textLength > 600 && imageCount > 5
                : textLength > 120 || elementCount > 25;
            // A short but settled page is still a page: accept it after a longer pause.
            if ((siteReady && stableSamples >= 2) || (!isShopeeProduct && textLength > 0 && stableSamples >= 6)) return { ready: true };
            await new Promise(resolve => setTimeout(resolve, 650));
        }
        return { ready: false, textLength };
    }

    function waitForTabLoad(tabId) {
        return new Promise(resolve => {
            const done = () => {
                chrome.tabs.onUpdated.removeListener(listener);
                resolve();
            };
            const listener = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
            chrome.tabs.onUpdated.addListener(listener);
            setTimeout(done, 15000);
        });
    }

    async function run(jobId, mainTabId, hooks) {
        const store = global.CatClonerStore;
        const queue = global.CatClonerQueue;
        const job = await store.currentJob();
        if (!job || job.id !== jobId) throw new Error('This capture no longer exists.');

        const assertActive = () => { if (hooks.isCancelled()) throw new Error('CLONE_CANCELLED'); };
        let items = queue.recover(await store.listItems(jobId));
        if (!items.length) items = [{ url: queue.withoutHash(job.startUrl), depth: 0, state: 'pending', order: 0 }];
        await store.saveItems(jobId, items);

        const saved = new Set((await store.listAssets(jobId)).filter(record => record.blob).map(record => record.url));
        const inFlight = new Set();
        // Counted by file, so a page captured again after a crash is not counted twice.
        const pageFiles = new Set((await store.listPages(jobId)).map(page => page.filename));

        async function solveCaptcha(tabId) {
            if (!isCaptchaUrl((await chrome.tabs.get(tabId)).url)) return;
            await hooks.hideOverlay(tabId);
            hooks.onProgress('CAPTCHA detected. Complete it in the page to continue...', 4);
            await chrome.tabs.update(tabId, { active: true }).catch(() => {});
            // The user completes the verification; nothing here automates it.
            while (isCaptchaUrl((await chrome.tabs.get(tabId)).url)) {
                assertActive();
                await wait(1000);
            }
            hooks.onProgress('CAPTCHA completed. Waiting for the page to load...', 5);
            await wait(2500);
            await hooks.showOverlay(tabId);
        }

        async function captureTab(tabId) {
            await chrome.scripting.executeScript({ target: { tabId }, files: [...global.CatClonerCapture.FILES] });
            const [result] = await chrome.scripting.executeScript({
                target: { tabId },
                args: [{ redact: job.redact }],
                func: options => CatClonerCapture.capturePage(options)
            });
            if (!result?.result) throw new Error('Could not extract page data.');
            if (isCaptchaUrl(result.result.url)) throw new Error('The site blocked the capture with a verification page.');
            return result.result;
        }

        async function capture(item) {
            const mainTab = await chrome.tabs.get(mainTabId).catch(() => null);
            if (item.order === 0 && mainTab && queue.withoutHash(mainTab.url) === item.url) {
                await solveCaptcha(mainTabId);
                return captureTab(mainTabId);
            }
            const isShopeeProduct = /shopee\./i.test(item.url) && /-i\.\d+\.\d+/i.test(item.url);
            const tab = await chrome.tabs.create({ url: item.url, active: isShopeeProduct });
            try {
                await waitForTabLoad(tab.id);
                await solveCaptcha(tab.id);
                await hooks.showOverlay(tab.id);
                const render = async () => (await chrome.scripting.executeScript({
                    target: { tabId: tab.id }, args: [item.url], func: waitUntilRendered
                }))[0]?.result || { ready: false };
                let readiness = await render();
                if (readiness.captcha) {
                    await solveCaptcha(tab.id);
                    readiness = await render();
                }
                if (!readiness.ready) throw new Error(`The page did not render enough content (${readiness.textLength || 0} characters).`);
                await wait(isShopeeProduct ? 2500 : 1000);
                return await captureTab(tab.id);
            } finally {
                await chrome.tabs.remove(tab.id).catch(() => {});
                // Only return to the main tab if it still shows the site being captured.
                const main = await chrome.tabs.get(mainTabId).catch(() => null);
                if (main?.url && new URL(main.url).origin === new URL(job.startUrl).origin) {
                    await chrome.tabs.update(mainTabId, { active: true }).catch(() => {});
                }
            }
        }

        // A stylesheet is stored only after its own files, so a resume never loses them.
        async function download(asset, depth = 0) {
            const url = asset.originalUrl;
            if (saved.has(url) || inFlight.has(url) || depth > 5) return;
            inFlight.add(url);
            const record = { url, localPath: asset.localPath, type: asset.type };
            try {
                assertActive();
                let { blob } = await global.CatClonerAssets.fetchAsset(asset, hooks.signal);
                if (asset.type === 'css') {
                    const children = [];
                    const css = global.CatClonerAssets.rewriteCss(await blob.text(), url, (childUrl, type) => {
                        const child = global.CatClonerAssets.localPathFor(childUrl, type);
                        children.push(child);
                        return child;
                    });
                    for (const child of children) await download(child, depth + 1);
                    blob = new Blob([css], { type: 'text/css' });
                }
                assertActive();
                await store.saveAsset(jobId, { ...record, blob });
                saved.add(url);
            } catch (error) {
                assertActive();
                await store.saveAsset(jobId, { ...record, error: error instanceof Error ? error.message : String(error) });
            } finally { inFlight.delete(url); }
        }

        async function downloadAll(assets) {
            const pending = [...assets];
            await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
                while (pending.length) await download(pending.shift());
            }));
        }

        let item;
        while (pageFiles.size < job.pageLimit && (item = queue.nextPending(items))) {
            assertActive();
            item.state = 'active';
            delete item.error;
            await store.saveItems(jobId, [item]);
            hooks.onProgress(`Capturing page ${pageFiles.size + 1} of up to ${job.pageLimit}...`, 5 + Math.round((pageFiles.size / job.pageLimit) * 90));
            try {
                const data = await capture(item);
                assertActive();
                const pageMap = { ...job.pageMap };
                const page = queue.resolvePage(pageMap, item.url, data.url, item.order === 0);
                if (!page.duplicate) {
                    await downloadAll(data.assets);
                    await store.savePage(jobId, { url: item.url, finalUrl: data.url, filename: page.filename, html: data.html, diagnostics: data.diagnostics });
                    pageFiles.add(page.filename);
                    const known = new Set([...items.map(entry => entry.url), ...Object.keys(pageMap)]);
                    const found = queue.planEnqueue(known, data.links, item.depth + 1, job.maxDepth)
                        .map((entry, index) => ({ ...entry, order: items.length + index }));
                    items.push(...found);
                    await store.saveItems(jobId, found);
                }
                job.pageMap = pageMap;
                if (item.order === 0) job.title = data.title;
                await store.saveJob(job);
                item.state = 'done';
                await store.saveItems(jobId, [item]);
            } catch (error) {
                // The start page stays pending: without it there is nothing to export.
                const keepPending = hooks.isCancelled() || item.order === 0;
                item.state = keepPending ? 'pending' : 'failed';
                item.error = error instanceof Error ? error.message : String(error);
                await store.saveItems(jobId, [item]);
                if (hooks.isCancelled()) throw new Error('CLONE_CANCELLED');
                if (item.order === 0) throw error;
                console.warn('Error cloning link:', item.url, error);
            }
        }
    }

    global.CatClonerCrawler = Object.freeze({ run });
})(globalThis);
