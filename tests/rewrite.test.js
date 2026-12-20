const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/rewrite.js');
const { rewriteLinks } = globalThis.CatClonerRewrite;
const map = { 'https://a.com/r?id=1&v=2': 'p_1.html', 'https://a.com/$&x': 'p_2.html' };

test('ampersand query maps to file', () => {
    assert.equal(rewriteLinks('<a href="https://a.com/r?id=1&amp;v=2#modo">', map), '<a href="p_1.html#modo">');
});
test('dollar sequences survive', () => {
    assert.equal(rewriteLinks('<a href="https://a.com/$&amp;x">', map), '<a href="p_2.html">');
});
test('unknown link is untouched', () => {
    assert.equal(rewriteLinks('<a href="https://b.com/">', map), '<a href="https://b.com/">');
});

test('button destinations are rewritten too', () => {
    assert.equal(rewriteLinks('<button data-dc-go="https://a.com/r?id=1&amp;v=2">', map), '<button data-dc-go="p_1.html">');
});
