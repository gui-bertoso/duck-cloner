const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/core.js');
const { keepAlive } = globalThis.CatClonerCore;

test('pings while a long task runs and stops afterwards', async () => {
    let pings = 0;
    const result = await keepAlive(new Promise(resolve => setTimeout(() => resolve('ok'), 60)), () => pings++, 10);
    assert.equal(result, 'ok');
    assert.ok(pings >= 2);
    const after = pings;
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(pings, after);
});
