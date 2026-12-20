# duckCloner: clonar o site inteiro

Status: aguardando aprovação.

## Intenção

Salvar um site completo (por exemplo, um de receitas) para usar 100% offline, incluindo o que só aparece ao clicar em botões e os arquivos anexos. "Clonar tudo" é o objetivo; o que depende do servidor no momento do uso fica registrado no relatório em vez de falhar em silêncio.

## Objetivos

- Capturar todas as páginas alcançáveis do mesmo domínio, por link ou por botão, sem o teto atual de 100 páginas e 5 níveis.
- Baixar os anexos e fazê-los abrir offline.
- Fazer os botões da cópia funcionarem sem o código original do site.
- Parecer com o original.
- Permitir pausar, retomar e sobreviver a fechamento do navegador.
- Ocultação de dados pessoais como opção do menu.

## Fora do escopo

- Login, comentários, carrinho, pagamento e outras ações que gravam no servidor.
- Busca do próprio site (substituída pelo índice pesquisável, abaixo).
- Vídeos de YouTube e similares, streaming e conteúdo protegido (DRM).
- Contornar CAPTCHA, paywall ou bloqueio. O usuário resolve o CAPTCHA na aba e a captura continua.
- Páginas de outros domínios (os recursos delas, como imagens e fontes, são baixados).

## Não pode acontecer

- A captura apagar, comprar, pagar, sair da conta ou enviar algo.
- Perder horas de captura por uma interrupção.
- A cópia parecer completa quando algo ficou de fora.

## Restrições

Extensão Manifest V3, JavaScript puro, sem etapa de build. A cópia abre direto do disco (`file://`), sem servidor.

## Abordagens consideradas

| Abordagem | Ganha | Perde |
|---|---|---|
| Só ler o código das páginas | rápido e sem risco | botões que só revelam o destino ao clicar |
| Clicar em tudo | maior cobertura | pode acionar ações destrutivas na conta logada |
| **Combinado (escolhida)** | cobertura quase igual, com travas | mais lento; o risco não é zero |

A escolha do combinado é a leitura de "clonar tudo" como cobertura máxima de conteúdo, não como acionar qualquer botão. Confirmar na aprovação.

## Como funciona

### 1. Um motor só

Snapshot e Visual flow passam a usar a mesma captura. Hoje são duas (`extractionFunc` em `background.js` e `capture` em `core/flowEngine.js`).

### 2. Fila persistente

Páginas pendentes, feitas e com falha, o HTML e os arquivos baixados ficam no IndexedDB. A captura continua de onde parou depois de pausa, queda do service worker ou do navegador. Exige a permissão `unlimitedStorage`.

### 3. Descoberta

Para cada página: links, endereços em atributos e em `onclick`, paginação, rolagem infinita e `sitemap.xml`. Endereços repetidos e páginas de conteúdo idêntico contam uma vez.

No modo "site inteiro" não há teto. O painel mostra o total encontrado e permite parar e gerar o ZIP com o que já existe, o que protege contra sites que criam endereços sem fim (calendários, filtros). O modo com limite continua disponível.

### 4. Exploração por cliques

Numa aba própria, depois da leitura do código, aciona os botões, abas e expansores que ainda não têm destino conhecido. O resultado é uma de três coisas:

| O clique | O que se salva | Na cópia o botão |
|---|---|---|
| muda de endereço | uma nova página na fila | vira link para ela |
| muda a tela (janela, aba, "ver mais") | o trecho revelado | abre e fecha esse trecho |
| baixa um arquivo | o anexo | aponta para o arquivo local |

Travas:

- Ignora botões e endereços de excluir, remover, comprar, pagar, assinar, sair, cancelar e enviar, em português e inglês, e tudo que envia formulário.
- Bloqueia na aba qualquer requisição que não seja de leitura (`declarativeNetRequest`, permissão nova).
- Recusa as caixas de confirmação da página.
- Lista no relatório cada botão ignorado.

Risco que sobra: um botão sem nome reconhecível que altere dados por uma requisição de leitura. O painel avisa antes de explorar um site logado, e a exploração por cliques pode ser desligada.

### 5. Fidelidade

Passam a ser capturados: estilos criados por JavaScript, shadow DOM, `canvas` (como imagem), quadros do mesmo domínio e vídeos em arquivo direto. O que não der para copiar vira um aviso visível no lugar.

### 6. Índice pesquisável

O ZIP ganha uma página com todas as páginas e anexos, com busca por título e texto. Substitui a busca do site, que depende de servidor.

### 7. Opção "Ocultar dados pessoais"

No menu, ligada por padrão, lembrada entre usos e válida para os dois modos. Desligada, o texto da página é copiado como está. Senhas, campos preenchidos e campos ocultos são sempre apagados, e endereços com tokens são sempre limpos no relatório.

### 8. Saída

Um ZIP com `index.html`, páginas, anexos, índice e relatório (capturado, ignorado, falhou e por quê). Acima de cerca de 1 GB, dividido em partes que se extraem na mesma pasta.

O ritmo é contido (poucas abas, pausa entre páginas, espera maior quando o site responde "muitas requisições").

## Ordem de entrega

Cada etapa termina usável.

1. **Base:** motor único, fila persistente, opção de ocultar dados, testes.
2. **Site inteiro:** sem teto, paginação, sitemap, anexos, pausar e retomar.
3. **Botões:** exploração por cliques, travas, religação na cópia.
4. **Fidelidade e índice.**

## Como saber que funcionou

Um site de teste local com receitas abertas por link, por botão que navega, por janela, por aba e em PDF, além de botões "Excluir" e "Sair" que registram se foram acionados.

Aceite: com a rede desligada, todas as receitas abrem na cópia, o PDF abre, e o registro mostra que "Excluir" e "Sair" nunca foram acionados. Funções puras testadas com `node --test`.

## Fica a critério de quem implementar

Divisão dos arquivos, formato do banco, intervalos e tempos limite, e a lista exata de palavras ignoradas.
