# duckCloner etapa 4 (Fidelidade e índice) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A cópia parece com o original e tem um índice com busca.

**Architecture:** Antes de clonar o DOM, a aba materializa o que só existe em memória (estilos, shadow DOM, `canvas`, quadros) em marcação comum; os motores passam a percorrer também o conteúdo de `<template>`. O exporter gera a página de índice a partir do texto guardado de cada página.

**Tech Stack:** Manifest V3, JavaScript puro, `node --test`, verificação em Edge sem janela abrindo a cópia de `file://`.

**Spec:** `docs/superpowers/specs/2026-12-19-clonar-tudo-design.md` (seções 5 e 6).

## Global Constraints

- Sem etapa de build nem dependências; a cópia abre de `file://`.
- Scripts do site continuam removidos.
- O que não der para copiar vira um aviso visível no lugar, nunca um vazio silencioso.
- Ocultação de dados vale para shadow DOM, quadros e o texto do índice. `canvas` é imagem e não é ocultado: o relatório diz isso.
- Nada muda no que é clicado nem nas travas das etapas 2 e 3.
- Branch `etapa-4-fidelidade`.

## Review Focus

1. Campo preenchido dentro de shadow DOM ou de um quadro continua apagado. Teste na Task 1.
2. `canvas` com imagem de outro domínio (leitura proibida) vira aviso, sem quebrar a captura. Teste na Task 1.
3. Quadro que contém a própria página não pode recursar sem fim (limite de 3 níveis). Teste na Task 2.
4. Título ou texto com `</script>` não quebra o índice. Teste na Task 3.
5. Busca sem acento ("pao") encontra "Pão". Teste na Task 3.

---

### Task 1: Estilos, shadow DOM e canvas

**Files:** Create `core/materialize.js`, `tests/fixtures/site/fiel.html`. Modify `core/capture.js`, `tests/e2e.js`.

**Interfaces:**
- Produces `CatClonerMaterialize.snapshot(document): Document` — devolve um documento destacado com: estilos de `CSSOM` (`insertRule`) e `adoptedStyleSheets` como `<style>`; cada shadow root aberta como `<template shadowrootmode="open">`; cada `canvas` como `<img>` em `data:`; sem alterar a página viva.
- `processTree(root, redact)` passa a percorrer recursivamente `template.content` para todos os motores.

- [ ] **Step 1:** Fixture `fiel.html`: regra criada com `insertRule`, folha em `adoptedStyleSheets`, elemento com shadow root contendo texto, e-mail, imagem e `input` preenchido, um `canvas` desenhado e um `canvas` contaminado por imagem de `localhost`.
- [ ] **Step 2:** Caso e2e que abre a cópia e confere: cor calculada das duas regras; texto visível dentro do shadow; e-mail oculto; valor do campo vazio; `img` no lugar do canvas; aviso no lugar do contaminado. `npm run e2e`, FAIL.
- [ ] **Step 3:** Implementar. Shadow roots fechadas ficam de fora e entram em `diagnostics.closedShadow` quando detectáveis (elemento personalizado sem filhos visíveis).
- [ ] **Step 4:** `npm test && npm run e2e`, PASS. Commit `feat: keep scripted styles, shadow DOM and canvas`.

### Task 2: Quadros

**Files:** Modify `core/capture.js`, `engines/jsEngine.js`, `tests/e2e.js`, `tests/fixtures/serve.js`.

**Interfaces:** Quadro do mesmo domínio vira `<iframe srcdoc="…">` já processado (mesma cadeia, até 3 níveis); os demais viram `<div class="duck-missing">External frame not saved: <host></div>`. `neutralize` deixa de remover os quadros com `srcdoc` gerados pela captura.

- [ ] **Step 1:** Caso e2e: `fiel.html` com um quadro local, um de `localhost` e um que aponta para a própria página. Conferir o texto do local (com seus recursos resolvidos), o aviso do externo e o fim da recursão. FAIL.
- [ ] **Step 2:** Implementar; caminhos `assets/…` dentro do `srcdoc` continuam relativos à página.
- [ ] **Step 3:** PASS. Commit `feat: save same-site frames and mark the others`.

### Task 3: Índice pesquisável

**Files:** Create `core/indexPage.js`, `tests/indexPage.test.js`. Modify `core/capture.js`, `core/crawler.js`, `core/exporter.js`, `offscreen.html`.

**Interfaces:**
- `capturePage` passa a devolver `text: string` (texto visível já ocultado, até 5000 caracteres); o crawler grava em cada página `{title, text}`.
- Produces `CatClonerIndexPage.build(entries: {file, title, text, kind: 'page'|'file'}[]): string` — HTML autônomo com campo de busca sem distinção de acento ou caixa; o exporter grava como `_indice.html` e inclui um link para ele em `index.html`.

- [ ] **Step 1:** Testes:

```js
const html = build([{ file: 'p_1.html', title: 'Pão </script>', text: 'fermento', kind: 'page' }]);
test('data cannot close the script', () => assert.equal(html.split('</script>').length, 2));
test('search ignores accents', () => assert.equal(CatClonerIndexPage.matches({ title: 'Pão', text: '' }, 'pao'), true));
test('every entry is linked', () => assert.match(html, /p_1\.html/));
```

- [ ] **Step 2:** `npm test`, FAIL.
- [ ] **Step 3:** Implementar; dados em JSON com `<` escapado; títulos inseridos com `textContent`.
- [ ] **Step 4:** Caso e2e: abrir `_indice.html`, digitar "pao", seguir o resultado. `npm test && npm run e2e`, PASS. Commit `feat: searchable index page`.

### Task 4: Pendências e versão 5.3.0

**Files:** Modify `core/capture.js`, `popup.js`, `manifest.json`, `core/core.js`, `popup.html`, `README.md`, `CHANGELOG.md`.

- [ ] **Step 1:** Caso e2e: botão que revela uma linha de tabela; a janela na cópia mantém a célula. FAIL.
- [ ] **Step 2:** `captureFragment` envolve `tr`, `td`, `li` no contêiner correspondente antes de reinterpretar.
- [ ] **Step 3:** Mensagem final de captura dividida: `Extract every part into the same folder.`
- [ ] **Step 4:** Versão `5.3.0` nos quatro lugares, README e CHANGELOG.
- [ ] **Step 5:** `npm test && npm run e2e`, PASS. Commit `feat: keep table fragments; 5.3.0`.
