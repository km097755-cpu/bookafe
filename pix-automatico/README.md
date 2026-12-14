# Pix automático do Bookafé

Com isto ligado, o cardápio **sabe sozinho quando o Pix caiu**:

1. O cliente fecha o pedido e o QR Code vem do **Mercado Pago**, já com o valor.
2. Ele paga no app do banco. Na tela do cardápio aparece **"✅ Pagamento confirmado!"** sem ele fazer nada.
3. O pedido chega no WhatsApp com **"✅ CONFIRMADO pelo Mercado Pago"** e um link **"Conferir antes de preparar"**.
4. A equipe toca no link e vê **PAGO ✅** (em verde), o valor, a hora e os itens, lidos na hora direto do Mercado Pago.
5. Na hora de preparar, a equipe escreve o nome em **"Seu nome"** e toca em **"🍳 Vou preparar este pedido"**. O celular lembra o nome, então nas próximas vezes ele já vem preenchido. A partir daí, quem abrir o mesmo link de novo vê **JÁ USADO ⚠️** (em amarelo) com **quem** marcou e a hora. Assim, um cliente não consegue reaproveitar o link de um pedido antigo já pago.

> **Por que o link?** O cliente pode editar o texto do WhatsApp antes de enviar. A página do link, não: ela é assinada pelo servidor e mostra o que o Mercado Pago diz. **Regra da casa: só prepara quem viu PAGO ✅ no link e tocou em "Vou preparar". Se aparecer JÁ USADO ⚠️, não prepara.**

> **Por que um botão, e não marcar ao abrir?** O WhatsApp abre o link sozinho para montar a prévia da mensagem. Se abrir já marcasse, a prévia gastaria o link antes de a equipe ver. O botão, a prévia nunca aperta.

> **Pagamento antigo:** se o Pix foi pago há mais de 6 horas, a página mostra um alerta amarelo para conferir se é mesmo deste pedido. Esse alerta funciona mesmo sem o botão.

Se o servidor cair, o cardápio volta sozinho para o Pix comum (o de hoje, conferido no app do banco). As vendas não param.

---

## Custo

| Item | Custo |
|---|---|
| Cloudflare Workers (o servidor) | **Grátis** (até 100 mil acessos por dia) |
| Cloudflare Cron (vigia a cada 5 min) | **Grátis** |
| CallMeBot (aviso no WhatsApp do dono) | **Grátis** (uso pessoal; serviço de terceiros, sem garantia de entrega) |
| Cloudflare KV (aviso JÁ USADO e página `/equipe`) | **Grátis** até 1.000 gravações por dia (cada pedido preparado usa 2, ou seja, ~500 pedidos/dia) e 1.000 aberturas da `/equipe` por dia |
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
npx wrangler secret put EQUIPE_CHAVE      # senha da página /equipe: frase longa, diferente do LINK_SECRET
npm run deploy
```

No fim, o terminal mostra o endereço do servidor, algo como:
`https://bookafe-pix.SEU-NOME.workers.dev`

Abra esse endereço no navegador: deve aparecer `{"ok":true,...}`.

> **PAYER_EMAIL:** o Mercado Pago exige um e-mail de "pagador" para criar o Pix. O cardápio não pede e-mail ao cliente, então o servidor usa sempre este. Use um e-mail seu que **não** seja o da conta que recebe (por exemplo, um Gmail pessoal), senão o Mercado Pago recusa.

### 2b. Página da equipe (`/equipe`)

Mostra, de cima para baixo:

- 🟥 **Pagos e não preparados:** Pix do cardápio que o Mercado Pago confirmou no dia, mas em que ninguém tocou em "Vou preparar" há mais de 15 minutos. Toque no pedido, confira e prepare (ou descubra por que ficou para trás).
- 🟨 **Acabou de pagar:** pagos há menos de 15 minutos; o cliente provavelmente ainda está mandando o WhatsApp.
- **Recebido no Mercado Pago:** quantos Pix do cardápio entraram no dia e o total.
- 🟩 **Preparados:** total em R$, quantos cada pessoa preparou e a lista (hora, nº do pedido, cliente, valor, quem preparou).

Tocar num pedido abre a conferência dele. Dá para ver dias anteriores. Vendas que não são do cardápio (maquininha, link de pagamento) ficam de fora.

1. Depois do `npm run deploy`, abra no celular: `https://bookafe-pix.SEU-NOME.workers.dev/equipe?k=SUA_EQUIPE_CHAVE`
2. Salve como atalho na tela inicial (no Chrome: ⋮ → *Adicionar à tela inicial*).
3. Só entra quem tem a chave. Se alguém sair da equipe, troque a chave: `npx wrangler secret put EQUIPE_CHAVE` (o atalho antigo para de funcionar na hora).

> Só aparecem pedidos marcados no botão **"Vou preparar"**. A página se atualiza sozinha a cada 5 minutos (puxe para baixo para ver na hora): o limite grátis do KV é de 1.000 aberturas por dia.

### 2c. Aviso no seu WhatsApp quando um Pix pago ficar sem preparo

A cada 5 minutos o servidor olha os Pix pagos nas últimas 6 horas. Se algum passou de **15 minutos** sem ninguém tocar em "Vou preparar", chega no **seu** WhatsApp:

```
⚠️ Bookafé: 1 Pix pago e não preparado
• BKF2ESQUEC · R$ 30,00 · pago às 11:00
Abra a página da equipe para conferir.
```

Cada pedido é avisado **uma vez só**. Se o envio falhar, o servidor tenta de novo 5 minutos depois.

O envio usa o **CallMeBot**, um serviço grátis que manda mensagem só para o seu próprio número. Para ligar (uns 5 minutos):

1. Abra **callmebot.com** → *WhatsApp* e veja o número atual do robô (ele muda de tempos em tempos).
2. Salve esse número nos contatos do celular e mande para ele, pelo WhatsApp: `I allow callmebot to send me messages`
3. Em alguns minutos chega a sua **apikey** (um número).
4. No terminal, dentro da pasta `pix-automatico`:
   ```bash
   npx wrangler secret put AVISO_WHATSAPP_FONE     # seu número com +55 e DDD, ex.: +5511999998888
   npx wrangler secret put AVISO_WHATSAPP_APIKEY   # a apikey que o CallMeBot mandou
   npm run deploy
   ```
5. Abra a `/equipe` e toque em **"Enviar aviso de teste"**. Tem que chegar uma mensagem em até 1 minuto.

> **Privacidade:** a mensagem passa pelo CallMeBot, então ela leva só o nº do pedido, o valor e a hora. Sem nome de cliente, sem links e sem a chave da equipe. Para trocar pelo WhatsApp oficial da Meta (Cloud API), mude só a função `enviaWhats()` no `worker.js`.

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

## Ajustes (arquivo `wrangler.toml`)

| Campo | Para que serve | Padrão |
|---|---|---|
| `ALLOWED_ORIGINS` | Sites que podem pedir Pix a este servidor | `https://km097755-cpu.github.io` |
| `MAX_CENTS` | Valor máximo de um pedido no Pix automático, em centavos | `50000` (R$ 500,00) |
| `EXPIRA_MIN` | Minutos até o QR expirar | `30` |
| `[[kv_namespaces]]` `CONFERIDOS` | Memória do aviso **JÁ USADO**. O `npm run deploy` cria sozinho no Cloudflare (grátis) | ligado |

Depois de mudar, rode `npm run deploy` de novo.

## Se algo der errado

| Sintoma | Causa provável |
|---|---|
| Aparece "O Pix automático está fora do ar agora" | Servidor desligado, endereço errado em `pixAutomatico` ou site fora de `ALLOWED_ORIGINS` |
| Link de conferência mostra "Servidor do Pix sem configuração" | Falta cadastrar algum `secret` do passo 2 |
| "O Mercado Pago recusou: ..." | Access Token errado ou vencido, conta sem chave Pix, ou `PAYER_EMAIL` igual ao e-mail da conta |
| `/equipe` mostra "Não deu para buscar os Pix pagos no Mercado Pago agora" | A lista de preparados continua certa; confira os pagos no app do Mercado Pago. Se repetir sempre, veja `npx wrangler tail` (Access Token sem permissão de leitura de pagamentos?) |
| Aviso de teste diz "Não deu para enviar" | Número sem `+55`, apikey errada, ou o CallMeBot está instável: refaça o passo 2c |
| Não chega aviso de pedido vermelho | Veja `npx wrangler tail` na hora cheia (o vigia roda a cada 5 min). A `/equipe` diz se o aviso está "ligado" |
| `/equipe` mostra "Chave inválida" | O `k=` do atalho está diferente do `EQUIPE_CHAVE` cadastrado (letras maiúsculas contam) |
| `/equipe` mostra "Não deu para carregar agora" o dia todo | Limite grátis diário do KV esgotado: feche telas da `/equipe` abertas à toa; volta sozinho no dia seguinte (UTC) |
| Página mostra "Aviso de link reaproveitado desligado" | O KV `CONFERIDOS` não está ligado: confira o bloco `[[kv_namespaces]]` no `wrangler.toml` e rode `npm run deploy` |
| Para ver os erros ao vivo | `npx wrangler tail` dentro desta pasta |

## Para quem mexe no código

- `worker.js`: o servidor inteiro, sem dependências.
  - `POST /pix` cria a cobrança e confere se o total bate com os itens.
  - `GET /pix/:id?t=` diz se o Pix foi pago.
  - `GET /p/:id?t=` é a página de conferência.
  - `POST /p/:id/preparar?t=` é o botão "Vou preparar": exige o campo `nome`, marca o Pix como usado no KV `CONFERIDOS` (só se estiver pago) e guarda o nome no cookie `bkf_equipe` do celular da equipe. Também grava a chave `dia:AAAA-MM-DD:id` com os dados no metadata, para a `/equipe`.
  - `POST /equipe/aviso-teste?k=` manda uma mensagem de teste pelo CallMeBot.
  - `scheduled()` (Cron `*/5 * * * *`) busca os Pix pagos das últimas 6 h, pula os preparados, os com menos de 15 min e os já avisados (`aviso:id` no KV, 2 dias), e manda um WhatsApp só com os novos.
  - `GET /equipe?k=&dia=AAAA-MM-DD` é a página da equipe (chave `EQUIPE_CHAVE`; sem `dia`, mostra hoje no horário de Brasília). Busca os Pix aprovados do dia em `GET /v1/payments/search` do Mercado Pago (filtra `payment_method_id = pix` com `metadata.pedido`) e cruza com as marcas `prep:` do KV.
  - O `t` é uma assinatura HMAC do id: sem ela, ninguém consulta pedidos dos outros.
- `npm test`: testes com o Mercado Pago simulado.
- O cardápio pergunta o status a cada 3 s e na hora em que o cliente volta do app do banco. Se o celular recarregar a página no meio do pagamento, o mesmo Pix é retomado (fica salvo no aparelho) e não nasce uma segunda cobrança.
