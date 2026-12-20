const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/core.js');
require('../core/queue.js');
const { planEnqueue, recover, resolvePage } = globalThis.CatClonerQueue;

test('depth limit and dedupe', () => {
    assert.deepEqual(planEnqueue(new Set(['u1']), ['u1', 'u2#a', 'u2'], 1, 1), [{ url: 'u2', depth: 1, state: 'pending' }]);
    assert.deepEqual(planEnqueue(new Set(), ['u3'], 2, 1), []);
});
test('interrupted item returns to the queue', () => {
    assert.equal(recover([{ url: 'u', state: 'active' }])[0].state, 'pending');
});
test('two urls landing on one page give one file', () => {
    const map = {};
    const first = resolvePage(map, 'https://a.com/x', 'https://a.com/login', false);
    const second = resolvePage(map, 'https://a.com/y', 'https://a.com/login', false);
    assert.equal(second.filename, first.filename);
    assert.equal(second.duplicate, true);
    assert.equal(map['https://a.com/y'], first.filename);
});

test('failed items are tried again on resume', () => {
    assert.equal(recover([{ url: 'u', state: 'failed' }])[0].state, 'pending');
});
test('endless query variants of one path are capped', () => {
    const links = Array.from({ length: 500 }, (_, day) => `https://a.com/cal?d=${day}`);
    assert.equal(planEnqueue(new Set(), links, 1, null).length, 200);
    assert.equal(planEnqueue(new Set(links.slice(0, 200)), links.slice(200), 1, null).length, 0);
});
