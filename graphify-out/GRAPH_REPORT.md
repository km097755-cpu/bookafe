# Graph Report - bookafe  (2026-12-14)

## Corpus Check
- Corpus is ~25,167 words - fits in a single context window. You may not need a graph.

## Summary
- 143 nodes · 247 edges · 11 communities (7 shown, 4 thin omitted)
- Extraction: 90% EXTRACTED · 10% INFERRED · 0% AMBIGUOUS · INFERRED: 24 edges (avg confidence: 0.9)
- Token cost: 278,781 input · 0 output

## Community Hubs (Navigation)
- Servidor Pix (Worker)
- Cardápio, Carrinho e Pedido
- Pagamento Pix no Site
- QR das Mesas e Pix Automático
- Config npm do Worker
- Biblioteca de QR Code
- Mercado Pago e Segredos
- Script de Instalação
- Navegação por Abas
- Tema Visual

## God Nodes (most connected - your core abstractions)
1. `pixAutomatico()` - 12 edges
2. `fetch()` - 10 edges
3. `criar()` - 10 edges
4. `pagina()` - 10 edges
5. `itensDoPedido()` - 8 edges
6. `pixComum()` - 8 edges
7. `mensagem() (WhatsApp order text)` - 8 edges
8. `enviar()` - 8 edges
9. `Bookafé · Cardápio digital` - 8 edges
10. `status()` - 7 edges

## Surprising Connections (you probably didn't know these)
- `POST /pix (cria a cobrança e confere total vs itens)` --references--> `criar()`  [INFERRED]
  pix-automatico/README.md → pix-automatico/worker.js
- `Pix QR Code no padrão do Banco Central (valor + identificador BKF...)` --semantically_similar_to--> `Pix automático do Bookafé`  [INFERRED] [semantically similar]
  README.md → pix-automatico/README.md
- `Pix automático (confirmação pelo Mercado Pago, opcional)` --semantically_similar_to--> `Fallback para o Pix comum se o servidor cair`  [INFERRED] [semantically similar]
  README.md → pix-automatico/README.md
- `QR Mesa 1-10 (escolha e pague com Pix pelo celular)` --references--> `Pix QR Code no padrão do Banco Central (valor + identificador BKF...)`  [INFERRED]
  qr-mesas.pdf → README.md
- `qr-mesas.pdf (Balcão + Mesas 1-10, 2 folhas A4)` --implements--> `Layout de impressão A4 (2 colunas, 6 por folha)`  [INFERRED]
  qr-mesas.pdf → qr-mesas.html

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Pix automático charge lifecycle (create, poll, persist, resume)** — index_pixautomatico, index_consultar, index_salvacobranca, index_retomarpix, index_abrircobranca, index_estadopix, index_cobranca [EXTRACTED 1.00]
- **Static Pix BR Code generation** — index_pixpayload, index_tlv, index_limpa, index_crc16, index_desenhapix, index_qrcode [EXTRACTED 1.00]
- **Order submission flow (validate, pay, send via WhatsApp)** — index_validar, index_abrirpix, index_enviar, index_mensagem, index_show [INFERRED 0.85]
- **Pix automático payment confirmation flow** — pix_automatico_readme_post_pix, pix_automatico_readme_status_polling, pix_automatico_readme_get_pix_status, pix_automatico_readme_hmac_signature, pix_automatico_readme_get_p_conferencia, pix_automatico_readme_link_conferir_antes_de_preparar [EXTRACTED 1.00]
- **Table QR code generation and printing pipeline** — qr_mesas_gerar, qr_mesas_card, qr_mesas_qrsvg, qr_mesas_endereco_padrao, readme_github_pages, qr_mesas_printable_sheet [INFERRED 0.85]
- **Worker secrets configured via wrangler** — pix_automatico_readme_mp_access_token, pix_automatico_readme_link_secret, pix_automatico_readme_payer_email [EXTRACTED 1.00]

## Communities (11 total, 4 thin omitted)

### Community 0 - "Servidor Pix (Worker)"
Cohesion: 0.12
Nodes (25): GET /p/:id?t= (página de conferência), GET /pix/:id?t= (status do Pix), LINK_SECRET (secret), assina(), chave(), confere(), corsHeaders(), criar() (+17 more)

### Community 1 - "Cardápio, Carrinho e Pedido"
Cohesion: 0.13
Nodes (26): CARDAPIO (menu data), cart (order state), change(), cobranca (Pix automático charge state), controle(), enviar(), itensDoPedido(), LOJA (store config) (+18 more)

### Community 2 - "Pagamento Pix no Site"
Cohesion: 0.14
Nodes (22): abrirCobranca(), abrirPix(), avisoPix(), consultar() (Pix status polling), crc16(), desenhaPix(), estadoPix(), Fluxo do pedido em 3 passos (stepCart, stepPix, stepDone) (+14 more)

### Community 3 - "QR das Mesas e Pix Automático"
Cohesion: 0.13
Nodes (21): Cloudflare Workers (servidor grátis), Pix automático do Bookafé, wrangler.toml ajustes (ALLOWED_ORIGINS, MAX_CENTS, EXPIRA_MIN), QR Balcão (ver o cardápio e pedir pelo WhatsApp), card(), ENDERECO_PADRAO, gerar(), QR Mesa 1-10 (escolha e pague com Pix pelo celular) (+13 more)

### Community 4 - "Config npm do Worker"
Cohesion: 0.22
Nodes (9): devDependencies, wrangler@^4, name, private, scripts, deploy, test, type (+1 more)

### Community 5 - "Biblioteca de QR Code"
Cohesion: 0.28
Nodes (6): createDataURL(), qrcode-generator 1.4.4 (Kazuhiko Arase, MIT), QRMath, qrPolynomial(), QRRSBlock, QRUtil

### Community 6 - "Mercado Pago e Segredos"
Cohesion: 0.40
Nodes (5): Mercado Pago (Checkout Transparente / API de Pagamentos), MP_ACCESS_TOKEN (secret), npm test (Mercado Pago simulado), PAYER_EMAIL (secret), POST /pix (cria a cobrança e confere total vs itens)

## Knowledge Gaps
- **11 isolated node(s):** `HOME`, `spy() (tab scroll-spy)`, `QRRSBlock`, `Fluxo do pedido em 3 passos (stepCart, stepPix, stepDone)`, `Tema visual papel creme + café (CSS vars, modo escuro)` (+6 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 33 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Link 'Conferir antes de preparar' (regra: só prepara quem viu PAGO ✅)` connect `QR das Mesas e Pix Automático` to `Servidor Pix (Worker)`?**
  _High betweenness centrality (0.068) - this node is a cross-community bridge._
- **What connects `HOME`, `spy() (tab scroll-spy)`, `QRRSBlock` to the rest of the system?**
  _11 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Servidor Pix (Worker)` be split into smaller, more focused modules?**
  _Cohesion score 0.12121212121212122 - nodes in this community are weakly interconnected._
- **Why does `GET /p/:id?t= (página de conferência)` connect `Servidor Pix (Worker)` to `QR das Mesas e Pix Automático`?**
  _High betweenness centrality (0.068) - this node is a cross-community bridge._
- **Should `Cardápio, Carrinho e Pedido` be split into smaller, more focused modules?**
  _Cohesion score 0.1330049261083744 - nodes in this community are weakly interconnected._
- **Should `Pagamento Pix no Site` be split into smaller, more focused modules?**
  _Cohesion score 0.14333333333333334 - nodes in this community are weakly interconnected._
- **Should `QR das Mesas e Pix Automático` be split into smaller, more focused modules?**
  _Cohesion score 0.13 - nodes in this community are weakly interconnected._