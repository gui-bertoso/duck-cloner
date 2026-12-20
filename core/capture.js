(function initializeCapture(global) {
    'use strict';

    // Injected into the captured tab, in this order.
    const FILES = Object.freeze([
        'core/core.js',
        'core/assets.js',
        'engines/htmlEngine.js',
        'engines/cssEngine.js',
        'engines/imgEngine.js',
        'engines/videoEngine.js',
        'engines/jsEngine.js',
        'engines/linkEngine.js',
        'engines/privacyEngine.js',
        'core/capture.js'
    ]);

    // Scroll through the page so that lazy content gets rendered.
    async function loadLazyContent(maxScrolls) {
        const startY = window.scrollY;
        let previousHeight = 0;
        for (let step = 0; step < maxScrolls; step++) {
            const height = Math.max(document.body?.scrollHeight || 0, document.documentElement.scrollHeight);
            const nextY = Math.min((step + 1) * Math.max(window.innerHeight * 0.85, 600), height);
            window.scrollTo(0, nextY);
            await new Promise(resolve => setTimeout(resolve, 180));
            if (nextY >= height && height === previousHeight) break;
            previousHeight = height;
        }
        window.scrollTo(0, 0);
        await new Promise(resolve => setTimeout(resolve, 800));
        return startY;
    }

    async function capturePage({ redact = true, lazy = true, maxScrolls = 20 } = {}) {
        const startY = lazy ? await loadLazyContent(maxScrolls) : null;
        const snapshot = global.CatClonerHtmlEngine.createSnapshot(document);
        if (lazy) window.scrollTo(0, startY);
        const registry = global.CatClonerAssets.createRegistry(document.baseURI);

        global.CatClonerHtmlEngine.sanitizeForms(snapshot);
        if (redact) global.CatClonerPrivacyEngine.redactRenderedText(snapshot);
        global.CatClonerCssEngine.processLinks(snapshot, registry.register);
        global.CatClonerImgEngine.process(snapshot, registry.register);
        global.CatClonerCssEngine.processInlineStyles(snapshot, registry.register);
        global.CatClonerVideoEngine.process(snapshot, registry.register);
        const links = global.CatClonerLinkEngine.discover(snapshot, location.href, 500);
        const attachments = global.CatClonerLinkEngine.attachments(snapshot, location.href);
        snapshot.querySelectorAll('a[href], area[href]').forEach(anchor => {
            const href = anchor.getAttribute('href');
            if (href.startsWith('#')) return;
            try { anchor.setAttribute('href', new URL(href, document.baseURI).href); } catch (_) { /* keep it */ }
        });
        global.CatClonerJsEngine.neutralize(snapshot);
        snapshot.querySelectorAll('base').forEach(element => element.remove());

        const assets = registry.list();
        const doctype = document.compatMode === 'CSS1Compat' ? '<!doctype html>' : '';
        return {
            url: location.href,
            title: document.title,
            productTitle: document.querySelector('h1,[itemprop="name"]')?.textContent?.trim() || '',
            html: doctype + snapshot.documentElement.outerHTML,
            links,
            attachments,
            assets,
            diagnostics: {
                textLength: snapshot.body?.textContent?.trim().length || 0,
                elementCount: snapshot.body?.getElementsByTagName('*').length || 0,
                imageCount: snapshot.images?.length || 0,
                assetCount: assets.length,
                discoveredLinkCount: links.length
            },
            createdAt: new Date().toISOString()
        };
    }

    global.CatClonerCapture = Object.freeze({ FILES, capturePage });
})(globalThis);
