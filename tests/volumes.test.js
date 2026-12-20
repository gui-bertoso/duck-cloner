const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/exporter.js');
const { planVolumes } = globalThis.CatClonerExporter;

test('splits by size and keeps order', () => {
    assert.deepEqual(planVolumes([{ path: 'a', size: 6 }, { path: 'b', size: 6 }, { path: 'c', size: 3 }], 10), [['a'], ['b', 'c']]);
});
test('oversized file gets its own volume', () => {
    assert.deepEqual(planVolumes([{ path: 'big', size: 50 }, { path: 'a', size: 1 }], 10), [['big'], ['a']]);
});
