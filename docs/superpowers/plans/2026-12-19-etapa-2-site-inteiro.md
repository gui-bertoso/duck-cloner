# duckCloner etapa 2 (Site inteiro) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capturar o site inteiro, sem teto de páginas, com os anexos abrindo offline.

**Architecture:** A fila persistente da etapa 1 continua. Antes de abrir cada endereço, uma requisição `HEAD` decide se é página, anexo ou "espere". O sitemap alimenta a fila, o usuário pode encerrar e gerar o ZIP a qualquer momento, e ZIPs grandes saem em partes.

**Tech Stack:** Manifest V3, JavaScript puro, JSZip, `node --test`; verificação de ponta a ponta em Edge sem janela.

**Spec:** `docs/superpowers/specs/2026-12-19-clonar-tudo-design.md` (etapa 2).

## Global Constraints

- Manifest V3, sem etapa de build nem dependências; a cópia abre de `file://`.
- "Site inteiro" não tem teto de páginas nem de profundidade; o modo com limite continua (1 a 100, 0 a 5). `null` significa sem limite.
- Só páginas do mesmo domínio; anexos e recursos de outros domínios são baixados.
- Nunca visitar endereços de excluir, remover, comprar, pagar, assinar, sair, cancelar ou enviar, em português e inglês.
- ZIP acima de 1 GB é dividido em partes que se extraem na mesma pasta.
- Nada ignorado fica em silêncio: o relatório diz o quê e por quê.
- Textos da interface em inglês, no tema escuro atual. Trabalho no branch `etapa-2-site-inteiro`.

## Review Focus

1. Calendário ou filtro que gera endereços sem fim: "Save ZIP now" encerra com o que há. Teste na Task 5.
2. Anexo sem extensão (`/baixar?id=7`) não pode disparar um download do navegador. Teste na Task 2.
3. Site respondendo 429: esperar e tentar de novo, sem marcar como falha. Teste na Task 3.
4. Dois anexos de mesmo nome (`receita.pdf`) em pastas diferentes não se sobrescrevem. Teste na Task 2.
5. Retomar a partir de outra aba não deve puxar o usuário para ela a cada página. Teste na Task 1.

---

### Task 1: Verificação no repo e pendências que pioram em capturas longas

**Files:** Create `tests/e2e.js`, `tests/fixtures/site/` (acrescentar o que cada task pedir). Modify `package.json`, `core/crawler.js`.

**Interfaces:** Produces `npm run e2e` (perfil temporário do Edge, extensão carregada, `chrome.downloads.download` interceptado, imprime `PASS`/`FAIL`, sai 1 se falhar).

- [ ] **Step 1:** `tests/e2e.js` com os casos da etapa 1: quatro páginas com links locais; e-mail oculto ou mantido conforme a opção; senha sempre ausente; CSS com fundo local; pausar e retomar; Visual flow sem rolar a página; popup com opção lembrada e retomada oferecida. `"e2e": "node tests/e2e.js"`.
- [ ] **Step 2:** `npm run e2e`, esperado: tudo `PASS`.
- [ ] **Step 3:** Casos novos: retomar a partir de uma aba `about:blank` mantém a aba ativa do usuário; `pageLimit: 2` com o item inicial reposto em `pending` depois de salvo ainda gera 2 páginas.
- [ ] **Step 4:** `npm run e2e`, esperado: os dois `FAIL`.
- [ ] **Step 5:** Em `crawler.js`, voltar o foco só quando a aba principal tem a origem de `job.startUrl`; contar páginas por um `Set` de `filename`.
- [ ] **Step 6:** `npm test && npm run e2e`, tudo PASS. Commit `test: end-to-end harness; fix resume focus and page count`.

### Task 2: Classificar endereços e baixar anexos

**Files:** Modify `engines/linkEngine.js`, `core/assets.js`, `core/capture.js`, `core/crawler.js`. Test `tests/links.test.js`, `tests/assets.test.js`.

**Interfaces:**
- Produces `CatClonerLinkEngine.classify(url: string, pageUrl: string): 'page'|'attachment'|'blocked'|'external'`; `discover` devolve só `page`; `attachments(snapshot, pageUrl): string[]`.
- `capturePage` passa a devolver também `attachments: string[]`.
- Tipo de arquivo novo `file` (pasta `assets/files`, extensão de reserva `bin`).
- Anexos entram em `job.pageMap` como `url → localPath`, e assim `rewriteLinks` religa os links.

- [ ] **Step 1:** Testes:

```js
const at = url => classify(url, 'https://a.com/r');
test('attachments by extension, any domain', () => { assert.equal(at('https://a.com/f/receita.PDF'), 'attachment'); assert.equal(at('https://cdn.com/x.docx'), 'attachment'); });
test('destructive routes are blocked', () => ['https://a.com/logout', 'https://a.com/receita/excluir/3', 'https://a.com/x?action=delete', 'https://a.com/carrinho/comprar'].forEach(u => assert.equal(at(u), 'blocked')));
test('recipe pages are pages', () => ['https://a.com/sair-para-jantar', 'https://a.com/receitas?page=2'].forEach(u => assert.equal(at(u), 'page')));
test('same name, different folder', () => assert.notEqual(localPathFor('https://a.com/1/receita.pdf', 'file').localPath, localPathFor('https://a.com/2/receita.pdf', 'file').localPath));
```

- [ ] **Step 2:** `npm test`, FAIL.
- [ ] **Step 3:** Implementar. Bloqueio compara segmentos inteiros do caminho e valores de `action`/`do`, não pedaços de palavra. Extensões de anexo: `pdf zip rar 7z doc docx xls xlsx ppt pptx odt ods epub csv txt mp3 mp4 webm`. O crawler baixa `data.attachments` com a mesma função `download`.
- [ ] **Step 4:** `npm test`, PASS.
- [ ] **Step 5:** Fixture: `bolo.html` com link para `bolo.pdf` e para `logout.html`. Caso no e2e: o PDF está no ZIP, o link aponta para `assets/files/`, e o servidor não registrou acesso a `logout.html`. `npm run e2e` PASS.
- [ ] **Step 6:** Commit `feat: download attachments and skip destructive links`.

### Task 3: Sondagem antes de abrir, anexos sem extensão e ritmo

**Files:** Create `core/probe.js`, `tests/probe.test.js`. Modify `core/crawler.js`, `background.js` (`importScripts`), `tests/fixtures/serve.js`.

**Interfaces:** Produces `CatClonerProbe.decide(status: number, headers: Headers, attempt: number): {action: 'page'|'file'|'wait'|'fail', waitMs?: number, filename?: string}`.

- [ ] **Step 1:** Testes:

```js
const h = object => new Headers(object);
test('html is a page', () => assert.equal(decide(200, h({ 'content-type': 'text/html' }), 0).action, 'page'));
test('disposition is a file', () => assert.deepEqual(decide(200, h({ 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="r.pdf"' }), 0), { action: 'file', filename: 'r.pdf' }));
test('429 honours retry-after, capped', () => { assert.equal(decide(429, h({ 'retry-after': '7' }), 0).waitMs, 7000); assert.equal(decide(503, h({}), 20).action, 'fail'); assert.ok(decide(429, h({}), 4).waitMs <= 300000); });
test('HEAD refused falls back to page', () => assert.equal(decide(405, h({}), 0).action, 'page'));
```

- [ ] **Step 2:** `npm test`, FAIL.
- [ ] **Step 3:** Implementar: espera `Retry-After`, ou `5000 * 2^attempt`, teto 300000; desiste após 6 tentativas. No crawler, `HEAD` com `credentials: 'include'` antes de criar a aba; `file` baixa sem abrir aba; pausa de 500 ms entre páginas; a espera pode ser interrompida por Pause.
- [ ] **Step 4:** `npm test`, PASS.
- [ ] **Step 5:** `serve.js`: `/baixar` devolve PDF como anexo; `/lento.html` devolve 429 na primeira vez. E2E: o PDF vem no ZIP, nenhuma aba é aberta para ele, e `lento.html` aparece como página. PASS.
- [ ] **Step 6:** Commit `feat: probe addresses and back off when asked`.

### Task 4: Sitemap, paginação e conteúdo repetido

**Files:** Create `core/sitemap.js`, `tests/sitemap.test.js`. Modify `core/crawler.js`, `core/queue.js`, `engines/linkEngine.js`, `core/capture.js`.

**Interfaces:**
- Produces `CatClonerSitemap.parse(xml: string): {pages: string[], sitemaps: string[]}`; `CatClonerSitemap.discover(origin, signal): Promise<string[]>` (linhas `Sitemap:` do `robots.txt` e `/sitemap.xml`, até 50 arquivos).
- `planEnqueue` aceita `maxDepth === null`.
- `resolvePage(pageMap, requestedUrl, finalUrl, isStart, contentKey?, contentMap?)`: mesmo `contentKey` (hash do HTML) devolve o arquivo existente com `duplicate: true`.

- [ ] **Step 1:** Testes:

```js
test('parses urlset and index', () => { assert.deepEqual(parse('<urlset><url><loc> https://a.com/x?a=1&amp;b=2 </loc></url></urlset>').pages, ['https://a.com/x?a=1&b=2']); assert.deepEqual(parse('<sitemapindex><sitemap><loc>https://a.com/s.xml</loc></sitemap></sitemapindex>').sitemaps, ['https://a.com/s.xml']); });
test('no depth ceiling', () => assert.equal(planEnqueue(new Set(), ['u'], 99, null).length, 1));
test('identical content shares a file', () => { const map = {}, content = {}; const a = resolvePage(map, 'https://a.com/1', 'https://a.com/1', false, 'k', content); const b = resolvePage(map, 'https://a.com/2', 'https://a.com/2', false, 'k', content); assert.equal(b.filename, a.filename); assert.equal(b.duplicate, true); });
```

- [ ] **Step 2:** `npm test`, FAIL.
- [ ] **Step 3:** Implementar. Sitemap só alimenta a fila no modo sem limite e passa por `classify`. `discover` inclui `link[rel="next"]`. Em `capturePage`, novo parâmetro `maxScrolls` (20; 200 no modo sem limite). `contentMap` é salvo no job.
- [ ] **Step 4:** `npm test`, PASS. Commit `feat: sitemap discovery, pagination and content dedupe`.

### Task 5: Modo "site inteiro" e encerrar quando quiser

**Files:** Modify `background.js`, `core/crawler.js`, `popup.html`, `popup.js`, `style.css`.

**Interfaces:**
- `startClone {tabId, options: {wholeSite: boolean, pageLimit, maxDepth, redact}}`; com `wholeSite`, o job grava `pageLimit: null, maxDepth: null`.
- Mensagem nova `finishClone {tabId}`: rodando, o crawler sai do laço (`hooks.isFinishing()`); pausado, exporta direto.
- `jobStatus` devolve `{done, pending, found}`; `CatClonerStore.countPages(jobId): Promise<number>`.

- [ ] **Step 1:** Caso no e2e: fixture `calendario.html` com um servidor que sempre gera "próximo"; `wholeSite`, depois de 3 páginas enviar `finishClone`: sai um ZIP com `index.html`, e o relatório lista `notCaptured`.
- [ ] **Step 2:** `npm run e2e`, FAIL.
- [ ] **Step 3:** Implementar. Popup: chave "Whole site" que desabilita os dois campos; botão "Save ZIP now" no progresso e no quadro de retomada. Progresso: `N saved · M waiting`.
- [ ] **Step 4:** `npm test && npm run e2e`, PASS. Commit `feat: whole-site mode with save-now`.

### Task 6: ZIP em partes e versão 5.1.0

**Files:** Modify `core/exporter.js`, `offscreen.js`, `background.js`, `manifest.json`, `core/core.js`, `popup.html`, `README.md`, `CHANGELOG.md`. Test `tests/volumes.test.js`.

**Interfaces:** Produces `CatClonerExporter.planVolumes(entries: {path, size}[], maxBytes: number): string[][]`; `zipBuild` passa a responder `{blobUrls: string[], filename, failures}` (`nome.part1.zip`, `nome.part2.zip` quando há mais de um).

- [ ] **Step 1:** Testes:

```js
test('splits by size and keeps order', () => assert.deepEqual(planVolumes([{ path: 'a', size: 6 }, { path: 'b', size: 6 }, { path: 'c', size: 3 }], 10), [['a'], ['b', 'c']]));
test('oversized file gets its own volume', () => assert.deepEqual(planVolumes([{ path: 'big', size: 50 }, { path: 'a', size: 1 }], 10), [['big'], ['a']]));
```

- [ ] **Step 2:** `npm test`, FAIL.
- [ ] **Step 3:** Implementar com `maxBytes = 1024 ** 3`, um `JSZip` por vez para não somar memória; `index.html` e o relatório na primeira parte.
- [ ] **Step 4:** Versão `5.1.0` nos quatro lugares, README e CHANGELOG.
- [ ] **Step 5:** `npm test && npm run e2e`, PASS. Commit `feat: split large archives; 5.1.0`.
