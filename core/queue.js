(function initializeQueue(global) {
    'use strict';

    const withoutHash = url => String(url).split('#')[0];

    // Calendars and filters can produce endless addresses that differ only in the query.
    const MAX_VARIANTS = 200;
    const pathOf = url => url.split('?')[0];

    function planEnqueue(knownUrls, links, depth, maxDepth) {
        if (maxDepth !== null && depth > maxDepth) return [];
        const seen = new Set(knownUrls);
        const variants = new Map();
        const count = url => { if (url.includes('?')) variants.set(pathOf(url), (variants.get(pathOf(url)) || 0) + 1); };
        seen.forEach(count);
        const items = [];
        for (const link of links || []) {
            const url = withoutHash(link);
            if (seen.has(url)) continue;
            if (url.includes('?') && variants.get(pathOf(url)) >= MAX_VARIANTS) continue;
            seen.add(url);
            count(url);
            items.push({ url, depth, state: 'pending' });
        }
        return items;
    }

    const recover = items => items.map(item => item.state === 'active' || item.state === 'failed' ? { ...item, state: 'pending' } : item);
    const nextPending = items => items.find(item => item.state === 'pending');

    function resolvePage(pageMap, requestedUrl, finalUrl, isStart, contentKey, contentMap) {
        const requested = withoutHash(requestedUrl);
        const final = withoutHash(finalUrl);
        if (Object.hasOwn(pageMap, final)) {
            pageMap[requested] = pageMap[final];
            return { filename: pageMap[final], duplicate: true };
        }
        const twin = contentKey && contentMap[contentKey];
        const filename = twin || (isStart ? 'index.html' : `p_${global.CatClonerCore.stableHash(requested)}.html`);
        pageMap[requested] = filename;
        pageMap[final] = filename;
        if (contentKey) contentMap[contentKey] = filename;
        return { filename, duplicate: Boolean(twin) };
    }

    global.CatClonerQueue = Object.freeze({ withoutHash, planEnqueue, recover, nextPending, resolvePage });
})(globalThis);
