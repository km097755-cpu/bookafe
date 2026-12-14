// Testes do servidor do Pix automático, com o Mercado Pago e o site do cardápio simulados.
// Rodar:  npm test   (dentro da pasta pix-automatico)
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker, { limparCache, lerCardapio } from "./worker.js";

const SITE = "https://km097755-cpu.github.io/bookafe/";
const BASE = "https://bookafe-pix.exemplo.workers.dev";

// KV falso (o "ENTREGAS" do Cloudflare)
const kv = () => {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, _m: m };
};
let ENV;

// cardápio publicado (o mesmo formato do index.html, com comentários e acento)
let siteHtml, siteStatus;
const CARDAPIO_PADRAO = `<script>
var LOJA = { nome: "Bookafé" };
// tags aceitas: "vegetariano"
var CARDAPIO = [
  { categoria: "Cafés", itens: [
    { nome: "Cappuccino", desc: "Expresso, leite: e espuma.", preco: 10.00, tags: ["destaque"] }, // comentário
  ]},
  { categoria: 'Salgados', itens: [
    /* saindo do forno */
    { nome: "Pão de queijo", desc: "Porção com 5 unidades.", preco: 8, tags: ["vegetariano", "sem glúten"] },
    { nome: "Coxinha", preco: 7.5, esgotado: true }
  ]}
];
var outra = 1;
</script>`;

// ---------- Mercado Pago falso ----------
let pagamentos, chamadas;
beforeEach(() => {
  limparCache();
  ENV = {
    MP_ACCESS_TOKEN: "TEST-token",
    LINK_SECRET: "segredo-de-teste",
    PAYER_EMAIL: "cliente@exemplo.com",
    ALLOWED_ORIGINS: "https://km097755-cpu.github.io",
    MAX_CENTS: "50000",
    EXPIRA_MIN: "30",
    CARDAPIO_URL: SITE,
    ANTIGO_HORAS: "3",
    ENTREGAS: kv()
  };
  siteHtml = CARDAPIO_PADRAO;
  siteStatus = 200;
  pagamentos = new Map();
  chamadas = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (url === SITE) { chamadas.push({ url, opts, site: true }); return new Response(siteHtml, { status: siteStatus }); }
    chamadas.push({ url, opts });
    assert.equal(opts.headers.Authorization, "Bearer TEST-token");
    const u = new URL(url);
    if (opts.method === "POST" && u.pathname === "/v1/payments") {
      const b = JSON.parse(opts.body);
      const chave = opts.headers["X-Idempotency-Key"];
      const existente = [...pagamentos.values()].find((p) => p._chave === chave);
      if (existente) return resp(201, existente);
      const id = 1000 + pagamentos.size;
      const p = {
        id, _chave: chave, status: "pending", transaction_amount: b.transaction_amount,
        external_reference: b.external_reference, metadata: b.metadata, payer: b.payer,
        date_created: "2026-12-14T15:00:00.000-03:00", date_of_expiration: b.date_of_expiration,
        point_of_interaction: { transaction_data: { qr_code: "00020126MP" + id + "6304ABCD" } }
      };
      pagamentos.set(String(id), p);
      return resp(201, p);
    }
    const m = u.pathname.match(/^\/v1\/payments\/(\d+)$/);
    if (m) return pagamentos.has(m[1]) ? resp(200, pagamentos.get(m[1])) : resp(404, { message: "not found" });
    return resp(500, { message: "rota inesperada" });
  };
});
const resp = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const mpChamadas = () => chamadas.filter((c) => !c.site);

const pedidoValido = () => ({
  pedido: "BKF1A2B3C",
  quem: "Mesa 3 · Ana",
  total_cents: 2800,
  itens: [{ id: "cafes-cappuccino", q: 2 }, { id: "salgados-pao-de-queijo", q: 1 }]
});
const criar = (body, origin = "https://km097755-cpu.github.io") =>
  worker.fetch(new Request(BASE + "/pix", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) }), ENV);
const get = (path) => worker.fetch(new Request(BASE + path, { headers: { Origin: "https://km097755-cpu.github.io" } }), ENV);
const post = (path) => worker.fetch(new Request(BASE + path, { method: "POST" }), ENV);
const pagar = (id, quando = new Date(Date.now() - 60000).toISOString()) =>
  Object.assign(pagamentos.get(String(id)), { status: "approved", date_approved: quando });

test("cria o Pix com o valor do cardápio e devolve QR, token e link de conferência", async () => {
  const r = await criar(pedidoValido());
  assert.equal(r.status, 201);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://km097755-cpu.github.io");
  const c = await r.json();
  assert.equal(c.qr_code, "00020126MP10006304ABCD");
  assert.equal(c.total_cents, 2800);
  assert.match(c.t, /^[A-Za-z0-9_-]{16}$/);
  assert.equal(c.conferir, `${BASE}/p/${c.id}?t=${c.t}`);

  const enviado = JSON.parse(mpChamadas()[0].opts.body);
  assert.equal(enviado.transaction_amount, 28);
  assert.equal(enviado.payment_method_id, "pix");
  assert.equal(enviado.payer.email, "cliente@exemplo.com");
  assert.equal(enviado.metadata.itens, "2x Cappuccino (R$ 10,00) | 1x Pão de queijo (R$ 8,00)");
  assert.match(enviado.date_of_expiration, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}-03:00$/);
  assert.equal(mpChamadas()[0].opts.headers["X-Idempotency-Key"], "bkf-BKF1A2B3C-2800");
});

test("preço adulterado no celular não muda nada: vale o preço do cardápio publicado", async () => {
  // o cliente manda preço de 1 centavo e total de 2 centavos
  const golpe = { ...pedidoValido(), total_cents: 2, itens: [{ id: "cafes-cappuccino", q: 2, nome: "Cappuccino", cents: 1 }] };
  const r = await criar(golpe);
  assert.equal(r.status, 409);
  assert.match((await r.json()).erro, /preço de algum item mudou/);
  assert.equal(mpChamadas().length, 0, "não pode criar Pix");

  // mesmo mandando o total "certo" para o preço falso, o nome e o preço vêm do cardápio
  const r2 = await criar({ ...golpe, total_cents: 2000 });
  assert.equal(r2.status, 201);
  const enviado = JSON.parse(mpChamadas()[0].opts.body);
  assert.equal(enviado.transaction_amount, 20);
  assert.equal(enviado.metadata.itens, "2x Cappuccino (R$ 10,00)");
});

test("recusa item que não existe, item esgotado e item sem id", async () => {
  for (const [itens, msg] of [
    [[{ id: "cafes-cafe-de-graca", q: 1 }], /não está mais no cardápio/],
    [[{ id: "salgados-coxinha", q: 1 }], /Coxinha esgotou/],
    [[{ nome: "Cappuccino", q: 1, cents: 1000 }], /não está mais no cardápio/]
  ]) {
    const r = await criar({ pedido: "BKF1", total_cents: 1000, itens });
    assert.equal(r.status, 409, JSON.stringify(itens));
    assert.match((await r.json()).erro, msg);
  }
  assert.equal(mpChamadas().length, 0);
});

test("recusa quantidades inválidas e valor acima do limite", async () => {
  for (const itens of [[], [{ id: "cafes-cappuccino", q: 0 }], [{ id: "cafes-cappuccino", q: 1.5 }], [{ id: "cafes-cappuccino", q: 100 }]]) {
    const r = await criar({ pedido: "BKF1", total_cents: 0, itens });
    assert.equal(r.status, 400, JSON.stringify(itens));
  }
  ENV.MAX_CENTS = "5000";
  const caro = await criar({ pedido: "BKF1", total_cents: 6000, itens: [{ id: "cafes-cappuccino", q: 6 }] });
  assert.equal(caro.status, 400);
  assert.match((await caro.json()).erro, /limite/);
});

test("sem conseguir ler o cardápio, não cria Pix (o celular cai no Pix comum)", async () => {
  siteStatus = 503;
  let r = await criar(pedidoValido());
  assert.equal(r.status, 503);
  assert.match((await r.json()).erro, /ler o cardápio/);
  limparCache();
  siteStatus = 200; siteHtml = "<html>sem cardápio</html>";
  r = await criar(pedidoValido());
  assert.equal(r.status, 503);
  delete ENV.CARDAPIO_URL;
  r = await criar(pedidoValido());
  assert.equal(r.status, 500);
  assert.match((await r.json()).erro, /CARDAPIO_URL/);
  assert.equal(mpChamadas().length, 0);
});

test("guarda o cardápio por 1 minuto (não baixa o site a cada pedido)", async () => {
  await criar(pedidoValido());
  await criar({ ...pedidoValido(), pedido: "BKF2" });
  assert.equal(chamadas.filter((c) => c.site).length, 1);
});

test("o leitor entende o cardápio de verdade do index.html, com os mesmos ids do site", () => {
  const src = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const lista = lerCardapio(src);
  assert.ok(lista.length >= 1);
  const itens = lista.flatMap((c) => c.itens.map((it) => ({ cat: c.categoria, ...it })));
  assert.ok(itens.length >= 1);
  for (const it of itens) {
    assert.equal(typeof it.nome, "string");
    assert.ok(Number(it.preco) > 0, it.nome);
  }
});

test("os ids que o servidor calcula são os mesmos que o index.html manda", async () => {
  const src = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  // pega a função slug do próprio index.html e calcula os ids como o site calcula
  const linha = src.match(/var slug = (function[^\n]*);\n/);
  assert.ok(linha, "slug não encontrado no index.html");
  const slugDoSite = new Function("return " + linha[1])();
  const lista = lerCardapio(src);
  siteHtml = src;
  ENV.MAX_CENTS = "99999999";
  for (const cat of lista) {
    for (const it of cat.itens) {
      if (it.esgotado) continue;
      const cents = Math.round(it.preco * 100);
      const r = await criar({ pedido: "BKF" + cents, total_cents: cents, itens: [{ id: slugDoSite(cat.categoria + "-" + it.nome), q: 1 }] });
      assert.equal(r.status, 201, cat.categoria + " / " + it.nome + ": " + JSON.stringify(await r.clone().json()));
    }
  }
});

test("o leitor recusa código no lugar de dados", () => {
  assert.throws(() => lerCardapio("var CARDAPIO = [ fetch('x') ];"));
  assert.throws(() => lerCardapio("var CARDAPIO = [ { preco: 1 + 1 } ];"));
  assert.throws(() => lerCardapio("var OUTRA = [];"));
});

// limitador falso no formato do Rate Limiting do Cloudflare: { success } por chave
const limitador = (max) => {
  const usos = new Map();
  return { limit: async ({ key }) => { usos.set(key, (usos.get(key) || 0) + 1); return { success: usos.get(key) <= max }; }, usos };
};
const criarDoIp = (ip, body) =>
  worker.fetch(new Request(BASE + "/pix", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://km097755-cpu.github.io", "CF-Connecting-IP": ip }, body: JSON.stringify(body) }), ENV);

test("limite por IP: passou do limite, responde 429 e não cria cobrança no Mercado Pago", async () => {
  ENV.LIMITE_PIX = limitador(3);
  for (let i = 0; i < 3; i++) assert.equal((await criarDoIp("200.1.1.1", { ...pedidoValido(), pedido: "BKF" + i })).status, 201);
  const antes = mpChamadas().length;
  const r = await criarDoIp("200.1.1.1", { ...pedidoValido(), pedido: "BKF9" });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("Retry-After"), "60");
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://km097755-cpu.github.io", "o cardápio precisa ler a mensagem");
  assert.match((await r.json()).erro, /Espere um minuto/);
  assert.equal(mpChamadas().length, antes, "não pode chamar o Mercado Pago");
  assert.equal(ENV.LIMITE_PIX.usos.get("pix:200.1.1.1"), 4);
  // outro IP segue normal
  assert.equal((await criarDoIp("200.2.2.2", { ...pedidoValido(), pedido: "BKFX" })).status, 201);
});

test("limite por IP só vale para criar Pix: consultar status e conferência não contam", async () => {
  ENV.LIMITE_PIX = limitador(1);
  const c = await (await criarDoIp("200.1.1.1", pedidoValido())).json();
  for (let i = 0; i < 5; i++) assert.equal((await get(`/pix/${c.id}?t=${c.t}`)).status, 200);
  assert.equal((await get(`/p/${c.id}?t=${c.t}`)).status, 200);
  assert.equal(ENV.LIMITE_PIX.usos.size, 1);
});

test("se o limitador do Cloudflare falhar, as vendas não param", async () => {
  ENV.LIMITE_PIX = { limit: async () => { throw new Error("fora do ar"); } };
  assert.equal((await criarDoIp("200.1.1.1", pedidoValido())).status, 201);
});

test("repetir o mesmo pedido não gera um segundo Pix", async () => {
  const a = await (await criar(pedidoValido())).json();
  const b = await (await criar(pedidoValido())).json();
  assert.equal(a.id, b.id);
  assert.equal(pagamentos.size, 1);
});

test("status: pendente, depois pago", async () => {
  const c = await (await criar(pedidoValido())).json();
  let s = await (await get(`/pix/${c.id}?t=${c.t}`)).json();
  assert.deepEqual([s.status, s.pago], ["pending", false]);
  pagar(c.id, "2026-12-14T15:03:00.000-03:00");
  s = await (await get(`/pix/${c.id}?t=${c.t}`)).json();
  assert.deepEqual([s.status, s.pago, s.valor_cents], ["approved", true, 2800]);
});

test("status e conferência recusam token errado ou de outro pagamento", async () => {
  const a = await (await criar(pedidoValido())).json();
  const b = await (await criar({ ...pedidoValido(), pedido: "BKF9Z9Z9Z" })).json();
  assert.equal((await get(`/pix/${a.id}?t=${b.t}`)).status, 403);
  assert.equal((await get(`/pix/${a.id}`)).status, 403);
  const p = await get(`/p/${a.id}?t=${b.t}`);
  assert.equal(p.status, 404);
  assert.match(await p.text(), /Link inválido/);
  assert.equal((await post(`/p/${a.id}/entregue?t=${b.t}`)).status, 404);
});

test("página de conferência mostra AGUARDANDO e depois PAGO, com itens, cliente e botão de entregue", async () => {
  const c = await (await criar(pedidoValido())).json();
  let h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /AGUARDANDO/);
  assert.match(h, /http-equiv="refresh"/);
  assert.match(h, /Mesa 3 · Ana/);
  assert.match(h, /2x Cappuccino \(R\$ 10,00\)/);
  assert.doesNotMatch(h, /Marcar como entregue/);
  pagar(c.id, "2026-12-14T15:03:00.000-03:00");
  h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /PAGO ✅/);
  assert.match(h, /R\$ 28,00 recebido em 14\/12, 15:03/);
  assert.match(h, new RegExp(`action="/p/${c.id}/entregue\\?t=${c.t}"`));
  assert.doesNotMatch(h, /http-equiv="refresh"/);
  pagamentos.get(c.id).status = "cancelled";
  h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /NÃO PAGO/);
});

test("depois de entregue, o mesmo Pix pago mostra JÁ ENTREGUE (e não PAGO)", async () => {
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  const r = await post(`/p/${c.id}/entregue?t=${c.t}`);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("Location"), `/p/${c.id}?t=${c.t}`);
  const h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /JÁ ENTREGUE ⛔/);
  assert.match(h, /Não prepare de novo/);
  assert.doesNotMatch(h, /PAGO ✅/);
  assert.doesNotMatch(h, /Marcar como entregue/);

  // tocar de novo não muda a hora da primeira entrega
  const antes = ENV.ENTREGAS._m.get("pix:" + c.id);
  await post(`/p/${c.id}/entregue?t=${c.t}`);
  assert.equal(ENV.ENTREGAS._m.get("pix:" + c.id), antes);
  assert.equal(JSON.parse(antes).pedido, "BKF1A2B3C");
});

test("golpe da repetição: refazer o mesmo pedido pago devolve o mesmo Pix, já marcado como entregue", async () => {
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  await post(`/p/${c.id}/entregue?t=${c.t}`);
  // no dia seguinte, o cliente manda o mesmo código de pedido e o mesmo total
  const de_novo = await (await criar(pedidoValido())).json();
  assert.equal(de_novo.id, c.id);
  const h = await (await get(new URL(de_novo.conferir).pathname + "?t=" + de_novo.t)).text();
  assert.match(h, /JÁ ENTREGUE/);
});

test("não deixa marcar como entregue um Pix que não foi pago", async () => {
  const c = await (await criar(pedidoValido())).json();
  const r = await post(`/p/${c.id}/entregue?t=${c.t}`);
  assert.equal(r.status, 409);
  assert.match(await r.text(), /Ainda não pago/);
  assert.equal(ENV.ENTREGAS._m.size, 0);
});

test("Pix pago há muitas horas ganha aviso amarelo", async () => {
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  let h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.doesNotMatch(h, /pago há mais de/);
  pagar(c.id, new Date(Date.now() - 5 * 3600000).toISOString());
  h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /pago há mais de 3 h/);
});

test("sem o KV ENTREGAS, a página avisa e não mostra o botão", async () => {
  delete ENV.ENTREGAS;
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  const h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /PAGO ✅/);
  assert.match(h, /marcação de entregue não está ligada/);
  assert.doesNotMatch(h, /Marcar como entregue/);
  const r = await post(`/p/${c.id}/entregue?t=${c.t}`);
  assert.equal(r.status, 500);
});

test("escapa HTML vindo do cliente na página de conferência", async () => {
  const c = await (await criar({ ...pedidoValido(), quem: "<script>alert(1)</script>" })).json();
  const h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.doesNotMatch(h, /<script>alert/);
  assert.match(h, /&lt;script&gt;/);
});

test("CORS: responde ao preflight e não libera site estranho", async () => {
  const pre = await worker.fetch(new Request(BASE + "/pix", { method: "OPTIONS", headers: { Origin: "https://km097755-cpu.github.io" } }), ENV);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), "https://km097755-cpu.github.io");
  const r = await criar(pedidoValido(), "https://site-estranho.com");
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
});

test("sem segredos configurados, avisa o que falta", async () => {
  const r = await worker.fetch(new Request(BASE + "/pix", { method: "POST", body: "{}" }), {});
  assert.equal(r.status, 500);
  assert.match((await r.json()).erro, /MP_ACCESS_TOKEN, LINK_SECRET, PAYER_EMAIL/);
});

test("erro do Mercado Pago vira mensagem clara", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, opts) => (url === SITE ? original(url, opts) : resp(400, { message: "payer.email must be a valid email" }));
  const r = await criar(pedidoValido());
  assert.equal(r.status, 502);
  assert.match((await r.json()).erro, /Mercado Pago recusou: payer.email/);
});
