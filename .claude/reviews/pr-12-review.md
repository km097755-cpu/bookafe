# PR Review: #12 — Pix automático pelo Mercado Pago

**Revisado**: 2026-12-14 (roteiro do `/ecc:code-review`, ECC v2.2.3)
**Commit**: 2ae5db5 (já mesclado na main)
**Decisão**: BLOCK — corrigir em um PR novo antes de ligar o `pixAutomatico` na loja
**Atualização**: achados 1, 2 e 3 corrigidos no PR #13 (preço lido do cardápio publicado, marcação "Entregue" no KV, limite de 20 Pix/min por IP). Achados 4 a 6 continuam abertos.

## Resumo
O servidor está bem montado: links assinados com HMAC, escape de HTML na página da equipe, chave de idempotência e segredos fora do código. O problema é que ele confia nos preços que o próprio navegador do cliente manda.

## Achados

### CRITICAL
1. **O cliente escolhe o preço** — `pix-automatico/worker.js:49-58`
   O servidor só confere se o total bate com os itens que o cliente enviou. Ele não sabe quanto custa cada item. Quem abrir o DevTools (ou mandar o pedido direto ao servidor) pode enviar `{"nome":"Cappuccino","q":1,"cents":1}`: o Pix sai de R$ 0,01 e a página da equipe mostra **PAGO ✅** em verde. O valor real aparece só em texto menor.
   **Correção**: guardar a tabela de preços no servidor (id → centavos). O cardápio manda só `{id, q}` e o servidor calcula nome, preço e total.

### HIGH
2. **Um Pix pago pode ser apresentado de novo** — `worker.js:108-132` (e a chave de idempotência em `worker.js:74`)
   O link de conferência vale para sempre e não fica marcado como "já usado". O cliente pode reenviar no WhatsApp o link de um pedido pago ontem, e a página mostra PAGO de novo. Reenviando o mesmo código de pedido com o mesmo total, o Mercado Pago devolve o pagamento antigo, já aprovado, por causa da chave `bkf-<pedido>-<total>`.
   **Correção rápida**: mostrar um alerta vermelho quando "Criado em" tiver mais de 2 h. **Correção completa**: Cloudflare KV com um botão "Entregue" na página. Na segunda abertura, a página mostra "JÁ ENTREGUE".

### MEDIUM
3. **Criação de cobranças sem limite** — `worker.js:27`
   Qualquer pessoa pode chamar `POST /pix` em loop e encher a conta do Mercado Pago de cobranças pendentes. O CORS não impede isso, porque só vale para navegadores.
   **Correção**: uma regra de Rate Limiting do Cloudflare para `/pix` (por exemplo, 10 por minuto por IP).
4. **CORS aberto se a variável sumir** — `worker.js:184`
   Sem `ALLOWED_ORIGINS`, o valor padrão é `*`. **Correção**: padrão vazio, ou seja, bloquear tudo.

### LOW
5. **Código do pedido previsível, com chance de colisão** — `index.html:572`
   O código usa os últimos 6 caracteres do horário em milissegundos, que se repetem a cada ~25 dias, e dois pedidos no mesmo milissegundo ganham o mesmo código. **Correção**: `crypto.getRandomValues`.
6. **`index.html` com 2.463 linhas** (a regra do ECC é até 800). Opcional: separar o JS do Pix em um arquivo próprio.

## Validação

| Verificação | Resultado |
|---|---|
| Checagem de tipos | Pulada (JS puro, sem TS) |
| Lint | Pulada (sem script) |
| Testes (`node --test`) | **Passou: 11/11** |
| Build | Pulado (o deploy é `wrangler deploy`) |

## Arquivos revisados
- `pix-automatico/worker.js` (adicionado)
- `pix-automatico/worker.test.js` (adicionado)
- `pix-automatico/wrangler.toml`, `package.json`, `.gitignore` (adicionados)
- `index.html` (modificado: fluxo do Pix automático)
