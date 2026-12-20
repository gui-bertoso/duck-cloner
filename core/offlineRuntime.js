// Ships inside each copy as duck-runtime.js: makes the saved buttons work without the original scripts.
(() => {
    'use strict';
    let layer = null;

    const close = () => {
        layer?.remove();
        layer = null;
    };

    function show(template) {
        close();
        layer = document.createElement('div');
        layer.id = 'duck-window';
        layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.6)';
        const box = document.createElement('div');
        box.style.cssText = 'position:relative;max-width:900px;max-height:100%;overflow:auto;padding:40px 24px 24px;border-radius:12px;background:#fff;color:#111';
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '✕';
        button.setAttribute('aria-label', 'Close');
        button.style.cssText = 'position:absolute;top:8px;right:8px;width:32px;height:32px;cursor:pointer';
        button.addEventListener('click', close);
        box.append(button, template.content.cloneNode(true));
        layer.append(box);
        layer.addEventListener('click', event => { if (event.target === layer) close(); });
        document.body.append(layer);
    }

    document.addEventListener('click', event => {
        const element = event.target.closest('[data-dc-go], [data-dc-show]');
        if (!element) return;
        event.preventDefault();
        const destination = element.getAttribute('data-dc-go');
        if (destination) {
            location.href = destination;
            return;
        }
        const template = document.getElementById(element.getAttribute('data-dc-show'));
        if (template) show(template);
    }, true);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
})();
