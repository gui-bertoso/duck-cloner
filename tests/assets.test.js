const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/core.js');
require('../core/assets.js');
const { localPathFor, createRegistry, rewriteCss, fetchAsset } = globalThis.CatClonerAssets;

test('jpg keeps its extension', () => {
    assert.match(localPathFor('https://a.com/x/bolo.jpg?w=2', 'image').localPath, /^assets\/images\/\w+_bolo\.jpg$/);
});
test('same url registers once', () => {
    const registry = createRegistry('https://a.com/p/');
    assert.equal(registry.register('a.png', 'image'), registry.register('https://a.com/p/a.png', 'image'));
    assert.equal(registry.list().length, 1);
});
test('data urls are ignored', () => {
    assert.equal(createRegistry('https://a.com/').register('data:image/png;base64,AA', 'image'), null);
});
test('css url and import are rewritten', () => {
    const found = [];
    const out = rewriteCss('@import "b.css"; a{background:url(../i/f.jpg)} @font-face{src:url("f.woff2")}', 'https://a.com/s/a.css', (url, type) => {
        found.push(url);
        return localPathFor(url, type);
    });
    assert.match(out, /@import url\("\.\.\/css\/\w+_b\.css"\)/);
    assert.match(out, /url\("\.\.\/images\/\w+_f\.jpg"\)/);
    assert.match(out, /url\("\.\.\/fonts\/\w+_f\.woff2"\)/);
    assert.deepEqual(found, ['https://a.com/s/b.css', 'https://a.com/i/f.jpg', 'https://a.com/s/f.woff2']);
});
test('html answered for css is a failure', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
    try {
        await assert.rejects(fetchAsset(localPathFor('https://a.com/a.css', 'css')), /HTML/);
    } finally { globalThis.fetch = original; }
});

test('a file above the size limit is refused', async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response('x', { headers: { 'content-length': String(2 * 1024 ** 3) } }); };
    try {
        await assert.rejects(fetchAsset(localPathFor('https://a.com/v.mp4', 'file')), /too large/);
        assert.equal(calls, 1);
    } finally { globalThis.fetch = original; }
});
