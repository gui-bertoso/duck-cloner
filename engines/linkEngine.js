(function initializeLinkEngine(global) {
    'use strict';

    const TRACKING_PARAMS = /^(utm_.+|fbclid|gclid|dclid|mc_.+|ref_|referrer|source)$/i;
    const ATTACHMENT = /\.(?:pdf|zip|rar|7z|docx?|xlsx?|pptx?|odt|ods|epub|csv|txt|mp[34]|webm|jpe?g|png|gif|webp|avif|svg)$/i;
    const PAGE_RESOURCE = /\.(?:css|js|mjs|json|xml|woff2?|ttf|otf)$/i;
    // Visiting these could change something in the user's account. Whole words only.
    const BLOCKED = new Set(('login logout signin signout signup account checkout payment oauth auth delete remove unsubscribe subscribe '
        + 'buy cart cancel submit send pay logoff excluir remover apagar sair comprar carrinho pagar assinar cancelar enviar '
        + 'userlogout trash spam spamcomment deactivate activate destroy revoke unfollow admin administrator wpadmin wplogin').split(' '));
    // A segment that starts with one of these is an action even when more words follow (delete-post).
    const BLOCKED_PREFIX = /^(?:delete|destroy|logout|unsubscribe|deactivate)[-_.]/i;
    const ACTION_PARAMS = /^(?:action|do|acao|mode|task|op|cmd|method)$/i;
    // One-time tokens mark links that change something.
    const TOKEN_PARAMS = /^(?:_?wpnonce|nonce|csrf|csrf_?token|sesskey|authenticity_token)$/i;

    function normalize(value, baseUrl) {
        try {
            const url = new URL(value, baseUrl);
            if (!/^https?:$/.test(url.protocol)) return null;
            url.hash = '';
            Array.from(url.searchParams.keys()).forEach(key => {
                if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
            });
            url.pathname = url.pathname.replace(/\/{2,}/g, '/');
            return url.href;
        } catch (_) { return null; }
    }

    function isBlocked(url) {
        const word = value => BLOCKED.has(String(value).toLowerCase().replace(/[-_]/g, ''));
        const segments = url.pathname.split(/[\/:]/).map(segment => segment.replace(/\.(?:html?|php|aspx?|jsp)$/i, ''));
        if (segments.some(segment => word(segment) || BLOCKED_PREFIX.test(segment))) return true;
        return Array.from(url.searchParams).some(([key, value]) => word(key) || TOKEN_PARAMS.test(key)
            || (ACTION_PARAMS.test(key) && value.split(/[^a-z0-9_-]+/i).some(word)));
    }

    function classify(value, pageUrl) {
        const href = normalize(value, pageUrl);
        if (!href) return 'external';
        const url = new URL(href);
        if (isBlocked(url)) return 'blocked';
        if (ATTACHMENT.test(url.pathname)) return 'attachment';
        if (PAGE_RESOURCE.test(url.pathname) || url.origin !== new URL(pageUrl).origin) return 'external';
        return 'page';
    }

    function score(url, anchorText) {
        let value = 0;
        if (/product|produto|item|detail|artigo|article|post|receita|recipe/i.test(url.pathname)) value += 30;
        if (/-i\.\d+\.\d+/i.test(url.pathname)) value += 50;
        if (/comprar|buy|saiba mais|ver produto|details/i.test(anchorText || '')) value += 15;
        value += Math.min(15, url.pathname.split('/').filter(Boolean).length * 3);
        if (url.search) value -= 4;
        return value;
    }

    function discover(snapshot, pageUrl, limit = 500) {
        const current = new URL(pageUrl);
        const candidates = [];
        snapshot.querySelectorAll('a[href], area[href], link[rel="next"][href]').forEach(anchor => {
            const raw = anchor.getAttribute('href');
            candidates.push({ value: raw, text: anchor.textContent?.trim() || '' });
            if (raw.startsWith('#')) return;
            const absolute = normalize(raw, pageUrl);
            if (absolute && new URL(absolute).origin === current.origin) {
                anchor.setAttribute('href', absolute + new URL(raw, pageUrl).hash);
            }
        });
        const dataAttributes = ['data-href', 'data-url', 'data-link', 'data-route', 'routerlink'];
        snapshot.querySelectorAll(dataAttributes.map(name => `[${name}]`).join(', ')).forEach(element => {
            dataAttributes.forEach(attribute => {
                if (element.getAttribute(attribute)) candidates.push({ value: element.getAttribute(attribute), text: element.textContent?.trim() || '' });
            });
        });

        const unique = new Map();
        for (const candidate of candidates) {
            const href = normalize(candidate.value, pageUrl);
            if (!href || unique.has(href) || classify(href, pageUrl) !== 'page') continue;
            if (href === normalize(pageUrl, pageUrl)) continue;
            const url = new URL(href);
            if (current.hostname.includes('shopee') && !/-i\.\d+\.\d+/i.test(url.pathname)) continue;
            unique.set(href, score(url, candidate.text));
        }
        return Array.from(unique.entries()).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([href]) => href);
    }

    // Files linked from the page. Their links are made absolute so they can be pointed at the local copy.
    function attachments(snapshot, pageUrl) {
        const found = new Set();
        snapshot.querySelectorAll('a[href], area[href]').forEach(anchor => {
            const raw = anchor.getAttribute('href');
            if (raw.startsWith('#') || classify(raw, pageUrl) !== 'attachment') return;
            const href = normalize(raw, pageUrl);
            anchor.setAttribute('href', href);
            found.add(href);
        });
        return Array.from(found);
    }

    global.CatClonerLinkEngine = Object.freeze({ discover, attachments, classify, normalize });
})(globalThis);
