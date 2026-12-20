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

test('after a reload the same button is found again, not the same position', () => {
    const { matchButton } = globalThis.CatClonerClickRules;
    const look = button({ text: 'Ver', context: 'Bolo' });
    const original = [look, button({ text: 'Ver', context: 'Torta' }), look];
    const current = [button({ text: 'Sair' }), look, button({ text: 'Ver', context: 'Torta' }), look];
    assert.equal(matchButton(original, 0, current), 1);
    assert.equal(matchButton(original, 1, current), 2);
    assert.equal(matchButton(original, 2, current), 3);
    assert.equal(matchButton(original, 1, [button({ text: 'Sair' })]), -1);
});
