(function initializeInteract(global) {
    'use strict';

    const SELECTOR = 'button, input[type="button"], summary, [role="button"], [role="tab"], [aria-controls], [aria-expanded], [onclick]';
    const visible = element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && element.getClientRects().length > 0;
    const classOf = element => element.getAttribute('class') || '';

    // Elements made clickable by a script only show it through the pointer cursor.
    function pointerElements() {
        return Array.from(document.body.querySelectorAll('div, li, span, article, img, h2, h3')).filter(element =>
            !element.closest('a, button, label, select, input, summary')
            && getComputedStyle(element).cursor === 'pointer'
            && getComputedStyle(element.parentElement).cursor !== 'pointer');
    }

    function describe(element) {
        const text = (element.innerText || element.value || '').trim().slice(0, 80);
        // An icon button says what it does only through its children.
        const inner = text ? [] : Array.from(element.querySelectorAll('*'));
        return {
            text,
            label: element.getAttribute('aria-label') || inner.map(child => child.getAttribute('aria-label') || child.getAttribute('alt') || '').join(' '),
            title: element.getAttribute('title') || '',
            name: element.getAttribute('name') || '',
            id: element.id || '',
            className: [classOf(element), ...inner.map(classOf)].join(' '),
            type: element.getAttribute('type') || (element.tagName === 'BUTTON' ? 'submit' : ''),
            inForm: Boolean(element.form || element.closest('form')),
            href: element.closest('a[href]')?.getAttribute('href') || '',
            context: (element.parentElement?.innerText || '').trim().slice(0, 120)
        };
    }

    // Number the clickable elements. The number goes into the saved copy, where it is turned into an action.
    function stamp() {
        document.querySelectorAll('[data-dc-id]').forEach(element => element.removeAttribute('data-dc-id'));
        const found = new Set([...document.querySelectorAll(SELECTOR), ...pointerElements()]);
        return Array.from(found).filter(visible).map((element, id) => {
            element.setAttribute('data-dc-id', String(id));
            return { id, ...describe(element) };
        });
    }

    const shown = () => new Set(Array.from(document.body.querySelectorAll('*')).filter(visible));

    let interaction = null;

    // The worker polls the mutation observer without waiting on hidden-tab timers.
    function beginClick(id, expected) {
        const element = document.querySelector(`[data-dc-id="${id}"]`);
        if (!element || global.CatClonerClickRules.signature(describe(element)) !== expected) return { kind: 'changed' };
        interaction?.observer.disconnect();
        const state = { before: shown(), last: Date.now(), observer: null };
        state.observer = new MutationObserver(() => { state.last = Date.now(); });
        state.observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
        interaction = state;
        element.click();
        return { kind: 'started' };
    }

    function settled() {
        return !interaction || Date.now() - interaction.last >= 500;
    }

    function finishClick(redact) {
        if (!interaction) return { kind: 'none' };
        const { before, observer } = interaction;
        observer.disconnect();
        interaction = null;
        const opened = document.documentElement.getAttribute('data-dc-opened');
        if (opened) return { kind: 'opened', url: opened };
        const appeared = new Set(Array.from(shown()).filter(node => !before.has(node)));
        const roots = Array.from(appeared).filter(node => !appeared.has(node.parentElement))
            .sort((a, b) => b.innerText.length - a.innerText.length);
        if (!roots.length || (roots[0].innerText.trim().length < 2 && !roots[0].querySelector('img') && roots[0].tagName !== 'IMG')) return { kind: 'none' };
        return { kind: 'revealed', ...global.CatClonerCapture.captureFragment(roots[0], { redact }) };
    }

    global.CatClonerInteract = Object.freeze({ stamp, beginClick, settled, finishClick });
})(globalThis);
