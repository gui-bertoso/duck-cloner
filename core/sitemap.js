(function initializeSitemap(global) {
    'use strict';

    const MAX_FILES = 50;
    const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };

    function parse(xml) {
        const locations = Array.from(String(xml).matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi),
            match => match[1].replace(/&(?:amp|lt|gt|quot|apos);/g, entity => entities[entity]));
        return /<sitemapindex[\s>]/i.test(xml) ? { pages: [], sitemaps: locations } : { pages: locations, sitemaps: [] };
    }

    async function read(url, signal) {
        try {
            const response = await fetch(url, { signal, credentials: 'include' });
            return response.ok ? await response.text() : '';
        } catch (_) { return ''; }
    }

    async function discover(origin, signal) {
        const robots = await read(`${origin}/robots.txt`, signal);
        const files = Array.from(robots.matchAll(/^\s*sitemap:\s*(\S+)/gim), match => match[1]);
        files.push(`${origin}/sitemap.xml`);
        const visited = new Set();
        const pages = new Set();
        while (files.length && visited.size < MAX_FILES && !signal?.aborted) {
            const file = files.shift();
            if (visited.has(file)) continue;
            visited.add(file);
            const found = parse(await read(file, signal));
            found.pages.forEach(page => pages.add(page));
            files.push(...found.sitemaps);
        }
        return Array.from(pages);
    }

    global.CatClonerSitemap = Object.freeze({ parse, discover });
})(globalThis);
