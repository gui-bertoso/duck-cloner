(function initializeCrawler(global) {
    'use strict';

    const CONCURRENCY = 10;
    const PACE = 500;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const stopRun = message => Object.assign(new Error(message), { stopRun: true });
    const isCaptchaUrl = value => /\/verify\/(?:captcha|traffic)(?:\/|\?|$)/i.test(value || '');

    // Only sample the DOM in the tab. The service worker owns the pacing so hidden-tab
    // timer throttling cannot turn a short delay into a minute-long delay.
    function samplePage(url) {
        const isShopeeProduct = /shopee\./i.test(url) && /-i\.\d+\.\d+/i.test(url);
        const textLength = document.body?.innerText?.trim().length || 0;
        const imageCount = document.images?.length || 0;
        const elementCount = document.body?.getElementsByTagName('*').length || 0;
        const captcha = /\/verify\/(?:captcha|traffic)(?:\/|\?|$)/i.test(location.href);
        const hasProductRoot = !isShopeeProduct || Boolean(
            document.getElementById('sll2-normal-pdp-main')?.childElementCount > 0 ||
            document.querySelector('[data-testid*="product"], [class*="product-briefing"]')
        );
        const siteReady = isShopeeProduct
            ? hasProductRoot && textLength > 600 && imageCount > 5
            : textLength > 120 || elementCount > 25;
        return { textLength, captcha, siteReady, isShopeeProduct, fingerprint: `${textLength}:${imageCount}:${elementCount}` };
    }

    async function inTab(tabId, func, args = []) {
        let timer;
        try {
            const [result] = await Promise.race([
                chrome.scripting.executeScript({ target: { tabId }, func, args }),
                new Promise((_, reject) => { timer = setTimeout(reject, 15000, new Error('The page stopped answering.')); })
            ]);
            return result?.result;
        } finally { clearTimeout(timer); }
    }

    async function waitUntilRendered(tabId, url, pause, assertWanted) {
        const deadline = Date.now() + 30000;
        let previous = '';
        let stableSamples = 0;
        let sample;
        while (Date.now() < deadline) {
            assertWanted();
            sample = await inTab(tabId, samplePage, [url]);
            if (!sample || sample.captcha) return { ready: false, captcha: sample?.captcha };
            stableSamples = sample.fingerprint === previous ? stableSamples + 1 : 0;
            previous = sample.fingerprint;
            if ((sample.siteReady && stableSamples >= 2) || (!sample.isShopeeProduct && sample.textLength > 0 && stableSamples >= 6)) return { ready: true };
            await pause(650);
        }
        return { ready: false, textLength: sample?.textLength };
    }

    // Keep scroll delays in the worker; each injected operation is synchronous.
    async function captureWithScroll(tabId, maxScrolls, pause, assertWanted, capture, onScroll = () => {}) {
        const startY = await inTab(tabId, () => window.scrollY);
        let previousHeight = 0;
        try {
            for (let step = 0; step < maxScrolls; step++) {
                assertWanted();
                const { height, nextY } = await inTab(tabId, index => {
                    const height = Math.max(document.body?.scrollHeight || 0, document.documentElement.scrollHeight);
                    const nextY = Math.min((index + 1) * Math.max(window.innerHeight * 0.85, 600), height);
                    window.scrollTo(0, nextY);
                    return { height, nextY };
                }, [step]);
                if (step === 0 || step % 20 === 19) onScroll(step + 1, maxScrolls);
                await pause(180);
                if (nextY >= height && height === previousHeight) break;
                previousHeight = height;
            }
            await inTab(tabId, () => window.scrollTo(0, 0));
            await pause(800);
            return await capture();
        } finally {
            await inTab(tabId, y => window.scrollTo(0, y), [startY]).catch(() => {});
        }
    }

    function waitForTabLoad(tabId) {
        return new Promise((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timer);
                chrome.tabs.onUpdated.removeListener(listener);
            };
            const done = () => { cleanup(); resolve(); };
            const listener = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
            const timer = setTimeout(done, 15000);
            chrome.tabs.onUpdated.addListener(listener);
            // The navigation can finish before the listener is registered.
            chrome.tabs.get(tabId).then(tab => {
                if (tab.status === 'complete') done();
            }, error => { cleanup(); reject(error); });
        });
    }

    async function run(jobId, mainTabId, hooks) {
        const store = global.CatClonerStore;
        const queue = global.CatClonerQueue;
        const job = await store.currentJob();
        if (!job || job.id !== jobId) throw new Error('This capture no longer exists.');

        const assertActive = () => { if (hooks.isCancelled()) throw new Error('CLONE_CANCELLED'); };
        // Long waits also end when the user asks for the ZIP now.
        const assertWanted = () => {
            assertActive();
            if (hooks.isFinishing()) throw new Error('CLONE_FINISH');
        };
        let items = queue.recover(await store.listItems(jobId));
        if (!items.length) items = [{ url: queue.withoutHash(job.startUrl), depth: 0, state: 'pending', order: 0 }];
        await store.saveItems(jobId, items);

        const saved = new Map((await store.listAssets(jobId)).filter(record => record.blob).map(record => [record.url, record.localPath]));
        const inFlight = new Set();
        // Counted by file, so a page captured again after a crash is not counted twice.
        const pageFiles = new Set((await store.pageIndex(jobId)).map(page => page.filename));

        async function solveCaptcha(tabId) {
            if (!isCaptchaUrl((await chrome.tabs.get(tabId)).url)) return;
            await hooks.hideOverlay(tabId);
            hooks.onProgress('CAPTCHA detected. Complete it in the page to continue...', 4);
            await chrome.tabs.update(tabId, { active: true }).catch(() => {});
            // The user completes the verification; nothing here automates it.
            while (isCaptchaUrl((await chrome.tabs.get(tabId)).url)) {
                assertWanted();
                await wait(1000);
            }
            hooks.onProgress('CAPTCHA completed. Waiting for the page to load...', 5);
            await wait(2500);
            await hooks.showOverlay(tabId);
        }

        const clicked = new Map();
        let currentProgress = 5;

        async function captureTab(tabId) {
            // Buttons are numbered before the copy is taken, so the numbers are in it.
            const buttons = job.clickButtons ? await global.CatClonerExplorer.stamp(tabId) : null;
            await chrome.scripting.executeScript({ target: { tabId }, files: [...global.CatClonerCapture.FILES] });
            const data = await captureWithScroll(tabId, job.pageLimit === null ? 200 : 20, pause, assertWanted,
                () => inTab(tabId, options => CatClonerCapture.capturePage(options), [{ redact: job.redact, lazy: false }]),
                (step, total) => hooks.onProgress(`Loading page content (${step}/${total} scrolls)… · ${pageFiles.size} saved`, currentProgress));
            if (!data) throw new Error('Could not extract page data.');
            if (isCaptchaUrl(data.url)) throw new Error('The site blocked the capture with a verification page.');
            if (buttons && sameSite(data.url)) {
                hooks.onProgress(`Exploring buttons… · ${pageFiles.size} saved`, currentProgress);
                data.explored = await global.CatClonerExplorer.explore(tabId, data.url, buttons, { redact: job.redact, seen: clicked, assertWanted });
            }
            return data;
        }

        async function capture(item) {
            const mainTab = await chrome.tabs.get(mainTabId).catch(() => null);
            if (!job.clickButtons && item.order === 0 && mainTab && queue.withoutHash(mainTab.url) === item.url) {
                await solveCaptcha(mainTabId);
                return captureTab(mainTabId);
            }
            const isShopeeProduct = /shopee\./i.test(item.url) && /-i\.\d+\.\d+/i.test(item.url);
            // The guard must cover the tab before it asks for anything.
            const tab = await chrome.tabs.create({ url: 'about:blank', active: isShopeeProduct });
            try {
                await global.CatClonerGuard.watch(tab.id);
                await chrome.tabs.update(tab.id, { url: item.url });
                await waitForTabLoad(tab.id);
                await solveCaptcha(tab.id);
                await hooks.showOverlay(tab.id);
                const render = () => waitUntilRendered(tab.id, item.url, pause, assertWanted);
                let readiness = await render();
                if (readiness.captcha) {
                    await solveCaptcha(tab.id);
                    readiness = await render();
                }
                if (!readiness.ready) throw new Error(`The page did not render enough content (${readiness.textLength || 0} characters).`);
                if (isShopeeProduct) await wait(2500);
                return await captureTab(tab.id);
            } finally {
                await chrome.tabs.remove(tab.id).catch(() => {});
                await global.CatClonerGuard.release(tab.id);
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
                saved.set(url, asset.localPath);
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

        // Waits in small slices so that Pause answers at once.
        async function pause(ms) {
            const until = Date.now() + ms;
            while (Date.now() < until) {
                assertWanted();
                await wait(Math.min(500, until - Date.now()));
            }
        }

        // Ask what the address is before opening a tab: a file would start a browser download.
        async function probe(url) {
            for (let attempt = 0; ; attempt++) {
                assertActive();
                let response;
                try {
                    response = await global.CatClonerProbe.head(url, hooks.signal);
                } catch (_) {
                    assertActive();
                    // A blocked redirect fails this address only; a site that is down stops the run.
                    const alive = await global.CatClonerProbe.head(new URL(job.startUrl).origin, hooks.signal).then(() => true, () => false);
                    if (alive) return { action: 'fail', reason: 'Unreachable, or it redirects to a blocked address.' };
                    throw stopRun('The site cannot be reached. Resume when the connection is back.');
                }
                const decision = global.CatClonerProbe.decide(response.status, response.headers, attempt);
                if (decision.action === 'fail' && (response.status === 429 || response.status === 503)) {
                    throw stopRun('The site keeps asking to slow down. Resume later.');
                }
                if (decision.action === 'page' && !sameSite(response.url)) return { action: 'fail', reason: 'Redirects to another site.' };
                if (decision.action !== 'wait') return { ...decision, status: response.status };
                hooks.onProgress(`The site asked to slow down. Waiting ${Math.round(decision.waitMs / 1000)}s...`, 5);
                await pause(decision.waitMs);
            }
        }

        const sameSite = url => new URL(url).origin === new URL(job.startUrl).origin;
        const isPage = url => global.CatClonerLinkEngine.classify(url, job.startUrl) === 'page';

        async function addAttachment(url, pageMap, filename) {
            await download(global.CatClonerAssets.localPathFor(url, 'file', filename));
            if (saved.has(url)) pageMap[url] = saved.get(url);
            return saved.has(url);
        }

        const queuePages = async (links, depth, pageMap) => {
            const known = new Set([...items.map(entry => entry.url), ...Object.keys(pageMap)]);
            const found = queue.planEnqueue(known, links.filter(isPage), depth, job.maxDepth)
                .map((entry, index) => ({ ...entry, order: items.length + index }));
            items.push(...found);
            await store.saveItems(jobId, found);
        };

        // The sitemap lists pages that no link reaches. Only whole-site captures use it.
        if (job.pageLimit === null && !job.sitemapDone && !hooks.isFinishing()) {
            hooks.onProgress('Reading the sitemap...', 3);
            const listed = await global.CatClonerSitemap.discover(new URL(job.startUrl).origin, hooks.signal);
            assertActive();
            const links = listed.filter(url => global.CatClonerLinkEngine.classify(url, job.startUrl) === 'page')
                .map(url => global.CatClonerLinkEngine.normalize(url, job.startUrl));
            await queuePages(links, 1, job.pageMap);
            job.sitemapDone = true;
            await store.saveJob(job);
        }

        let item;
        while (!hooks.isFinishing() && (job.pageLimit === null || pageFiles.size < job.pageLimit) && (item = queue.nextPending(items))) {
            assertActive();
            item.state = 'active';
            delete item.error;
            await store.saveItems(jobId, [item]);
            const waiting = items.filter(entry => entry.state === 'pending').length;
            const total = job.pageLimit ?? (pageFiles.size + waiting + 1);
            currentProgress = 5 + Math.round((pageFiles.size / total) * 90);
            hooks.onProgress(job.pageLimit === null
                ? `${pageFiles.size} saved · ${waiting} waiting`
                : `Capturing page ${pageFiles.size + 1} of up to ${job.pageLimit}...`,
            currentProgress);
            try {
                const pageMap = { ...job.pageMap };
                const kind = item.order === 0 ? { action: 'page' } : await probe(item.url);
                if (kind.action === 'fail') throw new Error(kind.reason || `HTTP ${kind.status}`);
                if (kind.action === 'file') {
                    if (!await addAttachment(item.url, pageMap, kind.filename)) throw new Error('The file could not be downloaded.');
                } else {
                    const data = await capture(item);
                    assertActive();
                    if (item.order > 0 && (!sameSite(data.url) || global.CatClonerLinkEngine.classify(data.url, job.startUrl) === 'blocked')) {
                        throw new Error('Redirects to another site or to a blocked address.');
                    }
                    const contentMap = { ...job.contentMap };
                    const contentKey = global.CatClonerCore.stableHash(data.html);
                    const page = queue.resolvePage(pageMap, item.url, data.url, item.order === 0, contentKey, contentMap);
                    if (!page.duplicate) {
                        const extra = data.explored || { marks: [], fragments: [], links: [], attachments: [], assets: [], skipped: [] };
                        await downloadAll([...data.assets, ...extra.assets]);
                        for (const url of new Set([...data.attachments, ...extra.attachments])) await addAttachment(url, pageMap);
                        await store.savePage(jobId, {
                            url: item.url, finalUrl: data.url, filename: page.filename,
                            html: data.explored ? global.CatClonerExplorer.rewire(data.html, extra) : data.html,
                            diagnostics: data.diagnostics, skippedButtons: extra.skipped,
                            title: data.indexTitle, text: data.text
                        });
                        pageFiles.add(page.filename);
                        await queuePages([...data.links, ...extra.links], item.depth + 1, pageMap);
                    }
                    job.contentMap = contentMap;
                    if (item.order === 0) job.title = data.title;
                }
                job.pageMap = pageMap;
                await store.saveJob(job);
                item.state = 'done';
                await store.saveItems(jobId, [item]);
                await wait(PACE);
            } catch (error) {
                // The start page stays pending: without it there is nothing to export.
                const finishing = error.message === 'CLONE_FINISH';
                const keepPending = finishing || error.stopRun || hooks.isCancelled() || item.order === 0;
                item.state = keepPending ? 'pending' : 'failed';
                item.error = error instanceof Error ? error.message : String(error);
                await store.saveItems(jobId, [item]);
                if (hooks.isCancelled()) throw new Error('CLONE_CANCELLED');
                if (finishing) break;
                if (item.order === 0 || error.stopRun) throw error;
                console.warn('Error cloning link:', item.url, error);
            }
        }
    }

    global.CatClonerCrawler = Object.freeze({ run, captureWithScroll });
})(globalThis);
