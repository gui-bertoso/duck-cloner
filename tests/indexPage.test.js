const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/indexPage.js');
const { build, matches } = globalThis.CatClonerIndexPage;
const html = build([{ file: 'p_1.html', title: 'Pão </script>', text: 'fermento', kind: 'page' }]);

test('data cannot close the script', () => assert.equal(html.split('</script>').length, 2));
test('search ignores accents and case', () => {
    assert.equal(matches({ title: 'Pão', text: '' }, 'PAO'), true);
    assert.equal(matches({ title: 'Bolo', text: 'açúcar' }, 'acucar'), true);
    assert.equal(matches({ title: 'Bolo', text: '' }, 'torta'), false);
});
test('every entry is linked', () => assert.match(html, /p_1\.html/));
