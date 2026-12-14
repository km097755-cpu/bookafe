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
let pagamentos, chamadas, whats, whatsFalha;
beforeEach(() => {
  pagamentos = new Map();
  chamadas = [];
  whats = [];          // mensagens que o CallMeBot falso "entregou"
  whatsFalha = false;  // true = CallMeBot fora do ar
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    if (u.hostname === "api.callmebot.com") {
      if (whatsFalha) return new Response("erro", { status: 503 });
      whats.push({ fone: u.searchParams.get("phone"), apikey: u.searchParams.get("apikey"), texto: u.searchParams.get("text") });
      return new Response("Message queued", { status: 200 });
    }
    chamadas.push({ url, opts });
    assert.equal(opts.headers.Authorization, "Bearer TEST-token");
    if (opts.method === "POST" && u.pathname === "/v1/payments") {
      const b = JSON.parse(opts.body);
      const chave = opts.headers["X-Idempotency-Key"];
      const existente = [...pagamentos.values()].find((p) => p._chave === chave);
      if (existente) return resp(201, existente);
      const id = 1000 + pagamentos.size;
      const p = {
        id, _chave: chave, status: "pending", transaction_amount: b.transaction_amount,
        external_reference: b.external_reference, metadata: b.metadata, payer: b.payer,
        payment_method_id: b.payment_method_id, description: b.description,
        date_created: "2026-12-14T15:00:00.000-03:00", date_of_expiration: b.date_of_expiration,
        point_of_interaction: { transaction_data: { qr_code: "00020126MP" + id + "6304ABCD" } }
      };
      pagamentos.set(String(id), p);
      return resp(201, p);
    }
    // busca: imita /v1/payments/search filtrando status e date_approved, devolvendo no máx. 2 por página
    if (u.pathname === "/v1/payments/search") {
      const q = u.searchParams;
      const ini = Date.parse(q.get("begin_date")), fim = Date.parse(q.get("end_date"));
      const todos = [...pagamentos.values()]
        .filter((p) => (!q.get("status") || p.status === q.get("status")) && p.date_approved &&
          Date.parse(p.date_approved) >= ini && Date.parse(p.date_approved) <= fim)
        .sort((a, b) => Date.parse(b.date_approved) - Date.parse(a.date_approved));
      const offset = Number(q.get("offset") || 0), limit = Math.min(Number(q.get("limit") || 30), 2);
      return resp(200, { paging: { total: todos.length, limit, offset }, results: todos.slice(offset, offset + limit) });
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
  itens: [{ nome: "Cappuccino", q: 2, cents: 1000 }, { nome: "Pão de queijo", q: 1, cents: 800 }]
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
  for (const itens of [[], [{ nome: "X", q: 0, cents: 100 }], [{ nome: "X", q: 1, cents: -5 }], [{ nome: "X", q: 1.5, cents: 100 }]]) {
    const r = await criar({ pedido: "BKF1", total_cents: 0, itens });
    assert.equal(r.status, 400, JSON.stringify(itens));
  }
  const caro = await criar({ pedido: "BKF1", total_cents: 60000, itens: [{ nome: "Bolo", q: 6, cents: 10000 }] });
  assert.equal(caro.status, 400);
  assert.match((await caro.json()).erro, /limite/);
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

// ---------- aviso de link já usado (KV falso) ----------
// imita o KV do Cloudflare: get/put com metadata e list() paginado (2 por página, para testar o cursor)
const kvFalso = () => {
  const dados = new Map(), meta = new Map();
  return {
    dados, meta,
    async get(k) { return dados.has(k) ? dados.get(k) : null; },
    async put(k, v, opts = {}) { dados.set(k, v); dados.opts = opts; if (opts.metadata) meta.set(k, opts.metadata); },
    async list({ prefix = "", cursor } = {}) {
      const nomes = [...dados.keys()].filter((k) => k.startsWith(prefix)).sort();
      const ini = cursor ? Number(cursor) : 0, fim = ini + 2;
      const keys = nomes.slice(ini, fim).map((name) => ({ name, metadata: meta.get(name) }));
      return fim >= nomes.length ? { keys, list_complete: true } : { keys, list_complete: false, cursor: String(fim) };
    }
  };
};
const marcas = (kv) => [...kv.dados.keys()].filter((k) => k.startsWith("prep:"));
const comKV = (kv) => ({ ...ENV, CONFERIDOS: kv });
const getEnv = (path, env, cookie) => worker.fetch(new Request(BASE + path, { headers: cookie ? { Cookie: cookie } : {} }), env);
// o botão manda o formulário com o nome de quem vai preparar (padrão: Ana)
const preparar = (path, env, nome = "Ana") => worker.fetch(new Request(BASE + path, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: nome == null ? "" : new URLSearchParams({ nome }).toString()
}), env);
const pagar = (id) => Object.assign(pagamentos.get(id), { status: "approved", date_approved: new Date(Date.now() - 2 * 60000).toISOString() });

test("PAGO mostra o botão 'Vou preparar', e a prévia do WhatsApp (GET) não gasta o link", async () => {
  const kv = kvFalso(), env = comKV(kv);
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  for (let i = 0; i < 3; i++) {
    const h = await (await getEnv(`/p/${c.id}?t=${c.t}`, env)).text();
    assert.match(h, /PAGO ✅/);
    assert.match(h, /<form method="post" action="\/p\/\d+\/preparar\?t=[A-Za-z0-9_-]+">/);
    assert.match(h, /Vou preparar este pedido/);
    assert.doesNotMatch(h, /<b>JÁ USADO/);
  }
  assert.equal(kv.dados.size, 0);
});

test("depois de 'Vou preparar', o mesmo link mostra JÁ USADO com a hora, sem verde", async () => {
  const kv = kvFalso(), env = comKV(kv);
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  const r = await preparar(`/p/${c.id}/preparar?t=${c.t}`, env);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get("Location"), `/p/${c.id}?t=${c.t}`);
  assert.equal(marcas(kv).length, 1);
  assert.ok(kv.dados.opts.expirationTtl >= 30 * 86400);

  const h = await (await getEnv(`/p/${c.id}?t=${c.t}`, env)).text();
  assert.match(h, /JÁ USADO ⚠️/);
  assert.match(h, /marcado como preparado por <strong>Ana<\/strong> em \d\d\/\d\d, \d\d:\d\d/);
  assert.match(h, /Não prepare de novo/);
  assert.doesNotMatch(h, /class="box ok"/);
  assert.doesNotMatch(h, /Vou preparar este pedido/);
  assert.match(h, /BKF1A2B3C/); // o nº do pedido continua visível para comparar
});

test("o botão vem com o campo 'Seu nome' obrigatório, vazio na 1ª vez", async () => {
  const env = comKV(kvFalso());
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  const h = await (await getEnv(`/p/${c.id}?t=${c.t}`, env)).text();
  assert.match(h, /<label for="nome">Seu nome<\/label>/);
  assert.match(h, /<input id="nome" name="nome" required maxlength="30" autocomplete="name" value="">/);
});

test("'Vou preparar' lembra o nome no celular (cookie) e preenche o campo na próxima vez", async () => {
  const env = comKV(kvFalso());
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  const r = await preparar(`/p/${c.id}/preparar?t=${c.t}`, env, "  Ana   Paula ");
  const ck = r.headers.get("Set-Cookie");
  assert.match(ck, /^bkf_equipe=Ana%20Paula;/);
  assert.match(ck, /Path=\/p/);
  assert.match(ck, /Max-Age=31536000/);
  assert.match(ck, /SameSite=Lax/);
  assert.match(ck, /Secure/);

  const outro = await (await criar({ ...pedidoValido(), pedido: "BKF7Q7Q7Q" })).json();
  pagar(outro.id);
  const h = await (await getEnv(`/p/${outro.id}?t=${outro.t}`, env, "x=1; bkf_equipe=Ana%20Paula")).text();
  assert.match(h, /value="Ana Paula"/);
});

test("'Vou preparar' sem nome não marca e pede o nome", async () => {
  const kv = kvFalso(), env = comKV(kv);
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  for (const nome of [null, "", "   "]) {
    const r = await preparar(`/p/${c.id}/preparar?t=${c.t}`, env, nome);
    assert.equal(r.status, 400, JSON.stringify(nome));
    assert.match(await r.text(), /Escreva seu nome/);
  }
  assert.equal(kv.dados.size, 0);
});

test("nome com HTML é escapado na tela e no campo", async () => {
  const env = comKV(kvFalso());
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  await preparar(`/p/${c.id}/preparar?t=${c.t}`, env, '<img src=x onerror=alert(1)>"');
  const h = await (await getEnv(`/p/${c.id}?t=${c.t}`, env)).text();
  assert.doesNotMatch(h, /<img src=x/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;&quot;/);
  const outro = await (await criar({ ...pedidoValido(), pedido: "BKF8R8R8R" })).json();
  pagar(outro.id);
  const h2 = await (await getEnv(`/p/${outro.id}?t=${outro.t}`, env, "bkf_equipe=%22%3E%3Cscript%3E")).text();
  assert.doesNotMatch(h2, /"><script>/);
  assert.match(h2, /value="&quot;&gt;&lt;script&gt;"/);
});

test("marcação antiga, gravada antes do nome existir, continua mostrando JÁ USADO", async () => {
  const kv = kvFalso(), env = comKV(kv);
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  kv.dados.set("prep:" + c.id, JSON.stringify({ em: "2026-12-14T18:11:00.000Z" }));
  const h = await (await getEnv(`/p/${c.id}?t=${c.t}`, env)).text();
  assert.match(h, /JÁ USADO ⚠️/);
  assert.match(h, /marcado como preparado em 14\/12, 15:11/);
  assert.doesNotMatch(h, /por <strong>/);
});

test("apertar 'Vou preparar' duas vezes guarda a primeira hora", async () => {
  const kv = kvFalso(), env = comKV(kv);
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  await preparar(`/p/${c.id}/preparar?t=${c.t}`, env);
  const primeira = kv.dados.get("prep:" + c.id);
  assert.ok(primeira, "a primeira marcação tem que ser gravada");
  await new Promise((ok) => setTimeout(ok, 5));
  await preparar(`/p/${c.id}/preparar?t=${c.t}`, env, "Bruno");
  assert.equal(kv.dados.get("prep:" + c.id), primeira);
  assert.equal([...kv.dados.keys()].filter((k) => k.startsWith("dia:")).length, 1, "não duplica na lista do dia");
});

test("'Vou preparar' recusa token errado e Pix ainda não pago", async () => {
  const kv = kvFalso(), env = comKV(kv);
  const a = await (await criar(pedidoValido())).json();
  const b = await (await criar({ ...pedidoValido(), pedido: "BKF9Z9Z9Z" })).json();
  const errado = await preparar(`/p/${a.id}/preparar?t=${b.t}`, env);
  assert.equal(errado.status, 404);
  assert.match(await errado.text(), /Link inválido/);
  const pendente = await preparar(`/p/${a.id}/preparar?t=${a.t}`, env);
  assert.equal(pendente.status, 409);
  assert.match(await pendente.text(), /ainda não foi pago/);
  assert.equal(kv.dados.size, 0);
});

test("sem o KV configurado, a página segue funcionando e avisa que o aviso está desligado", async () => {
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  const h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /PAGO ✅/);
  assert.doesNotMatch(h, /Vou preparar este pedido/);
  assert.match(h, /CONFERIDOS/);
  const r = await preparar(`/p/${c.id}/preparar?t=${c.t}`, ENV);
  assert.equal(r.status, 501);
});

test("Pix pago há muitas horas ganha alerta de pagamento antigo, mesmo sem KV", async () => {
  const c = await (await criar(pedidoValido())).json();
  Object.assign(pagamentos.get(c.id), { status: "approved", date_approved: new Date(Date.now() - 7 * 3600000).toISOString() });
  const h = await (await get(`/p/${c.id}?t=${c.t}`)).text();
  assert.match(h, /PAGO ✅/);
  assert.match(h, /Pago há mais de 6 horas/);
  const novo = await (await criar({ ...pedidoValido(), pedido: "BKF5N5N5N" })).json();
  pagar(novo.id);
  assert.doesNotMatch(await (await get(`/p/${novo.id}?t=${novo.t}`)).text(), /Pago há mais de/);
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

// ---------- página /equipe (pedidos preparados do dia) ----------
const CHAVE = "chave-da-equipe-123";
const comEquipe = (kv) => ({ ...comKV(kv), EQUIPE_CHAVE: CHAVE });
const hojeSP = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const pedidoDe = (pedido, quem, itens) => ({ pedido, quem, itens, total_cents: itens.reduce((t, i) => t + i.q * i.cents, 0) });

test("/equipe exige a chave certa e avisa se a chave não foi configurada", async () => {
  const kv = kvFalso();
  assert.equal((await getEnv("/equipe", comEquipe(kv))).status, 403);
  const errada = await getEnv("/equipe?k=chave-da-equipe-12", comEquipe(kv));
  assert.equal(errada.status, 403);
  assert.match(await errada.text(), /Chave inválida/);
  const semChave = await getEnv("/equipe?k=" + CHAVE, comKV(kv));
  assert.equal(semChave.status, 501);
  assert.match(await semChave.text(), /EQUIPE_CHAVE/);
  const semKV = await getEnv("/equipe?k=" + CHAVE, { ...ENV, EQUIPE_CHAVE: CHAVE });
  assert.equal(semKV.status, 501);
  assert.match(await semKV.text(), /CONFERIDOS/);
});

test("/equipe lista os pedidos preparados hoje, com total, contagem por pessoa e link de conferência", async () => {
  const kv = kvFalso(), env = comEquipe(kv);
  const pedidos = [
    [pedidoDe("BKF1A1A1A", "Mesa 3 · Ana", [{ nome: "Café", q: 2, cents: 1000 }]), "Ana"],
    [pedidoDe("BKF2B2B2B", "Mesa 5 · Rui", [{ nome: "Bolo", q: 1, cents: 1500 }]), "Bruno"],
    [pedidoDe("BKF3C3C3C", "Retirada · Lia", [{ nome: "Pão", q: 1, cents: 800 }]), "Ana"]
  ];
  const ids = [];
  for (const [ped, quem] of pedidos) {
    const c = await (await criar(ped)).json();
    pagar(c.id);
    await preparar(`/p/${c.id}/preparar?t=${c.t}`, env, quem);
    ids.push(c);
  }
  const r = await getEnv("/equipe?k=" + CHAVE, env);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  assert.equal(r.headers.get("Referrer-Policy"), "no-referrer");
  const h = await r.text();
  assert.match(h, /3 pedidos · R\$ 43,00/);
  assert.match(h, /Ana: 2/);
  assert.match(h, /Bruno: 1/);
  for (const n of ["BKF1A1A1A", "BKF2B2B2B", "BKF3C3C3C", "Mesa 5 · Rui", "Retirada · Lia", "R$ 15,00"]) assert.ok(h.includes(n), n);
  for (const c of ids) assert.ok(h.includes(`href="/p/${c.id}?t=${c.t}"`), "link de conferência do " + c.id);
  assert.match(h, /http-equiv="refresh" content="300"/);
  // mais novo primeiro
  assert.ok(h.indexOf("BKF3C3C3C") < h.indexOf("BKF1A1A1A"));
});

test("/equipe mostra só o dia pedido; ?dia= navega e dia inválido volta para hoje", async () => {
  const kv = kvFalso(), env = comEquipe(kv);
  kv.dados.set("dia:2026-12-01:999", "1");
  kv.meta.set("dia:2026-12-01:999", { em: "2026-12-01T15:00:00.000Z", quem: "Ana", pedido: "BKFANTIGO", cliente: "Mesa 1", cents: 500 });
  const hoje = await (await getEnv("/equipe?k=" + CHAVE, env)).text();
  assert.doesNotMatch(hoje, /BKFANTIGO/);
  assert.match(hoje, /Nenhum pedido preparado/);
  assert.match(hoje, new RegExp(hojeSP().split("-").reverse().slice(0, 2).join("\\/")));
  const antigo = await (await getEnv("/equipe?k=" + CHAVE + "&dia=2026-12-01", env)).text();
  assert.match(antigo, /BKFANTIGO/);
  assert.match(antigo, /1 pedido · R\$ 5,00/);
  assert.match(antigo, /href="\/equipe\?k=chave-da-equipe-123&amp;dia=2026-11-30"/);
  assert.match(antigo, /href="\/equipe\?k=chave-da-equipe-123&amp;dia=2026-12-02"/);
  assert.doesNotMatch(antigo, /http-equiv="refresh"/); // dia passado não precisa atualizar
  for (const ruim of ["2026-13-45", "2026-02-31", "ontem", "2026-12-01%27%3E"]) {
    const r = await getEnv("/equipe?k=" + CHAVE + "&dia=" + ruim, env);
    assert.equal(r.status, 200, ruim);
    assert.doesNotMatch(await r.text(), /BKFANTIGO/, ruim);
  }
});

test("/equipe escapa nomes vindos do cliente e da equipe", async () => {
  const kv = kvFalso(), env = comEquipe(kv);
  const c = await (await criar({ ...pedidoValido(), quem: "<b>Mesa</b>" })).json();
  pagar(c.id);
  await preparar(`/p/${c.id}/preparar?t=${c.t}`, env, "<i>Ana</i>");
  const h = await (await getEnv("/equipe?k=" + CHAVE, env)).text();
  assert.doesNotMatch(h, /<b>Mesa<\/b>|<i>Ana<\/i>/);
  assert.match(h, /&lt;b&gt;Mesa&lt;\/b&gt;/);
  assert.match(h, /&lt;i&gt;Ana&lt;\/i&gt;/);
});

test("/equipe mostra aviso claro se o KV falhar (ex.: limite diário grátis)", async () => {
  const kv = kvFalso();
  kv.list = async () => { throw new Error("KV list() limit exceeded for the day."); };
  const r = await getEnv("/equipe?k=" + CHAVE, comEquipe(kv));
  assert.equal(r.status, 502);
  assert.match(await r.text(), /Não deu para carregar agora/);
});

// ---------- /equipe: pagos e NÃO preparados (busca no Mercado Pago) ----------
const pagoEm = (id, iso) => Object.assign(pagamentos.get(id), { status: "approved", date_approved: iso });
const pagamentoDeFora = (id, iso) => pagamentos.set(String(id), {
  id, status: "approved", date_approved: iso, transaction_amount: 99, payment_method_id: "credit_card",
  description: "Venda na maquininha", metadata: {}, external_reference: null
});

test("/equipe marca em vermelho os Pix pagos e não preparados do dia, com link para conferir", async () => {
  const kv = kvFalso(), env = comEquipe(kv);
  const a = await (await criar(pedidoDe("BKF1PRONTO", "Mesa 1 · Ana", [{ nome: "Café", q: 1, cents: 1000 }]))).json();
  const b = await (await criar(pedidoDe("BKF2ESQUEC", "Mesa 2 · Rui", [{ nome: "Bolo", q: 2, cents: 1500 }]))).json();
  const c = await (await criar(pedidoDe("BKF3ABERTO", "Mesa 3 · Lia", [{ nome: "Pão", q: 1, cents: 800 }]))).json();
  pagoEm(a.id, "2026-12-01T10:00:00.000-03:00");
  await preparar(`/p/${a.id}/preparar?t=${a.t}`, env, "Ana");
  pagoEm(b.id, "2026-12-01T11:00:00.000-03:00");             // pago, ninguém tocou em "Vou preparar"
  pagamentoDeFora(5555, "2026-12-01T12:00:00.000-03:00");      // venda que não é do cardápio
  pagoEm(c.id, "2026-12-02T09:00:00.000-03:00");               // outro dia
  const r = await getEnv("/equipe?k=" + CHAVE + "&dia=2026-12-01", env);
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.match(h, /1 pago e não preparado/);
  const vermelho = h.slice(h.indexOf('class="dia faltam"'), h.indexOf("</ul>", h.indexOf('class="dia faltam"')));
  assert.match(vermelho, /BKF2ESQUEC/);
  assert.match(vermelho, /Mesa 2 · Rui/);
  assert.match(vermelho, /R\$ 30,00/);
  assert.match(vermelho, /pago às 11:00/);
  assert.ok(vermelho.includes(`href="/p/${b.id}?t=${b.t}"`));
  assert.doesNotMatch(vermelho, /BKF1PRONTO|BKF3ABERTO|maquininha|5555/);
  assert.match(h, /Recebido no Mercado Pago: 2 Pix · R\$ 40,00/);
  const busca = chamadas.map((x) => new URL(x.url)).find((u) => u.pathname === "/v1/payments/search");
  assert.equal(busca.searchParams.get("status"), "approved");
  assert.equal(busca.searchParams.get("range"), "date_approved");
  assert.equal(busca.searchParams.get("begin_date"), "2026-12-01T00:00:00.000-03:00");
  assert.equal(busca.searchParams.get("end_date"), "2026-12-01T23:59:59.999-03:00");
});

test("/equipe: Pix pago há menos de 15 min fica amarelo (acabou de pagar), não vermelho", async () => {
  const kv = kvFalso(), env = comEquipe(kv);
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id); // pago há 2 min
  const h = await (await getEnv("/equipe?k=" + CHAVE, env)).text();
  assert.match(h, /class="dia recente"/);
  assert.match(h, /acabou de pagar/);
  assert.match(h, /0 pagos e não preparados|Todos os Pix pagos/);
});

test("/equipe: tudo preparado mostra o ok; pedido preparado em outro dia não fica vermelho", async () => {
  const kv = kvFalso(), env = comEquipe(kv);
  const c = await (await criar(pedidoValido())).json();
  pagoEm(c.id, "2026-12-01T23:58:00.000-03:00");
  kv.dados.set("prep:" + c.id, JSON.stringify({ em: "2026-12-02T03:05:00.000Z", quem: "Ana" })); // preparado 00:05 do dia 2
  const h = await (await getEnv("/equipe?k=" + CHAVE + "&dia=2026-12-01", env)).text();
  assert.match(h, /Todos os Pix pagos neste dia foram preparados/);
  assert.doesNotMatch(h, /class="dia faltam"/);
});

test("/equipe percorre todas as páginas da busca do Mercado Pago", async () => {
  const kv = kvFalso(), env = comEquipe(kv);
  for (let i = 0; i < 5; i++) {
    const c = await (await criar(pedidoDe("BKFPAG" + i, "Mesa " + i, [{ nome: "Café", q: 1, cents: 500 }]))).json();
    pagoEm(c.id, `2026-12-01T1${i}:00:00.000-03:00`);
  }
  const h = await (await getEnv("/equipe?k=" + CHAVE + "&dia=2026-12-01", env)).text();
  assert.match(h, /5 pagos e não preparados/);
  for (let i = 0; i < 5; i++) assert.match(h, new RegExp("BKFPAG" + i));
  assert.equal(chamadas.filter((x) => new URL(x.url).pathname === "/v1/payments/search").length, 3);
});

test("/equipe continua mostrando os preparados se a busca do Mercado Pago falhar", async () => {
  const kv = kvFalso(), env = comEquipe(kv);
  const c = await (await criar(pedidoValido())).json();
  pagar(c.id);
  await preparar(`/p/${c.id}/preparar?t=${c.t}`, env, "Ana");
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => new URL(url).pathname === "/v1/payments/search" ? resp(500, { message: "instável" }) : real(url, opts);
  const r = await getEnv("/equipe?k=" + CHAVE, env);
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.match(h, /BKF1A2B3C/);
  assert.match(h, /Não deu para buscar os Pix pagos no Mercado Pago agora/);
  assert.doesNotMatch(h, /Todos os Pix pagos/);
});

// ---------- aviso no WhatsApp (Cron a cada 5 min + CallMeBot) ----------
const AVISO = { AVISO_WHATSAPP_FONE: "+5511999998888", AVISO_WHATSAPP_APIKEY: "123456" };
const comAviso = (kv) => ({ ...comEquipe(kv), ...AVISO });
const rodarCron = async (env) => {
  const pend = [];
  await worker.scheduled({ scheduledTime: Date.now(), cron: "*/5 * * * *" }, env, { waitUntil: (p) => pend.push(p) });
  await Promise.all(pend);
};
const vermelho = async (pedido, minAtras, cents = 1500) => {
  const c = await (await criar(pedidoDe(pedido, "Mesa 9 · Zé Segredo", [{ nome: "Bolo", q: 1, cents }]))).json();
  pagoEm(c.id, new Date(Date.now() - minAtras * 60000).toISOString());
  return c;
};

test("cron avisa no WhatsApp o Pix pago e não preparado há 15+ min, uma vez só, sem nome do cliente", async () => {
  const kv = kvFalso(), env = comAviso(kv);
  await vermelho("BKFVERMEL1", 30, 3000);
  await rodarCron(env);
  assert.equal(whats.length, 1);
  assert.equal(whats[0].fone, "+5511999998888");
  assert.equal(whats[0].apikey, "123456");
  assert.match(whats[0].texto, /1 Pix pago e não preparado/);
  assert.match(whats[0].texto, /BKFVERMEL1 · R\$ 30,00 · pago às \d\d:\d\d/);
  assert.match(whats[0].texto, /página da equipe/);
  assert.doesNotMatch(whats[0].texto, /Zé Segredo|Mesa 9|https?:/);
  await rodarCron(env);
  assert.equal(whats.length, 1, "não repete o mesmo aviso");
  const busca = chamadas.map((x) => new URL(x.url)).find((u) => u.pathname === "/v1/payments/search");
  const janela = Date.parse(busca.searchParams.get("end_date")) - Date.parse(busca.searchParams.get("begin_date"));
  assert.ok(Math.abs(janela - 6 * 3600000) < 120000, "olha as últimas 6 horas");
});

test("cron não avisa preparados, recentes (<15 min) nem vendas de fora do cardápio", async () => {
  const kv = kvFalso(), env = comAviso(kv);
  const pronto = await vermelho("BKFPRONTO1", 40);
  await preparar(`/p/${pronto.id}/preparar?t=${pronto.t}`, env, "Ana");
  await vermelho("BKFRECENT1", 5);
  pagamentoDeFora(7777, new Date(Date.now() - 60 * 60000).toISOString());
  await rodarCron(env);
  assert.equal(whats.length, 0);
});

test("cron junta vários numa mensagem e depois avisa só o novo", async () => {
  const kv = kvFalso(), env = comAviso(kv);
  await vermelho("BKFPRIM001", 50);
  await vermelho("BKFSEGU002", 20);
  const terceiro = await vermelho("BKFTERC003", 5);
  await rodarCron(env);
  assert.equal(whats.length, 1);
  assert.match(whats[0].texto, /2 Pix pagos e não preparados/);
  assert.match(whats[0].texto, /BKFPRIM001/);
  assert.match(whats[0].texto, /BKFSEGU002/);
  assert.doesNotMatch(whats[0].texto, /BKFTERC003/);
  pagoEm(terceiro.id, new Date(Date.now() - 16 * 60000).toISOString()); // passou dos 15 min
  await rodarCron(env);
  assert.equal(whats.length, 2);
  assert.match(whats[1].texto, /1 Pix pago e não preparado/);
  assert.match(whats[1].texto, /BKFTERC003/);
  assert.doesNotMatch(whats[1].texto, /BKFPRIM001|BKFSEGU002/);
});

test("cron: se o WhatsApp falhar, tenta de novo na próxima rodada", async () => {
  const kv = kvFalso(), env = comAviso(kv);
  await vermelho("BKFFALHOU1", 30);
  whatsFalha = true;
  await rodarCron(env);
  assert.equal(whats.length, 0);
  assert.equal([...kv.dados.keys()].filter((k) => k.startsWith("aviso:")).length, 0);
  whatsFalha = false;
  await rodarCron(env);
  assert.equal(whats.length, 1);
  assert.match(whats[0].texto, /BKFFALHOU1/);
});

test("cron lista no máximo 10 pedidos por mensagem", async () => {
  const kv = kvFalso(), env = comAviso(kv);
  for (let i = 0; i < 12; i++) await vermelho("BKFMUITO" + String(i).padStart(2, "0"), 30 + i);
  await rodarCron(env);
  assert.equal(whats.length, 1);
  assert.match(whats[0].texto, /12 Pix pagos e não preparados/);
  assert.equal((whats[0].texto.match(/BKFMUITO/g) || []).length, 10);
  assert.match(whats[0].texto, /e mais 2/);
});

test("cron sem WhatsApp ou sem KV configurado não faz nada (nem busca no Mercado Pago)", async () => {
  await vermelho("BKFSEMCFG1", 30);
  await rodarCron(comEquipe(kvFalso()));
  await rodarCron({ ...ENV, ...AVISO });
  assert.equal(whats.length, 0);
  assert.equal(chamadas.filter((x) => new URL(x.url).pathname === "/v1/payments/search").length, 0);
});

test("/equipe mostra se o aviso está ligado e o botão de teste envia uma mensagem", async () => {
  const kv = kvFalso();
  const desligado = await (await getEnv("/equipe?k=" + CHAVE, comEquipe(kv))).text();
  assert.match(desligado, /Aviso no WhatsApp: desligado/);
  assert.doesNotMatch(desligado, /aviso-teste/);
  const ligado = await (await getEnv("/equipe?k=" + CHAVE, comAviso(kv))).text();
  assert.match(ligado, /Aviso no WhatsApp: ligado \(final 8888\)/);
  assert.match(ligado, /<form method="post" action="\/equipe\/aviso-teste\?k=chave-da-equipe-123">/);

  const teste = (k, env) => worker.fetch(new Request(BASE + "/equipe/aviso-teste?k=" + k, { method: "POST" }), env);
  assert.equal((await teste("errada", comAviso(kv))).status, 403);
  assert.equal(whats.length, 0);
  assert.equal((await teste(CHAVE, comEquipe(kv))).status, 501);
  const ok = await teste(CHAVE, comAviso(kv));
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /Mensagem de teste enviada/);
  assert.equal(whats.length, 1);
  assert.match(whats[0].texto, /teste/i);
  whatsFalha = true;
  const falhou = await teste(CHAVE, comAviso(kv));
  assert.equal(falhou.status, 502);
  assert.match(await falhou.text(), /Não deu para enviar/);
});
