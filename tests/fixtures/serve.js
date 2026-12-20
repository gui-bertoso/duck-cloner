const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, 'site');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };
const filler = '<p>Receita de teste com texto suficiente para a captura considerar a página pronta. Misture os ingredientes, leve ao forno a 180 graus e sirva ainda morno para a família toda.</p>';
const requests = [];
let slowHits = 0;

const html = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${filler}${body}</body></html>`;

http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1:8123');
    const send = (status, type, body, extra = {}) => {
        response.writeHead(status, { 'content-type': type, ...extra });
        response.end(request.method === 'HEAD' ? undefined : body);
    };
    if (url.pathname === '/_requests') return send(200, 'application/json', JSON.stringify(requests));
    requests.push(`${request.method} ${url.pathname}`);

    const redirects = { '/atalho': '/logout', '/fora': 'http://localhost:8123/outro.html' };
    if (redirects[url.pathname]) return send(302, 'text/plain', '', { location: redirects[url.pathname] });
    if (url.pathname === '/outro.html') return send(200, types['.html'], html('Outro site', '<a href="/outro-filho.html">filho</a>'));
    if (url.pathname === '/saidas.html') {
        return send(200, types['.html'], html('Saidas', '<a href="/atalho">Atalho</a> <a href="/fora">Fora</a>'));
    }
    if (url.pathname === '/extras.html') {
        return send(200, types['.html'], html('Extras', '<a href="bolo.pdf">PDF</a> <a href="/baixar?id=7">Baixar</a> <a href="lento.html">Lento</a> <a href="logout">Sair</a> <a href="/receita/excluir/3">Excluir</a>'));
    }
    if (['/apagado', '/gravar', '/confirmado', '/menu-clicado'].includes(url.pathname)) return send(200, 'text/plain', 'ok');
    if (url.pathname === '/baixar') return send(200, types['.pdf'], '%PDF-1.4 anexo', { 'content-disposition': 'attachment; filename="extra.pdf"' });
    if (url.pathname === '/bolo.pdf') return send(200, types['.pdf'], '%PDF-1.4 bolo');
    if (url.pathname === '/lento.html') {
        if (slowHits++ === 0) return send(429, 'text/plain', 'calma', { 'retry-after': '1' });
        return send(200, types['.html'], html('Lento', ''));
    }
    if (url.pathname === '/calendario') {
        const day = Number(url.searchParams.get('d') || 0);
        return send(200, types['.html'], html(`Dia ${day}`, `<a href="/calendario?d=${day + 1}">próximo</a>`));
    }
    if (url.pathname === '/sitemap.xml') {
        return send(200, 'application/xml', '<urlset><url><loc>http://127.0.0.1:8123/escondida.html</loc></url></urlset>');
    }
    if (url.pathname === '/escondida.html') return send(200, types['.html'], html('Escondida', ''));

    const file = path.join(root, url.pathname === '/' ? 'index.html' : path.basename(url.pathname));
    fs.readFile(file, (error, data) => {
        if (error) return send(404, 'text/plain', 'not found');
        send(200, types[path.extname(file)] || 'application/octet-stream', data);
    });
}).listen(8123, '127.0.0.1', () => console.log('Sample site: http://127.0.0.1:8123'));
