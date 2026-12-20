(function initializeRewrite(global) {
    'use strict';

    const decode = value => value.replace(/&quot;/g, '"').replace(/&amp;/g, '&');

    function rewriteLinks(html, pageMap) {
        return html.replace(/(\s(?:href|data-dc-go)=")([^"]*)(")/g, (match, open, value, close) => {
            const [address, ...anchor] = decode(value).split('#');
            if (!Object.hasOwn(pageMap, address)) return match;
            return `${open}${pageMap[address]}${anchor.length ? `#${anchor.join('#')}` : ''}${close}`;
        });
    }

    global.CatClonerRewrite = Object.freeze({ rewriteLinks });
})(globalThis);
