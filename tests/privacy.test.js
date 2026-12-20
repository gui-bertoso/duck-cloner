const test = require('node:test');
const assert = require('node:assert/strict');
require('../engines/privacyEngine.js');
const { redactText, sanitizeUrl } = globalThis.CatClonerPrivacyEngine;

test('redacts email, phone and CPF', () => {
    assert.equal(redactText('ana@site.com'), 'user@example.com');
    assert.equal(redactText('(11) 98765-4321'), '(00) 00000-0000');
    assert.equal(redactText('123.456.789-09'), '000.000.000-00');
});
test('keeps recipe quantities', () => {
    const text = '200 g de farinha, 180 graus, 45 min';
    assert.equal(redactText(text), text);
});
test('strips tokens from urls', () => {
    assert.equal(sanitizeUrl('https://a.com/r?id=1&token=x#h'), 'https://a.com/r?id=1');
});
