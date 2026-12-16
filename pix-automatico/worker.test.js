// Testes do servidor do Pix automático, com o Mercado Pago simulado.
// Rodar:  npm test   (dentro da pasta pix-automatico)
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const ENV = {
  MP_ACCESS_TOKEN: "TEST-token",
  LINK_SECRET: "segredo-de-teste",
  PAYER_EMAIL: "cliente@exemplo.com",
  ALLOWED_ORIGINS: "https://km097755-cpu.github.io",
  MAX_CENTS: "50000",
  EXPIRA_MIN: "30"
};
const BASE = "https://bookafe-pix.exemplo.workers.dev";

// ---------- Mercado Pago falso ----------
let pagamentos, chamadas;
beforeEach(() => {
  pagamentos = new Map();
  chamadas = [];
  globalThis.fetch = async (url, opts = {}) => {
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

const pedidoValido = () => ({
  pedido: "BKF1A2B3C",
  quem: "Mesa 3 · Ana",
  total_cents: 2800,
  itens: [{ id: "cafes-cappuccino", q: 2 }, { id: "salgados-pao-de-queijo", q: 1 }]
});
const criar = (body, origin = "https://km097755-cpu.github.io") =>
  worker.fetch(new Request(BASE + "/pix", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) }), ENV);
const get = (path) => worker.fetch(new Request(BASE + path, { headers: { Origin: "https://km097755-cpu.github.io" } }), ENV);

test("cria o Pix com o valor certo e devolve QR, token e link de conferência", async () => {
  const r = await criar(pedidoValido());
  assert.equal(r.status, 201);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://km097755-cpu.github.io");
  const c = await r.json();
  assert.equal(c.qr_code, "00020126MP10006304ABCD");
  assert.equal(c.total_cents, 2800);
  assert.match(c.t, /^[A-Za-z0-9_-]{16}$/);
  assert.equal(c.conferir, `${BASE}/p/${c.id}?t=${c.t}`);

  const enviado = JSON.parse(chamadas[0].opts.body);
  assert.equal(enviado.transaction_amount, 28);
  assert.equal(enviado.payment_method_id, "pix");
  assert.equal(enviado.payer.email, "cliente@exemplo.com");
  assert.equal(enviado.metadata.itens, "2x Cappuccino (R$ 10,00) | 1x Pão de queijo (R$ 8,00)");
  assert.match(enviado.date_of_expiration, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}-03:00$/);
  assert.equal(chamadas[0].opts.headers["X-Idempotency-Key"], "bkf-BKF1A2B3C-2800");
});

test("repetir o mesmo pedido não gera um segundo Pix", async () => {
  const a = await (await criar(pedidoValido())).json();
  const b = await (await criar(pedidoValido())).json();
  assert.equal(a.id, b.id);
  assert.equal(pagamentos.size, 1);
});

test("recusa total que não bate com os itens", async () => {
  const r = await criar({ ...pedidoValido(), total_cents: 100 });
  assert.equal(r.status, 400);
  assert.match((await r.json()).erro, /total não confere/);
  assert.equal(chamadas.length, 0);
});

test("recusa itens inválidos e valor acima do limite", async () => {
  const ruins = [[], [{ id: "cafes-expresso", q: 0 }], [{ id: "cafes-expresso", q: -1 }], [{ id: "cafes-expresso", q: 1.5 }], [{ id: "cafes-expresso", q: 100 }]];
  for (const itens of ruins) {
    const r = await criar({ pedido: "BKF1", total_cents: 0, itens });
    assert.equal(r.status, 400, JSON.stringify(itens));
  }
  const caro = await criar({ pedido: "BKF1", total_cents: 54000, itens: [{ id: "doces-e-bolos-bolo-do-dia", q: 60 }] });
  assert.equal(caro.status, 400);
  assert.match((await caro.json()).erro, /limite/);
});

// ---------- PORTA 5: o preço nunca vem do navegador ----------
test("ataque: preço adulterado no navegador é ignorado; total errado é recusado", async () => {
  // o atacante manda o preço (cents) e o nome que quiser: o servidor ignora e usa o catálogo
  const r = await criar({ pedido: "ATAQUE1", quem: "x", total_cents: 10, itens: [{ id: "cafes-cappuccino", q: 10, cents: 1, nome: "Brinde" }] });
  assert.equal(r.status, 400);
  assert.match((await r.json()).erro, /total não confere/);
  assert.equal(chamadas.length, 0);
  // mesmo mandando o total "certo" para o preço falso, nunca cobra menos que o catálogo
  const r2 = await criar({ pedido: "ATAQUE2", quem: "x", total_cents: 10, itens: [{ id: "cafes-cappuccino", q: 1, cents: 10 }] });
  assert.equal(r2.status, 400);
  assert.equal(chamadas.length, 0);
});

test("cobra o preço do catálogo, não o que o navegador diz (nome e cents extras são ignorados)", async () => {
  const r = await criar({ pedido: "OK1", quem: "x", total_cents: 1000, itens: [{ id: "cafes-cappuccino", q: 1, cents: 1, nome: "<b>x</b>" }] });
  assert.equal(r.status, 201);
  const enviado = JSON.parse(chamadas[0].opts.body);
  assert.equal(enviado.transaction_amount, 10);
  assert.equal(enviado.metadata.itens, "1x Cappuccino (R$ 10,00)");
});

test("recusa produto inexistente, id malicioso e item esgotado", async () => {
  for (const id of ["nao-existe", "__proto__", "constructor", "toString", 123, null, undefined]) {
    const r = await criar({ pedido: "BKF2", total_cents: 100, itens: [{ id, q: 1 }] });
    assert.equal(r.status, 400, String(id));
  }
  const esgotado = await criar({ pedido: "BKF3", total_cents: 600, itens: [{ id: "doces-e-bolos-cookie", q: 1 }] });
  assert.equal(esgotado.status, 400);
  assert.match((await esgotado.json()).erro, /esgotado/);
  assert.equal(chamadas.length, 0);
});

test("catalogo.js do servidor está em sincronia com o index.html", async () => {
  const { gerarArquivo } = await import("./sync-catalogo.mjs");
  const { readFileSync } = await import("node:fs");
  assert.equal(readFileSync(new URL("./catalogo.js", import.meta.url), "utf8"), gerarArquivo(), "rode: npm run sync");
});

test("status: pendente, depois pago", async () => {
  const c = await (await criar(pedidoValido())).json();
  let s = await (await get(`/pix/${c.id}?t=${c.t}`)).json();
  assert.deepEqual([s.status, s.pago], ["pending", false]);
  Object.assign(pagamentos.get(c.id), { status: "approved", date_approved: "2026-12-14T15:03:00.000-03:00" });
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
});

test("página de conferência mostra AGUARDANDO e depois PAGO, com itens e cliente", async () => {
  const c = await (await criar(pedidoValido())).json();
  let h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /AGUARDANDO/);
  assert.match(h, /http-equiv="refresh"/);
  assert.match(h, /Mesa 3 · Ana/);
  assert.match(h, /2x Cappuccino \(R\$ 10,00\)/);
  Object.assign(pagamentos.get(c.id), { status: "approved", date_approved: "2026-12-14T15:03:00.000-03:00" });
  h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /PAGO ✅/);
  assert.match(h, /R\$ 28,00 recebido em 14\/12, 15:03/);
  assert.doesNotMatch(h, /http-equiv="refresh"/);
  pagamentos.get(c.id).status = "cancelled";
  h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /NÃO PAGO/);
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
  globalThis.fetch = async () => resp(400, { message: "payer.email must be a valid email" });
  const r = await criar(pedidoValido());
  assert.equal(r.status, 502);
  assert.match((await r.json()).erro, /Mercado Pago recusou: payer.email/);
});
