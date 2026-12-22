(function initializeProbe(global) {
    'use strict';

    const MAX_ATTEMPTS = 6;
    const MAX_WAIT = 300000;

    function filenameFrom(disposition) {
        const encoded = /filename\*\s*=\s*[\w-]+''([^;]+)/i.exec(disposition)?.[1];
        const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition)?.[1];
        try { return encoded ? decodeURIComponent(encoded) : plain; } catch (_) { return plain; }
    }

    // Decide what an address is from the answer to a HEAD request, before opening a tab on it.
    function decide(status, headers, attempt) {
        if (status === 429 || status === 503) {
            if (attempt >= MAX_ATTEMPTS) return { action: 'fail' };
            const seconds = Number(headers.get('retry-after'));
            return { action: 'wait', waitMs: Math.min(MAX_WAIT, seconds > 0 ? seconds * 1000 : 5000 * 2 ** attempt) };
        }
        if (status === 404 || status === 410) return { action: 'fail' };
        // Some servers refuse HEAD; the tab will tell what the address really is.
        if (status >= 400) return { action: 'page' };
        const disposition = headers.get('content-disposition') || '';
        const type = headers.get('content-type') || '';
        if (/^\s*attachment/i.test(disposition) || (type && !/text\/html|application\/xhtml/i.test(type))) {
            return { action: 'file', filename: filenameFrom(disposition) };
        }
        return { action: 'page' };
    }

    async function head(url, signal, timeoutMs = 15000) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(new DOMException('HEAD request timed out', 'TimeoutError')), timeoutMs);
        const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
        try {
            return await fetch(url, { method: 'HEAD', credentials: 'include', signal: requestSignal });
        } finally {
            clearTimeout(timer);
        }
    }

    global.CatClonerProbe = Object.freeze({ decide, head });
})(globalThis);
