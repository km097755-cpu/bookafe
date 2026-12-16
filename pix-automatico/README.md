# Pix automático do Bookafé

Com isto ligado, o cardápio **sabe sozinho quando o Pix caiu**:

1. O cliente fecha o pedido e o QR Code vem do **Mercado Pago**, já com o valor.
2. Ele paga no app do banco. Na tela do cardápio aparece **"✅ Pagamento confirmado!"** sem ele fazer nada.
3. O pedido chega no WhatsApp com **"✅ CONFIRMADO pelo Mercado Pago"** e um link **"Conferir antes de preparar"**.
4. A equipe toca no link e vê **PAGO ✅** (em verde), o valor, a hora e os itens, lidos na hora direto do Mercado Pago.

> **Por que o link?** O cliente pode editar o texto do WhatsApp antes de enviar. A página do link, não: ela é assinada pelo servidor e mostra o que o Mercado Pago diz. **Regra da casa: só prepara quem viu PAGO ✅ no link.**

Se o servidor cair, o cardápio volta sozinho para o Pix comum (o de hoje, conferido no app do banco). As vendas não param.

---

## Custo

| Item | Custo |
|---|---|
| Cloudflare Workers (o servidor) | **Grátis** (até 100 mil acessos por dia) |
| Mercado Pago | Taxa do Pix por venda, conforme o seu plano no Mercado Pago (confira no app em *Seu negócio → Custos*) |

---

## Passo a passo (uns 30 minutos, uma vez só)

### 1. Mercado Pago

1. Tenha uma conta **Mercado Pago** (de preferência como empresa) com uma **chave Pix cadastrada** nela.
2. Entre em **mercadopago.com.br/developers** → **Suas integrações** → **Criar aplicação**.
   - Tipo: *Pagamentos online*. Produto: *Checkout Transparente* (ou "API de Pagamentos").
3. Dentro da aplicação, abra **Credenciais de produção** e copie o **Access Token** (começa com `APP_USR-`).
   - Para testar sem dinheiro de verdade, use primeiro as **Credenciais de teste** (`TEST-...`).
   - ⚠️ O Access Token é uma senha. Não cole no cardápio, no WhatsApp nem no GitHub.

### 2. Cloudflare (o servidor)

No computador, com o [Node.js](https://nodejs.org) instalado, abra o terminal **dentro desta pasta `pix-automatico`** e rode:

```bash
npm install
npx wrangler login                    # abre o navegador para entrar/criar conta grátis no Cloudflare
npx wrangler secret put MP_ACCESS_TOKEN   # cole o Access Token do Mercado Pago
npx wrangler secret put LINK_SECRET       # digite uma frase longa e aleatória (só o servidor usa)
npx wrangler secret put PAYER_EMAIL       # um e-mail que NÃO seja o da sua conta Mercado Pago
npm run deploy
```

No fim, o terminal mostra o endereço do servidor, algo como:
`https://bookafe-pix.SEU-NOME.workers.dev`

Abra esse endereço no navegador: deve aparecer `{"ok":true,...}`.

> **PAYER_EMAIL:** o Mercado Pago exige um e-mail de "pagador" para criar o Pix. O cardápio não pede e-mail ao cliente, então o servidor usa sempre este. Use um e-mail seu que **não** seja o da conta que recebe (por exemplo, um Gmail pessoal), senão o Mercado Pago recusa.

### 3. Ligar no cardápio

No `index.html`, na **ÁREA DE EDIÇÃO**, preencha:

```js
pixAutomatico: "https://bookafe-pix.SEU-NOME.workers.dev",
```

Publique. Pronto.

### 4. Testar antes de abrir para os clientes

1. Com as **credenciais de teste** do Mercado Pago, abra o cardápio com `?teste=1&mesa=1` e faça um pedido.
2. Confira se o QR aparece e se a mensagem no WhatsApp traz o link "Conferir antes de preparar".
3. Troque para as **credenciais de produção** (`npx wrangler secret put MP_ACCESS_TOKEN` de novo) e faça um pedido real de R$ 1,00 pagando com o seu celular. A tela tem que virar **"✅ Pagamento confirmado!"** sozinha.

---

## Mudou preço ou item no cardápio? Rode `npm run sync`

O servidor **não confia no preço que vem do navegador**: ele cobra o preço do arquivo `catalogo.js`, que é gerado a partir da ÁREA DE EDIÇÃO do `index.html`. Sempre que mudar preço, item ou `esgotado: true`:

```bash
npm run sync      # atualiza catalogo.js a partir do index.html
npm run deploy    # o deploy recusa subir se catalogo.js estiver desatualizado
```

Se esquecer, `npm test` e `npm run deploy` avisam. Enquanto o servidor tiver o preço antigo, o cliente vê "O total não confere com o cardápio" e o pedido cai no Pix comum.

---

## Ajustes (arquivo `wrangler.toml`)

| Campo | Para que serve | Padrão |
|---|---|---|
| `ALLOWED_ORIGINS` | Sites que podem pedir Pix a este servidor | `https://km097755-cpu.github.io` |
| `MAX_CENTS` | Valor máximo de um pedido no Pix automático, em centavos | `50000` (R$ 500,00) |
| `EXPIRA_MIN` | Minutos até o QR expirar | `30` |

Depois de mudar, rode `npm run deploy` de novo.

## Se algo der errado

| Sintoma | Causa provável |
|---|---|
| Aparece "O Pix automático está fora do ar agora" | Servidor desligado, endereço errado em `pixAutomatico` ou site fora de `ALLOWED_ORIGINS` |
| Link de conferência mostra "Servidor do Pix sem configuração" | Falta cadastrar algum `secret` do passo 2 |
| "O Mercado Pago recusou: ..." | Access Token errado ou vencido, conta sem chave Pix, ou `PAYER_EMAIL` igual ao e-mail da conta |
| Para ver os erros ao vivo | `npx wrangler tail` dentro desta pasta |

## Para quem mexe no código

- `worker.js`: o servidor inteiro, sem dependências.
  - `POST /pix` recebe só `{id, q}` de cada item, calcula o total com os preços do `catalogo.js` e recusa se o total do cliente não bater.
  - `GET /pix/:id?t=` diz se o Pix foi pago.
  - `GET /p/:id?t=` é a página de conferência.
  - O `t` é uma assinatura HMAC do id: sem ela, ninguém consulta pedidos dos outros.
- `npm test`: testes com o Mercado Pago simulado.
- O cardápio pergunta o status a cada 3 s e na hora em que o cliente volta do app do banco. Se o celular recarregar a página no meio do pagamento, o mesmo Pix é retomado (fica salvo no aparelho) e não nasce uma segunda cobrança.
