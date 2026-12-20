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
