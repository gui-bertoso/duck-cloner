(function initializeMaterialize(global) {
    'use strict';

    // Turns what exists only in memory (scripted styles, shadow DOM, canvas, frames) into plain markup.
    const STAMP = 'data-dc-m-' + crypto.getRandomValues(new Uint32Array(2)).join('-');
    const MAX_FRAME_DEPTH = 3;

    // The document and every open shadow root inside it.
    function rootsOf(node, found = [node]) {
        node.querySelectorAll('*').forEach(element => {
            if (!element.shadowRoot) return;
            found.push(element.shadowRoot);
            rootsOf(element.shadowRoot, found);
        });
        return found;
    }

    // The same, in a detached copy, where shadow roots are <template> elements.
    function partsOf(node, found = [node]) {
        node.querySelectorAll('template').forEach(template => {
            found.push(template.content);
            partsOf(template.content, found);
        });
        return found;
    }

    const serialize = sheet => Array.from(sheet.cssRules, rule => rule.cssText).join('\n');

    // Rules added by scripts are not in the text of their <style> element.
    function liveStyle(element) {
        try {
            const written = new CSSStyleSheet();
            written.replaceSync(element.textContent);
            const live = serialize(element.sheet);
            return live === serialize(written) ? null : live;
        } catch (_) { return null; }
    }

    function missing(document, text) {
        const notice = document.createElement('div');
        notice.className = 'duck-missing';
        notice.setAttribute('style', 'padding:12px;border:1px dashed #888;font:13px system-ui,sans-serif;color:#666');
        notice.textContent = text;
        return notice;
    }

    // Returns the copy plus what was found in the live page, keyed by a temporary number.
    function copy(source, createSnapshot, diagnostics) {
        const roots = rootsOf(source);
        const stamped = [];
        const notes = new Map();
        const note = (element, value) => {
            element.setAttribute(STAMP, String(notes.size));
            stamped.push(element);
            notes.set(String(notes.size), value);
        };
        try {
            roots.forEach(root => root.querySelectorAll('*').forEach(element => {
                if (element.localName.includes('-') && !element.shadowRoot &&
                    global.chrome?.dom?.openOrClosedShadowRoot(element)?.mode === 'closed') {
                    diagnostics.closedShadow++;
                    if (!element.childNodes.length) note(element, { closed: true });
                    return;
                }
                if (element.hasAttribute(STAMP)) return;
                if (element.tagName === 'STYLE') {
                    const css = liveStyle(element);
                    if (css !== null) note(element, { css });
                } else if (element.tagName === 'CANVAS') {
                    let data = null;
                    try { data = element.toDataURL(); } catch (_) { /* drawn with another site's image */ }
                    if (data && data !== 'data:,') diagnostics.canvasWarning = 'Canvas images are saved as pictures. Text in them is not redacted.';
                    note(element, { canvas: data === 'data:,' ? null : data });
                } else if (element.tagName === 'IFRAME') {
                    const box = element.getBoundingClientRect();
                    let inner = null;
                    try { inner = element.contentDocument; } catch (_) { /* another site */ }
                    if (inner && /^https?:/.test(inner.URL) && inner.URL.split('#')[0] === source.URL.split('#')[0]) inner = null;
                    note(element, { frame: inner, visible: box.width > 10 && box.height > 10, address: element.src });
                } else if (element.shadowRoot?.adoptedStyleSheets.length) {
                    note(element, { adopted: element.shadowRoot.adoptedStyleSheets.map(serialize).join('\n') });
                }
            }));
            const shadowRoots = roots.slice(1);
            const html = source.documentElement.getHTML
                ? `<html>${source.documentElement.getHTML({ shadowRoots })}</html>`
                : source.documentElement.outerHTML;
            const snapshot = createSnapshot(source, html);
            const adopted = source.adoptedStyleSheets?.map(serialize).join('\n') || '';
            // getHTML leaves out the attributes of the root element.
            for (const { name, value } of source.documentElement.attributes) snapshot.documentElement.setAttribute(name, value);
            return { snapshot, notes, adopted };
        } finally {
            stamped.forEach(element => element.removeAttribute(STAMP));
        }
    }

    // `frameHtml` turns the document of a same-site frame into the markup to embed.
    function apply({ snapshot, notes, adopted }, depth, frameHtml) {
        const style = css => {
            const element = snapshot.createElement('style');
            element.textContent = css;
            return element;
        };
        partsOf(snapshot).forEach(part => {
            part.querySelectorAll('iframe').forEach(frame => {
                frame.removeAttribute('srcdoc');
                frame.removeAttribute('data-dc-frame');
            });
            part.querySelectorAll(`[${STAMP}]`).forEach(element => {
                const found = notes.get(element.getAttribute(STAMP));
                element.removeAttribute(STAMP);
                if (!found) return;
                if (found.closed) element.replaceWith(missing(snapshot, 'Closed component not saved.'));
                if ('css' in found) element.textContent = found.css;
                if (found.adopted) element.querySelector(':scope > template[shadowrootmode]')?.content.append(style(found.adopted));
                if ('canvas' in found) {
                    if (!found.canvas) { element.replaceWith(missing(snapshot, 'Drawing not saved.')); return; }
                    const image = snapshot.createElement('img');
                    for (const { name, value } of element.attributes) image.setAttribute(name, value);
                    image.setAttribute('src', found.canvas);
                    element.replaceWith(image);
                }
                if ('frame' in found) {
                    if (found.frame?.documentElement && depth < MAX_FRAME_DEPTH) {
                        element.removeAttribute('src');
                        element.setAttribute('data-dc-frame', '');
                        element.setAttribute('sandbox', 'allow-same-origin');
                        element.setAttribute('srcdoc', frameHtml(found.frame, depth + 1));
                    } else if (found.visible) {
                        let host = found.address;
                        try { host = new URL(found.address).host; } catch (_) { /* keep the text */ }
                        element.replaceWith(missing(snapshot, `Frame not saved: ${host}`));
                    } else element.remove();
                }
            });
        });
        if (adopted) (snapshot.head || snapshot.documentElement).append(style(adopted));
        return snapshot;
    }

    global.CatClonerMaterialize = Object.freeze({ copy, apply, partsOf });
})(globalThis);
