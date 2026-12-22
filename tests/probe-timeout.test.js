const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/probe.js');

test('HEAD requests have a deadline even if the server never responds', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (_, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    try {
        await assert.rejects(globalThis.CatClonerProbe.head('https://example.com', undefined, 10), { name: 'TimeoutError' });
    } finally { globalThis.fetch = original; }
});
