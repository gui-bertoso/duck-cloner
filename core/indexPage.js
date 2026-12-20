(function initializeIndexPage(global) {
    'use strict';

    // Kept free of outside references: its source is copied into the index page.
    function matches(entry, query) {
        const fold = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        return fold(`${entry.title} ${entry.text}`).includes(fold(query).trim());
    }

    function build(entries) {
        // "<" is escaped so that no title or text can close the script element.
        const data = JSON.stringify(entries).replace(/</g, '\\u003c');
        return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Index</title>
<style>body{max-width:760px;margin:0 auto;padding:24px;font-family:system-ui,sans-serif;background:#101215;color:#eceef2}
input{width:100%;box-sizing:border-box;padding:10px 12px;font:inherit;border-radius:8px;border:1px solid #3a3f49;background:#181b20;color:inherit}
li{margin:10px 0}a{color:#f5b942}small{display:block;color:#9aa0ab;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}</style></head>
<body><h1>Index</h1><p><a href="index.html">Start page</a></p>
<input id="query" type="search" placeholder="Search titles and text" autofocus><p id="count"></p><ul id="results"></ul>
<script>
const entries = ${data};
${matches.toString()}
const results = document.getElementById('results');
function render(query) {
    const found = entries.filter(entry => matches(entry, query));
    document.getElementById('count').textContent = found.length + ' of ' + entries.length;
    results.replaceChildren(...found.map(entry => {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = entry.file;
        link.textContent = entry.title || entry.file;
        const note = document.createElement('small');
        note.textContent = entry.kind === 'file' ? 'File' : entry.text.slice(0, 160);
        item.append(link, note);
        return item;
    }));
}
document.getElementById('query').addEventListener('input', event => render(event.target.value));
render('');
</script></body></html>`;
    }

    global.CatClonerIndexPage = Object.freeze({ build, matches });
})(globalThis);
