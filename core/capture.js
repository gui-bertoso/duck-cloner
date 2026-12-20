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
        'core/materialize.js',
        'core/clickRules.js',
        'core/interact.js',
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

    // Turn a detached copy, including its shadow templates, into what gets saved.
    // `base` is the address relative links of this copy are read against.
    function processTree(snapshot, redact, base, registry) {
        const register = (url, type) => {
            if (!url || /^(?:data:|blob:|#)/i.test(url)) return null;
            try { return registry.register(new URL(url, base).href, type); } catch (_) { return null; }
        };
        const links = [];
        const attachments = [];
        for (const part of global.CatClonerMaterialize.partsOf(snapshot)) {
            global.CatClonerHtmlEngine.sanitizeForms(part);
            if (redact) global.CatClonerPrivacyEngine.redactRenderedText(part);
            global.CatClonerCssEngine.processLinks(part, register);
            global.CatClonerImgEngine.process(part, register);
            global.CatClonerCssEngine.processInlineStyles(part, register);
            global.CatClonerVideoEngine.process(part, register);
            links.push(...global.CatClonerLinkEngine.discover(part, base, 500));
            attachments.push(...global.CatClonerLinkEngine.attachments(part, base));
            part.querySelectorAll('a[href], area[href]').forEach(anchor => {
                const href = anchor.getAttribute('href');
                if (href.startsWith('#')) return;
                try { anchor.setAttribute('href', new URL(href, base).href); } catch (_) { /* keep it */ }
            });
            global.CatClonerJsEngine.neutralize(part);
            part.querySelectorAll('base').forEach(element => element.remove());
        }
        return { links, attachments };
    }

    // The copy of a document with everything that only existed in memory written into it.
    function copyDocument(source, redact, registry, found, depth) {
        const materialize = global.CatClonerMaterialize;
        const made = materialize.copy(source, global.CatClonerHtmlEngine.createSnapshot, found.diagnostics);
        // Process each frame against its own base URL before embedding it.
        const snapshot = materialize.apply(made, depth, (frame, level) => {
            const inner = copyDocument(frame, redact, registry, found, level);
            return `<!doctype html>${inner.documentElement.outerHTML}`;
        });
        const base = /^https?:/.test(source.baseURI) ? source.baseURI : location.href;
        const result = processTree(snapshot, redact, base, registry);
        found.links.push(...result.links);
        found.attachments.push(...result.attachments);
        return snapshot;
    }

    // Read only sanitized content. Detached innerText would include styles and hidden fields.
    function indexText(snapshot) {
        const chunks = [];
        let length = 0;
        for (const part of global.CatClonerMaterialize.partsOf(snapshot)) {
            const walker = snapshot.createTreeWalker(part.body || part, NodeFilter.SHOW_TEXT);
            while (length < 6000 && walker.nextNode()) {
                const node = walker.currentNode;
                if (node.parentElement?.closest('style, script, [hidden], [aria-hidden="true"], textarea, select')) continue;
                const value = node.nodeValue.replace(/\s+/g, ' ').trim();
                if (value) {
                    chunks.push(value);
                    length += value.length;
                }
            }
        }
        return chunks.join(' ');
    }

    // A row or a list item parsed on its own would lose its tags.
    function wrapped(element) {
        const html = element.outerHTML;
        if (element.matches('tr')) return `<table><tbody>${html}</tbody></table>`;
        if (element.matches('td, th')) return `<table><tbody><tr>${html}</tr></tbody></table>`;
        if (element.matches('tbody, thead, tfoot')) return `<table>${html}</table>`;
        if (element.matches('li')) return element.parentElement?.matches('ol') ? `<ol>${html}</ol>` : `<ul>${html}</ul>`;
        return html;
    }

    function captureFragment(element, { redact = true } = {}) {
        const snapshot = new DOMParser().parseFromString(`<!doctype html><body>${wrapped(element)}</body>`, 'text/html');
        snapshot.querySelectorAll('[data-dc-id]').forEach(node => node.removeAttribute('data-dc-id'));
        for (const part of global.CatClonerMaterialize.partsOf(snapshot)) {
            part.querySelectorAll('iframe').forEach(node => node.remove());
        }
        const registry = global.CatClonerAssets.createRegistry(document.baseURI);
        const found = processTree(snapshot, redact, document.baseURI, registry);
        return { html: snapshot.body.innerHTML, ...found, assets: registry.list() };
    }

    async function capturePage({ redact = true, lazy = true, maxScrolls = 20 } = {}) {
        const startY = lazy ? await loadLazyContent(maxScrolls) : null;
        const registry = global.CatClonerAssets.createRegistry(document.baseURI);
        const found = { links: [], attachments: [], diagnostics: { closedShadow: 0 } };
        const snapshot = copyDocument(document, redact, registry, found, 0);
        if (lazy) window.scrollTo(0, startY);
        const links = Array.from(new Set(found.links));
        const attachments = Array.from(new Set(found.attachments));
        const assets = registry.list();
        // What the index page searches.
        const hide = value => redact ? global.CatClonerPrivacyEngine.redactText(value) : value;

        const doctype = document.compatMode === 'CSS1Compat' ? '<!doctype html>' : '';
        return {
            url: location.href,
            title: document.title,
            indexTitle: hide(document.title),
            text: hide(indexText(snapshot)).slice(0, 5000),
            productTitle: document.querySelector('h1,[itemprop="name"]')?.textContent?.trim() || '',
            html: doctype + snapshot.documentElement.outerHTML,
            links,
            attachments,
            assets,
            diagnostics: {
                ...found.diagnostics,
                textLength: snapshot.body?.textContent?.trim().length || 0,
                elementCount: snapshot.body?.getElementsByTagName('*').length || 0,
                imageCount: snapshot.images?.length || 0,
                assetCount: assets.length,
                discoveredLinkCount: links.length
            },
            createdAt: new Date().toISOString()
        };
    }

    global.CatClonerCapture = Object.freeze({ FILES, capturePage, captureFragment });
})(globalThis);
