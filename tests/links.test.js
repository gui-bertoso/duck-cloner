const test = require('node:test');
const assert = require('node:assert/strict');
require('../core/core.js');
require('../core/assets.js');
require('../engines/linkEngine.js');
const { classify } = globalThis.CatClonerLinkEngine;
const { localPathFor } = globalThis.CatClonerAssets;
const at = url => classify(url, 'https://a.com/r');

test('attachments by extension, any domain', () => {
    assert.equal(at('https://a.com/f/receita.PDF'), 'attachment');
    assert.equal(at('https://cdn.com/x.docx'), 'attachment');
    assert.equal(at('https://a.com/fotos/bolo.jpg'), 'attachment');
});
test('destructive routes are blocked', () => {
    ['https://a.com/logout', 'https://a.com/logout.html', 'https://a.com/receita/excluir/3', 'https://a.com/x?action=delete', 'https://a.com/x?delete=3', 'https://a.com/carrinho/comprar']
        .forEach(url => assert.equal(at(url), 'blocked', url));
});
test('recipe pages are pages', () => {
    ['https://a.com/sair-para-jantar', 'https://a.com/receitas?page=2'].forEach(url => assert.equal(at(url), 'page', url));
});
test('other sites and code files are not visited', () => {
    assert.equal(at('https://b.com/receita'), 'external');
    assert.equal(at('https://a.com/app.js'), 'external');
});
test('same name, different folder', () => {
    assert.notEqual(localPathFor('https://a.com/1/receita.pdf', 'file').localPath, localPathFor('https://a.com/2/receita.pdf', 'file').localPath);
    assert.match(localPathFor('https://a.com/baixar?id=7', 'file', 'extra.pdf').localPath, /^assets\/files\/\w+_extra\.pdf$/);
});

test('action links of logged-in sites are blocked', () => {
    ['wp-admin/post.php?post=1&action=trash', 'plugins.php?action=deactivate', 'x?_wpnonce=abc', 'ucp.php?mode=logout', 'index.php?task=user.logout',
        'wiki/Special:UserLogout', 'sign-out', 'log-out', 'users/sign_out', 'delete-post/3', 'admin/posts']
        .forEach(path => assert.equal(at(`https://a.com/${path}`), 'blocked', path));
    assert.equal(at('https://a.com/remover-gordura-do-caldo'), 'page');
});
