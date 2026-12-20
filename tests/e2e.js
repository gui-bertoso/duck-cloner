// Runs the real extension in a throwaway headless Edge profile against the sample site.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const JSZip = require(path.join(repo, 'jszip.min.js'));
const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'duck-e2e-'));
fs.mkdirSync(path.join(profile, 'Default'));
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: path.join(profile, 'downloads'), prompt_for_download: false } }));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const PORT = 9337;
const SITE = 'http://127.0.0.1:8123';

async function connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const waiting = new Map();
    socket.onmessage = event => {
        const message = JSON.parse(event.data);
        waiting.get(message.id)?.(message);
        waiting.delete(message.id);
    };
    const send = (method, params) => new Promise(resolve => { waiting.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); });
    return async expression => {
        const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description || 'evaluate failed');
        return reply.result?.result?.value;
    };
}

const targets = () => fetch(`http://127.0.0.1:${PORT}/json/list`).then(r => r.json()).catch(() => []);
const check = (label, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) process.exitCode = 1; };

async function findWorker() {
    for (let attempt = 0; attempt < 30; attempt++) {
        await sleep(500);
        for (const target of (await targets()).filter(t => t.url.endsWith('/background.js'))) {
            const candidate = await connect(target.webSocketDebuggerUrl);
            if (await candidate('globalThis.chrome?.runtime?.getManifest?.().name').catch(() => null) === 'duckCloner') return candidate;
        }
    }
    throw new Error('Extension not loaded');
}

async function main(run) {
    // Keep each ZIP in memory instead of writing it to the Downloads folder.
    await run(`globalThis.__zips = []; chrome.downloads.download = async ({ url }) => {
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
        let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
        __zips.push(btoa(text)); return 1; }; 'ok'`);
    const openTab = url => run(`chrome.tabs.create({ url: '${url}' }).then(async tab => { await new Promise(r => setTimeout(r, 1200)); return tab.id; })`);
    const status = () => run('jobStatus()');
    const settle = async () => {
        for (let i = 0; i < 720; i++) {
            await sleep(500);
            if (await run('!running')) return;
        }
        throw new Error('Capture did not finish: ' + JSON.stringify(await status()));
    };
    const lastZip = async () => {
        const zip = await JSZip.loadAsync(await run('__zips.at(-1)'), { base64: true });
        const files = {};
        for (const name of Object.keys(zip.files)) if (!zip.files[name].dir) files[name] = await zip.files[name].async('string');
        return files;
    };
    const pages = files => Object.keys(files).filter(name => name.endsWith('.html') && name !== '_indice.html');
    const start = async (tabId, options) => {
        await run(`startJob(${tabId}, ${JSON.stringify(options)})`);
        await settle();
        return lastZip();
    };
    const pauseAfter = async count => {
        for (let i = 0; i < 200 && (await status()).done < count; i++) await sleep(100);
        await run('running?.controller.abort()');
        for (let i = 0; i < 100 && await run('Boolean(running)'); i++) await sleep(200);
    };

    const tabId = await openTab(`${SITE}/`);

    const first = await start(tabId, { pageLimit: 10, maxDepth: 1, redact: true });
    const index = first['index.html'] || '';
    check('four pages', pages(first).length === 4);
    check('links point to local files', (index.match(/href="p_\w+\.html(#modo)?"/g) || []).length === 3);
    check('email hidden', !index.includes('ana@site.com'));
    check('password removed', !index.includes('segredo123'));
    const names = Object.keys(first);
    check('image, css and css background saved', names.some(n => /images\/.*bolo\.svg/.test(n)) && names.some(n => n.endsWith('.css')) && names.some(n => /images\/.*fundo\.svg/.test(n)));
    check('css points to the local background', Object.entries(first).some(([n, v]) => n.endsWith('.css') && /url\("\.\.\/images\//.test(v)));
    check('report without failures', JSON.parse(first['clone-report.json']).assets.failed === 0);

    await run(`startJob(${tabId}, { pageLimit: 10, maxDepth: 1, redact: false })`);
    await pauseAfter(1);
    const paused = await status();
    check(`paused with progress (${paused.done} done, ${paused.pending} pending)`, paused.job?.state === 'paused' && paused.done >= 1 && paused.pending >= 1);
    await run(`resumeJob(${tabId})`);
    await settle();
    const resumed = await lastZip();
    check('resumed zip is complete', pages(resumed).length === 4);
    check('redaction off keeps the email', resumed['index.html'].includes('ana@site.com'));
    check('password still removed', !resumed['index.html'].includes('segredo123'));
    check('job cleared', (await status()).job === null);

    // Resuming from an unrelated tab must not drag the user to it, and the page limit must hold.
    await run(`startJob(${tabId}, { pageLimit: 2, maxDepth: 1 })`);
    await pauseAfter(1);
    await run(`CatClonerStore.currentJob().then(async job => {
        const items = await CatClonerStore.listItems(job.id);
        await CatClonerStore.saveItems(job.id, [{ ...items[0], state: 'pending' }]);
        await CatClonerStore.saveJob({ ...job, pageMap: {} }); })`);
    const blank = await openTab('about:blank');
    const watching = await openTab(`${SITE}/bolo.html`);
    await run(`resumeJob(${blank})`);
    await settle();
    check('user stays on their tab', await run(`chrome.tabs.get(${watching}).then(tab => tab.active)`));
    check('page limit counts each page once', pages(await lastZip()).length === 2);

    await run(`chrome.tabs.update(${tabId}, { active: true })`);
    await run(`chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => { window.__scrolls = 0; window.scrollTo = () => { window.__scrolls++; }; } })`);
    await run(`CatClonerFlowEngine.clear().then(async () => CatClonerFlowEngine.capture(${tabId}, await flowOptions()))`);
    check('visual flow does not scroll the page', await run(`chrome.scripting.executeScript({ target: { tabId: ${tabId} }, func: () => window.__scrolls }).then(r => r[0].result === 0)`));
    await run('CatClonerFlowEngine.finish()');
    const flow = await lastZip();
    check('visual flow zip', Boolean(flow['index.html']) && Object.keys(flow).some(n => n.endsWith('.css')) && !flow['index.html'].includes('ana@site.com'));

    await popupChecks(run);
    await siteChecks(run, { openTab, start, settle, lastZip, pages, status });
    await buttonChecks(run, { openTab, start, pages });
    await fidelityChecks(run, { openTab, start });
}

async function popupChecks(run) {
    const popupUrl = await run("chrome.runtime.getURL('popup.html')");
    const version = await run('chrome.runtime.getManifest().version');
    const used = new Set();
    const openPopup = async () => {
        await run(`chrome.tabs.create({ url: '${popupUrl}' })`);
        await sleep(1500);
        const target = (await targets()).find(t => t.url === popupUrl && !used.has(t.id));
        used.add(target.id);
        return connect(target.webSocketDebuggerUrl);
    };
    await run("chrome.storage.local.set({ duckClonerRedact: true })");
    let popup = await openPopup();
    check('popup shows the version, toggle on, no resume box', await popup(`document.getElementById('version').textContent === '${version}' && document.getElementById('redactToggle').checked && document.getElementById('resumeBox').classList.contains('hidden')`));
    await popup("document.getElementById('redactToggle').click()");
    await run("CatClonerStore.saveJob({ id: 'x', startUrl: 'http://127.0.0.1:8123/', state: 'paused' })");
    popup = await openPopup();
    check('whole site disables the limits', await popup("document.getElementById('wholeSite').click(); document.getElementById('pageLimit').disabled && document.getElementById('maxDepth').disabled"));
    check('toggle choice is remembered', await popup("!document.getElementById('redactToggle').checked"));
    check('paused job is offered', await popup("!document.getElementById('resumeBox').classList.contains('hidden') && document.getElementById('resumeText').textContent.startsWith('0 pages saved')"));
    await run("CatClonerStore.deleteJob('x')");
}

// Buttons: what they open is saved, nothing is written to the server, and the copy works from disk.
async function buttonChecks(run, { openTab, start, pages }) {
    const before = (await fetch(`${SITE}/_requests`).then(r => r.json())).length;
    const tabId = await openTab(`${SITE}/botoes.html`);
    const files = await start(tabId, { pageLimit: 10, maxDepth: 1, clickButtons: true });
    const log = (await fetch(`${SITE}/_requests`).then(r => r.json())).slice(before);
    const report = JSON.parse(files['clone-report.json']);
    const skipped = report.pages.flatMap(page => page.skippedButtons || []);
    check('nothing is written to the server', !log.some(line => line.startsWith('POST') || line.includes('/confirmado')));
    check('delete button reported as destructive', skipped.some(entry => entry.label === 'Excluir' && entry.reason === 'destructive'));
    check('button labels in the report are redacted', !files['clone-report.json'].includes('ana@site.com'));
    check('tabs opened by buttons are closed', !(await run("chrome.tabs.query({}).then(tabs => tabs.some(tab => (tab.url || tab.pendingUrl || '').includes('nova-aba')))")));
    check('click limit reported', skipped.some(entry => entry.reason === 'click limit'));
    check('a button shared by two pages is clicked once', log.filter(line => line.includes('/menu-clicado')).length === 1);
    check('download button saved as a file', Object.keys(files).some(n => /assets\/files\/.*(extra|baixar)/.test(n)));

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duck-copy-'));
    const zip = await JSZip.loadAsync(await run('__zips.at(-1)'), { base64: true });
    for (const name of Object.keys(zip.files).filter(n => !zip.files[n].dir)) {
        fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
        fs.writeFileSync(path.join(folder, name), await zip.files[name].async('nodebuffer'));
    }
    const address = 'file:///' + folder.replace(/\\/g, '/') + '/index.html';
    const target = await fetch(`http://127.0.0.1:${PORT}/json/new?${address}`, { method: 'PUT' }).then(r => r.json());
    const copy = await connect(target.webSocketDebuggerUrl);
    await sleep(1000);
    const press = text => copy(`[...document.querySelectorAll('button')].find(b => b.textContent === '${text}').click(); new Promise(r => setTimeout(r, 800))`);
    const windowText = () => copy("document.getElementById('duck-window')?.innerText || ''");
    await press('Ver pudim');
    check('offline: modal recipe opens', (await windowText()).includes('leite condensado'));
    await copy("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    check('offline: Escape closes it', await windowText() === '');
    await press('Aba de molhos');
    check('offline: tab content opens', (await windowText()).includes('MOLHO BRANCO'));
    await copy("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await press('Abrir pao');
    check('offline: navigation button reaches the saved page', await copy("location.protocol === 'file:' && document.querySelector('h1').textContent.startsWith('P')"));
    fs.rmSync(folder, { recursive: true, force: true });
}

// Opens a saved copy from disk and hands it to `look`.
async function openCopy(run, look) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'duck-copy-'));
    const zip = await JSZip.loadAsync(await run('__zips.at(-1)'), { base64: true });
    for (const name of Object.keys(zip.files).filter(n => !zip.files[n].dir)) {
        fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
        fs.writeFileSync(path.join(folder, name), await zip.files[name].async('nodebuffer'));
    }
    const open = async file => {
        const address = 'file:///' + folder.replace(/\\/g, '/') + '/' + file;
        const target = await fetch(`http://127.0.0.1:${PORT}/json/new?${address}`, { method: 'PUT' }).then(r => r.json());
        const page = await connect(target.webSocketDebuggerUrl);
        await sleep(1000);
        return page;
    };
    try { await look(open); } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

// What only exists in memory must be in the copy, and the index must find it.
async function fidelityChecks(run, { openTab, start }) {
    const tabId = await openTab(`${SITE}/fiel.html`);
    const files = await start(tabId, { pageLimit: 1, maxDepth: 0, clickButtons: true });
    const source = files['index.html'];
    check('index omits private fields', !files['_indice.html'].includes('Particular'));
    const diagnostics = JSON.parse(files['clone-report.json']).pages[0].diagnostics;
    check('report warns about canvas and closed shadows', diagnostics.closedShadow === 1 && /not redacted/.test(diagnostics.canvasWarning));
    check('recursive frame is skipped', (source.match(/Pão de fidelidade/g) || []).length === 1);
    check('typed values in shadow roots and frames are removed', !source.includes('segredo-da-sombra') && !source.includes('campo-do-quadro'));
    await openCopy(run, async open => {
        const page = await open('index.html');
        const color = selector => page(`getComputedStyle(${selector}).color`);
        check('inserted and adopted styles apply', await color("document.getElementById('inserida')") === 'rgb(1, 2, 3)' && await color("document.getElementById('adotada')") === 'rgb(4, 5, 6)');
        check('shadow content and its style are there', await page("document.getElementById('host').shadowRoot?.textContent.includes('NA SOMBRA')") && await color("document.getElementById('host').shadowRoot.querySelector('b')") === 'rgb(7, 8, 9)');
        check('email hidden inside the shadow root', !source.includes('ana@site.com'));
        check('canvas saved as an image', await page("document.getElementById('desenho').tagName === 'IMG' && document.getElementById('desenho').naturalWidth === 40"));
        check('unreadable canvas is announced', source.includes('Drawing not saved.'));
        check('same-site frame saved with its image', await page("[...document.querySelectorAll('iframe')].some(f => f.srcdoc.includes('DENTRO DO QUADRO') && f.srcdoc.includes('assets/images/'))"));
        check('other-site frame is announced', source.includes('Frame not saved: localhost:8123'));
        await page("document.getElementById('linha').click(); new Promise(r => setTimeout(r, 500))");
        check('table row revealed by a button keeps its cell', await page("document.querySelector('#duck-window td')?.textContent === 'CELULA DA TABELA'"));
        const list = await open('_indice.html');
        const found = await list("const q = document.getElementById('query'); q.value = 'pao de fid'; q.dispatchEvent(new Event('input')); document.querySelector('#results a')?.getAttribute('href')");
        check('index search ignores accents and links the page', found === 'index.html');
        await list("document.querySelector('#results a').click(); true");
        await sleep(500);
        check('index result opens the offline page', await list("document.getElementById('inserida')?.textContent === 'Pão de fidelidade'"));
        check('start page links to the index', source.includes('href="_indice.html"'));
    });
}

// Cases that arrive with whole-site capture.
async function siteChecks(run, { openTab, start, settle, lastZip, pages, status }) {
    // Redirects must not reach blocked addresses or wander into another site.
    const exits = await openTab(`${SITE}/saidas.html`);
    const outside = await start(exits, { wholeSite: false, pageLimit: 10, maxDepth: 3 });
    const log = await fetch(`${SITE}/_requests`).then(r => r.json());
    check('redirect to logout is never followed', !log.some(line => / \/logout$/.test(line)));
    check('other site is not crawled', !log.some(line => line.includes('outro-filho')) && !pages(outside).some(n => outside[n].includes('<h1>Outro site</h1>')));

    // An endless calendar: only "Save ZIP now" ends it.
    const calendar = await openTab(`${SITE}/calendario`);
    await run(`startJob(${calendar}, { wholeSite: true })`);
    for (let i = 0; i < 200 && (await status()).done < 4; i++) await sleep(200);
    await run(`finishJob(${calendar})`);
    await settle();
    const whole = await lastZip();
    const report = JSON.parse(whole['clone-report.json']);
    check(`save now ends an endless site (${pages(whole).length} pages)`, Boolean(whole['index.html']) && pages(whole).length >= 4 && report.notCaptured.length >= 1);
    check('sitemap reaches a page no link points to', pages(whole).some(n => whole[n].includes('<h1>Escondida</h1>')));

    const tabId = await openTab(`${SITE}/extras.html`);
    const tabsBefore = await run('chrome.tabs.query({}).then(tabs => tabs.length)');
    const files = await start(tabId, { pageLimit: 20, maxDepth: 1 });
    const names = Object.keys(files);
    const index = files['index.html'];
    const served = await fetch(`${SITE}/_requests`).then(r => r.json());
    check('pdf attachment saved and linked', names.some(n => /assets\/files\/.*bolo\.pdf$/.test(n)) && /href="assets\/files\/\w+_bolo\.pdf"/.test(index));
    check('attachment without extension saved under its name', names.some(n => /assets\/files\/.*extra\.pdf$/.test(n)) && /href="assets\/files\/\w+_extra\.pdf"/.test(index));
    check('slow page retried and saved', pages(files).some(n => files[n].includes('<h1>Lento</h1>')));
    check('destructive links never visited', !served.some(line => /logout|excluir/.test(line)));
    check('no leftover tabs', await run('chrome.tabs.query({}).then(tabs => tabs.length)') === tabsBefore);
}

(async () => {
    const server = spawn(process.execPath, [path.join(repo, 'tests/fixtures/serve.js')], { stdio: 'ignore' });
    const browser = spawn(edge, ['--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`,
        `--load-extension=${repo}`, `--disable-extensions-except=${repo}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    try {
        await main(await findWorker());
    } finally {
        browser.kill();
        server.kill();
        await sleep(1500);
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    }
})().catch(error => { console.error('ERROR', error.message); process.exitCode = 1; });
