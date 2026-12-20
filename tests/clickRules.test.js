const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/clickRules.js');
const { skipReason, signature } = globalThis.CatClonerClickRules;
const button = extra => ({ text: '', label: '', title: '', name: '', id: '', className: '', type: 'button', inForm: false, href: '', context: '', ...extra });

test('destructive words in any attribute', () => {
    [{ text: 'Excluir' }, { label: 'Remove item' }, { className: 'btn btn-delete' }, { id: 'logoutButton' }, { title: 'Sair da conta' },
        { className: 'icon-trash' }, { text: 'Sign out' }, { text: 'Adicionar ao carrinho' }]
        .forEach(extra => assert.equal(skipReason(button(extra)), 'destructive', JSON.stringify(extra)));
});
test('form submit and real links are skipped', () => {
    assert.equal(skipReason(button({ text: 'OK', type: 'submit', inForm: true })), 'submits a form');
    assert.equal(skipReason(button({ text: 'Bolo', href: 'bolo.html' })), 'link');
    assert.equal(skipReason(button({ text: 'Bolo', href: '#' })), null);
});
test('recipe buttons are allowed', () => {
    ['Ver receita', 'Ingredientes', 'Mostrar mais', 'Modo de preparo', 'Baixar PDF'].forEach(text => assert.equal(skipReason(button({ text })), null, text));
});
test('the same button on different cards is not the same', () => {
    assert.notEqual(signature(button({ text: 'Ver', context: 'Bolo Ver' })), signature(button({ text: 'Ver', context: 'Torta Ver' })));
});
