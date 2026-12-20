const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/probe.js');
const { decide } = globalThis.CatClonerProbe;
const h = object => new Headers(object);

test('html is a page', () => assert.equal(decide(200, h({ 'content-type': 'text/html; charset=utf-8' }), 0).action, 'page'));
test('disposition is a file', () => {
    assert.deepEqual(decide(200, h({ 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="r.pdf"' }), 0), { action: 'file', filename: 'r.pdf' });
});
test('429 honours retry-after and gives up', () => {
    assert.equal(decide(429, h({ 'retry-after': '7' }), 0).waitMs, 7000);
    assert.equal(decide(503, h({}), 20).action, 'fail');
    assert.ok(decide(429, h({}), 5).waitMs <= 300000);
});
test('HEAD refused falls back to page', () => assert.equal(decide(405, h({}), 0).action, 'page'));
test('missing page fails', () => assert.equal(decide(404, h({ 'content-type': 'text/html' }), 0).action, 'fail'));
