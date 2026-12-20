# duckCloner etapa 3 (Botões) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Copiar o que só aparece ao clicar em botões e fazer esses botões funcionarem na cópia offline.

**Architecture:** Depois de capturar uma página, o service worker aciona um botão por vez na aba do crawler, com uma trava de rede que só deixa passar leitura. Cada clique resulta em nova página, trecho revelado ou arquivo. A cópia ganha um script próprio pequeno (`duck-runtime.js`) que religa os botões.

**Tech Stack:** Manifest V3, JavaScript puro, `declarativeNetRequest`, `node --test`, verificação em Edge sem janela.

**Spec:** `docs/superpowers/specs/2026-12-19-clonar-tudo-design.md` (seção 4, etapa 3).

## Global Constraints

- Sem etapa de build nem dependências; a cópia abre de `file://`.
- Nunca acionar excluir, remover, comprar, pagar, assinar, sair, cancelar, enviar (português e inglês), nem nada que envie formulário.
- Na aba explorada só passam requisições de leitura (`GET`, `HEAD`, `OPTIONS`).
- Caixas de confirmação da página são recusadas.
- Cada botão ignorado aparece no relatório com o motivo.
- Opção "Click buttons" no popup: **desligada por padrão**, com o aviso "Clicks buttons while logged in. Sign out first on sites you manage."
- Ocultação de dados e limpeza de formulários valem também para os trechos revelados.
- Branch `etapa-3-botoes`.

## Review Focus

1. Botão de ícone sem texto, cujo único indício é a classe (`btn-delete`, ícone de lixeira): deve ser ignorado. Teste na Task 1.
2. Botão que envia `POST` por `fetch`: a requisição não chega ao servidor. Teste na Task 3.
3. Clique que navega e muda o DOM da volta: os botões seguintes ainda são encontrados. Teste na Task 3.
4. O mesmo botão em toda página (menu, "newsletter") é acionado uma vez só. Teste na Task 3.
5. Página com centenas de botões (curtir em cada cartão): há teto de 60 cliques por página, registrado no relatório. Teste na Task 3.

---

### Task 1: Regras de clique

**Files:** Create `core/clickRules.js`, `tests/clickRules.test.js`.

**Interfaces:** Produces `CatClonerClickRules.skipReason(button: {text, label, title, name, id, className, type, inForm: boolean, href}): string|null` e `signature(button): string`. Razões: `'destructive'`, `'submits a form'`, `'link'` (tem `href` real, já coberto pela fila).

- [ ] **Step 1:** Testes:

```js
const b = extra => ({ text: '', label: '', title: '', name: '', id: '', className: '', type: 'button', inForm: false, href: '', ...extra });
test('destructive words in any attribute', () => [{ text: 'Excluir' }, { label: 'Remove item' }, { className: 'btn btn-delete' }, { id: 'logoutButton' }, { title: 'Sair da conta' }, { className: 'icon-trash' }]
  .forEach(x => assert.equal(skipReason(b(x)), 'destructive', JSON.stringify(x))));
test('form submit is skipped', () => assert.equal(skipReason(b({ text: 'OK', type: 'submit', inForm: true })), 'submits a form'));
test('recipe buttons are allowed', () => ['Ver receita', 'Ingredientes', 'Mostrar mais', 'Modo de preparo'].forEach(text => assert.equal(skipReason(b({ text })), null)));
```

- [ ] **Step 2:** `npm test`, FAIL.
- [ ] **Step 3:** Implementar. Separar `camelCase`, `-` e `_` antes de comparar palavras; lista: a de `linkEngine.js` mais `trash bin excluir sair logout`.
- [ ] **Step 4:** PASS. Commit `feat: decide which buttons are safe to click`.

### Task 2: Captura de trechos e script da cópia

**Files:** Create `core/offlineRuntime.js`, `tests/rewrite.test.js` (acrescentar). Modify `core/capture.js`, `core/rewrite.js`, `core/exporter.js`, `offscreen.html`.

**Interfaces:**
- Produces `CatClonerCapture.processTree(document, {redact}) → {assets, attachments}` (a cadeia de motores que hoje está em `capturePage`, reutilizada por página e trecho) e `captureFragment(element, {redact}) → {html, assets, attachments}`.
- Contrato na cópia: `data-dc-go="<url>"` navega; `data-dc-show="<id>"` mostra `<template id="<id>">` numa janela com botão fechar e `Esc`; `data-dc-toggle="<id>"` alterna `hidden` do elemento.
- `rewriteLinks` passa a tratar também `data-dc-go`.
- O exporter adiciona `duck-runtime.js` e um `<script src="duck-runtime.js">` nas páginas que usam `data-dc-*`.

- [ ] **Step 1:** Teste: `rewriteLinks('<button data-dc-go="https://a.com/r?id=1&amp;v=2">', map)` vira `data-dc-go="p_1.html"`.
- [ ] **Step 2:** `npm test`, FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** `npm test && npm run e2e`, tudo PASS (a captura de página não muda). Commit `feat: offline runtime and fragment capture`.

### Task 3: Explorador

**Files:** Create `core/interact.js` (roda na aba), `core/explorer.js` (roda no worker), `tests/fixtures/site/botoes.html`. Modify `core/guard.js`, `core/crawler.js`, `background.js`, `tests/e2e.js`, `tests/fixtures/serve.js`.

**Interfaces:**
- `CatClonerInteract.list(): {path, ...descritor}[]` (`button, [role=button], [role=tab], summary, [aria-controls], [aria-expanded], [onclick]`); `click(path): Promise<{kind: 'none'|'revealed'|'toggled', id?, html?, assets?}>` (espera o DOM parar, até 3 s).
- `CatClonerExplorer.explore(tabId, url, {redact, seen: Map, isStopped}): Promise<{marks: {path, attr, value}[], links: string[], fragments, assets, attachments, skipped: {label, reason}[]}>`.
- `CatClonerGuard.readOnly(tabId)`: regra que bloqueia `post put patch delete` na aba.
- O crawler aplica `marks` ao HTML salvo, acrescenta os `links` à fila e os `skipped` ao relatório. Navegação detectada por `tab.url`; depois volta a `url`, espera renderizar e relista. Download detectado por `chrome.downloads.onCreated` da aba: cancelar, apagar do histórico e tratar como anexo (permissão já existente). `confirm`, `alert`, `prompt` e `window.open` são substituídos no mundo `MAIN`.

- [ ] **Step 1:** Fixture `botoes.html`: botão que navega por `location.href`, botão que usa `history.pushState`, janela criada por JavaScript, abas, "ver mais", botão que baixa PDF, botão "Excluir" que faz `POST /apagado`, botão sem nome que faz `POST /gravar`, `confirm()` antes de `GET /confirmado`, 80 botões "curtir", e o mesmo botão de menu em duas páginas.
- [ ] **Step 2:** Casos no e2e: cada receita escondida está no ZIP; o servidor não registrou `POST` algum nem `/confirmado`; o relatório lista `Excluir` como `destructive` e o excedente como `click limit`; o botão de menu foi acionado uma vez.
- [ ] **Step 3:** `npm run e2e`, FAIL.
- [ ] **Step 4:** Implementar, com teto de 60 cliques por página e `seen` por `signature` entre páginas.
- [ ] **Step 5:** `npm test && npm run e2e`, PASS. Commit `feat: explore buttons behind a read-only guard`.

### Task 4: Opção no popup, aceite offline e 5.2.0

**Files:** Modify `popup.html`, `popup.js`, `background.js`, `tests/e2e.js`, `manifest.json`, `core/core.js`, `README.md`, `CHANGELOG.md`.

**Interfaces:** `startClone` recebe `options.clickButtons: boolean` (padrão `false`), gravado no job.

- [ ] **Step 1:** Caso de aceite no e2e: extrair o ZIP numa pasta temporária, abrir `file://…/index.html`, clicar em cada botão e conferir o texto de cada receita na tela; um clique na janela fecha com `Esc`.
- [ ] **Step 2:** `npm run e2e`, FAIL na opção ausente.
- [ ] **Step 3:** Chave "Click buttons" com o aviso; versão `5.2.0` nos quatro lugares; README e CHANGELOG.
- [ ] **Step 4:** `npm test && npm run e2e`, PASS. Commit `feat: click-buttons option; 5.2.0`.
