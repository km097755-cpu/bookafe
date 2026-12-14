# Pix automático do Bookafé

Com isto ligado, o cardápio **sabe sozinho quando o Pix caiu**:

1. O cliente fecha o pedido e o QR Code vem do **Mercado Pago**, já com o valor.
2. Ele paga no app do banco. Na tela do cardápio aparece **"✅ Pagamento confirmado!"** sem ele fazer nada.
3. O pedido chega no WhatsApp com **"✅ CONFIRMADO pelo Mercado Pago"** e um link **"Conferir antes de preparar"**.
4. A equipe toca no link e vê **PAGO ✅** (em verde), o valor, a hora e os itens, lidos na hora direto do Mercado Pago.
5. Ao entregar, a equipe toca em **"Marcar como entregue"**. A partir daí, o mesmo link mostra **JÁ ENTREGUE ⛔**.

> **Por que o link?** O cliente pode editar o texto do WhatsApp antes de enviar. A página do link, não: ela é assinada pelo servidor e mostra o que o Mercado Pago diz. **Regra da casa: só prepara quem viu PAGO ✅ no link, e toca em "Marcar como entregue" ao entregar.**

> **Proteções contra golpe:**
> - **Preço:** o servidor lê os preços do cardápio publicado (`CARDAPIO_URL`). Mesmo que alguém altere o preço no celular, o Pix sai pelo valor do cardápio, ou nem é criado.
> - **Cobranças em loop:** cada IP cria no máximo 20 Pix por minuto. Quem passar disso recebe "Espere um minuto" e nenhuma cobrança nasce no Mercado Pago.
> - **Pix reaproveitado:** depois de "Marcar como entregue", reenviar o link de um pedido antigo (ou refazer o mesmo pedido) mostra **JÁ ENTREGUE ⛔**. E todo Pix pago há mais de 3 h ganha um aviso amarelo.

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
npx wrangler kv namespace create ENTREGAS # cria o caderno de "pedidos entregues" (grátis)
```

O último comando mostra um `id` (uma sequência longa de letras e números). Abra o `wrangler.toml`, apague o `#` do começo das 3 linhas do `[[kv_namespaces]]` e troque `COLE_O_ID_AQUI` por esse id. Depois:

```bash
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

## Ajustes (arquivo `wrangler.toml`)

| Campo | Para que serve | Padrão |
|---|---|---|
| `ALLOWED_ORIGINS` | Sites que podem pedir Pix a este servidor | `https://km097755-cpu.github.io` |
| `MAX_CENTS` | Valor máximo de um pedido no Pix automático, em centavos | `50000` (R$ 500,00) |
| `EXPIRA_MIN` | Minutos até o QR expirar | `30` |
| `CARDAPIO_URL` | Endereço do cardápio publicado: de onde o servidor lê os preços | `https://km097755-cpu.github.io/bookafe/` |
| `ANTIGO_HORAS` | Pix pago há mais horas que isto ganha aviso amarelo na conferência | `3` |
| `[[ratelimits]]` → `limit` | Quantos Pix novos o mesmo IP pode criar por minuto (`period` só aceita 10 ou 60) | `20` por `60` s |

> **Mudou um preço?** Basta publicar o `index.html`, sem mexer no servidor. Ele lê o cardápio novo sozinho em poucos minutos (o GitHub Pages pode levar até ~10 min para atualizar). Nesse intervalo, um cliente pode ver "O preço de algum item mudou": ele usa o Pix comum ou paga ao atendente.

Depois de mudar, rode `npm run deploy` de novo.

## Se algo der errado

| Sintoma | Causa provável |
|---|---|
| Aparece "O Pix automático está fora do ar agora" | Servidor desligado, endereço errado em `pixAutomatico` ou site fora de `ALLOWED_ORIGINS` |
| Link de conferência mostra "Servidor do Pix sem configuração" | Falta cadastrar algum `secret` do passo 2 |
| "O Mercado Pago recusou: ..." | Access Token errado ou vencido, conta sem chave Pix, ou `PAYER_EMAIL` igual ao e-mail da conta |
| "O preço de algum item mudou" ou "item não está mais no cardápio" | O cardápio acabou de mudar e o celular do cliente estava com a versão antiga: ele atualiza a página. Se acontecer sempre, confira se `CARDAPIO_URL` aponta para o site certo |
| "Não deu para ler o cardápio" | `CARDAPIO_URL` errado ou site fora do ar |
| Página de conferência diz "marcação de entregue não está ligada" | Falta o `[[kv_namespaces]]` no `wrangler.toml` (passo 2) |
| "Muitos pedidos de Pix seguidos deste aparelho ou rede" | Mais de 20 Pix criados em 1 minuto pelo mesmo IP. Normalmente é abuso. Se for movimento de verdade no Wi-Fi da casa, aumente o `limit` no `wrangler.toml` |
| Para ver os erros ao vivo | `npx wrangler tail` dentro desta pasta |

## Para quem mexe no código

- `worker.js`: o servidor inteiro, sem dependências.
  - `POST /pix` cria a cobrança. O cardápio manda só `{id, q}` de cada item; nome e preço vêm do `var CARDAPIO` do site publicado (lido sem executar código e guardado por 1 min). Se o total do celular não bater, responde 409 e não cria o Pix.
  - Antes de tudo, `POST /pix` passa pelo Rate Limiting do Cloudflare (binding `LIMITE_PIX`, chave = IP do `CF-Connecting-IP`): 429 com `Retry-After: 60`. Consultar status e conferência não contam. Se o limitador falhar, o pedido passa (as vendas não param).
  - `GET /pix/:id?t=` diz se o Pix foi pago.
  - `GET /p/:id?t=` é a página de conferência.
  - `POST /p/:id/entregue?t=` grava no KV `ENTREGAS` (só se o Pix estiver pago; a primeira marcação vale). Com a marcação, a página mostra JÁ ENTREGUE em vez de PAGO.
  - O `t` é uma assinatura HMAC do id: sem ela, ninguém consulta pedidos dos outros.
- `npm test`: testes com o Mercado Pago simulado.
- O cardápio pergunta o status a cada 3 s e na hora em que o cliente volta do app do banco. Se o celular recarregar a página no meio do pagamento, o mesmo Pix é retomado (fica salvo no aparelho) e não nasce uma segunda cobrança.
