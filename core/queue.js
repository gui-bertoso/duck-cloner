(function initializeQueue(global) {
    'use strict';

    const withoutHash = url => String(url).split('#')[0];

    function planEnqueue(knownUrls, links, depth, maxDepth) {
        if (depth > maxDepth) return [];
        const seen = new Set(knownUrls);
        const items = [];
        for (const link of links || []) {
            const url = withoutHash(link);
            if (seen.has(url)) continue;
            seen.add(url);
            items.push({ url, depth, state: 'pending' });
        }
        return items;
    }

    const recover = items => items.map(item => item.state === 'active' ? { ...item, state: 'pending' } : item);
    const nextPending = items => items.find(item => item.state === 'pending');

    function resolvePage(pageMap, requestedUrl, finalUrl, isStart) {
        const requested = withoutHash(requestedUrl);
        const final = withoutHash(finalUrl);
        if (Object.hasOwn(pageMap, final)) {
            pageMap[requested] = pageMap[final];
            return { filename: pageMap[final], duplicate: true };
        }
        const filename = isStart ? 'index.html' : `p_${global.CatClonerCore.stableHash(requested)}.html`;
        pageMap[requested] = filename;
        pageMap[final] = filename;
        return { filename, duplicate: false };
    }

    global.CatClonerQueue = Object.freeze({ withoutHash, planEnqueue, recover, nextPending, resolvePage });
})(globalThis);
