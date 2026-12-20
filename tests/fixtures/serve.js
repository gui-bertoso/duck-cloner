const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, 'site');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml' };

http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://127.0.0.1');
    const file = path.join(root, pathname === '/' ? 'index.html' : path.basename(pathname));
    fs.readFile(file, (error, data) => {
        if (error) { response.writeHead(404).end(); return; }
        response.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
        response.end(data);
    });
}).listen(8123, '127.0.0.1', () => console.log('Sample site: http://127.0.0.1:8123'));
