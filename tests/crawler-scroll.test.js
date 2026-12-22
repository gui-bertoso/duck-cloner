const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/crawler.js');

test('lazy scrolling is paced outside the captured tab and restores the scroll position', async () => {
    const positions = [];
    const original = globalThis.chrome;
    globalThis.chrome = { scripting: { executeScript: async ({ func, args = [] }) => {
        const result = func(...args);
        assert.equal(typeof result?.then, 'undefined', 'no timers inside the hidden tab');
        return [{ result }];
    } } };
    globalThis.window = { scrollY: 125, innerHeight: 600, scrollTo: (_, y) => positions.push(y) };
    globalThis.document = { body: { scrollHeight: 1200 }, documentElement: { scrollHeight: 1200 } };
    try {
        await globalThis.CatClonerCrawler.captureWithScroll(1, 200, async () => {}, () => {}, async () => 'snapshot');
        assert.deepEqual(positions, [600, 1200, 0, 125]);
    } finally {
        globalThis.chrome = original;
        delete globalThis.window;
        delete globalThis.document;
    }
});
