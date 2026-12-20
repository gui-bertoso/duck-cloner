const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/core.js');
require('../core/queue.js');
require('../core/sitemap.js');
const { parse } = globalThis.CatClonerSitemap;
const { planEnqueue, resolvePage } = globalThis.CatClonerQueue;

test('parses urlset and index', () => {
    assert.deepEqual(parse('<urlset><url><loc> https://a.com/x?a=1&amp;b=2 </loc></url></urlset>').pages, ['https://a.com/x?a=1&b=2']);
    assert.deepEqual(parse('<sitemapindex><sitemap><loc>https://a.com/s.xml</loc></sitemap></sitemapindex>').sitemaps, ['https://a.com/s.xml']);
});
test('no depth ceiling', () => assert.equal(planEnqueue(new Set(), ['u'], 99, null).length, 1));
test('identical content shares a file', () => {
    const map = {};
    const content = {};
    const first = resolvePage(map, 'https://a.com/1', 'https://a.com/1', false, 'k', content);
    const second = resolvePage(map, 'https://a.com/2', 'https://a.com/2', false, 'k', content);
    assert.equal(second.filename, first.filename);
    assert.equal(second.duplicate, true);
});
