(function initializeClickRules(global) {
    'use strict';

    const DESTRUCTIVE = new Set(('delete remove unsubscribe subscribe buy cart cancel submit send pay checkout payment logout logoff signout '
        + 'login signin signup trash bin deactivate destroy revoke unfollow spam report '
        + 'excluir remover apagar deletar sair comprar carrinho pagar assinar cancelar enviar denunciar').split(' '));

    // "btn-delete", "logoutButton" and "Sign out" all have to be read as words.
    function words(value) {
        const list = String(value || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
        return list.concat(list.slice(1).map((word, index) => list[index] + word));
    }

    function skipReason(button) {
        const described = [button.text, button.label, button.title, button.name, button.id, button.className];
        if (described.some(value => words(value).some(word => DESTRUCTIVE.has(word)))) return 'destructive';
        if (button.inForm && /^(?:submit|image|reset|)$/i.test(button.type || '')) return 'submits a form';
        if (button.href && !/^(?:#|javascript:)/i.test(button.href)) return 'link';
        return null;
    }

    // The surrounding text tells apart equal buttons that belong to different cards.
    const signature = button => [button.text, button.label, button.title, button.id, button.name, button.className, button.context].join('|');

    global.CatClonerClickRules = Object.freeze({ skipReason, signature });
})(globalThis);
