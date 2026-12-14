// =====================================================================
// Bookafé · Pix automático
// Servidor pequeno (Cloudflare Worker) que fala com o Mercado Pago:
//   POST /pix                  cria a cobrança Pix do pedido e devolve o QR (limite por IP: LIMITE_PIX)
//   GET  /pix/:id?t=           diz se aquele Pix já foi pago (o cardápio pergunta sozinho)
//   GET  /p/:id?t=             página de conferência para a equipe (PAGO / AGUARDANDO / JÁ ENTREGUE)
//   POST /p/:id/entregue?t=    a equipe marca o pedido como entregue (o mesmo Pix não vale de novo)
// Os preços vêm do cardápio publicado (CARDAPIO_URL), nunca do celular do cliente.
// Os segredos ficam no Cloudflare, nunca no cardápio. Passo a passo: README.md
// =====================================================================

const MP = "https://api.mercadopago.com";
const MAX_ITENS = 50;
const CACHE_MS = 60000;

class Erro extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const conferir = url.pathname.match(/^\/p\/(\d+)$/);
    if (req.method === "GET" && conferir) return pagina(conferir[1], url.searchParams.get("t"), env);
    const entregar = url.pathname.match(/^\/p\/(\d+)\/entregue$/);
    if (req.method === "POST" && entregar) return marcarEntregue(entregar[1], url.searchParams.get("t"), env);

    try {
      if (req.method === "POST" && url.pathname === "/pix") return json(await criar(req, url, env), 201, cors);
      const st = url.pathname.match(/^\/pix\/(\d+)$/);
      if (req.method === "GET" && st) return json(await status(st[1], url.searchParams.get("t"), env), 200, cors);
      if (req.method === "GET" && url.pathname === "/") return json({ ok: true, servico: "Bookafé · Pix automático" }, 200, cors);
      return json({ erro: "Endereço não encontrado." }, 404, cors);
    } catch (e) {
      if (e instanceof Erro) return json({ erro: e.message }, e.status, e.status === 429 ? Object.assign({ "Retry-After": "60" }, cors) : cors);
      console.error(e);
      return json({ erro: "Falha interna no servidor do Pix." }, 502, cors);
    }
  }
};

// ---------- criar a cobrança ----------
async function criar(req, url, env) {
  exigeConfig(env);
  await limitePorIp(req, env);
  if (!env.CARDAPIO_URL) throw new Erro(500, "Servidor do Pix sem configuração: falta CARDAPIO_URL.");
  let b;
  try { b = await req.json(); } catch (e) { throw new Erro(400, "Pedido em formato inválido."); }

  const pedido = String((b && b.pedido) || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25);
  if (!pedido) throw new Erro(400, "Falta o código do pedido.");

  const itens = Array.isArray(b.itens) ? b.itens : [];
  if (!itens.length || itens.length > MAX_ITENS) throw new Erro(400, "Lista de itens inválida.");
  const precos = await cardapio(env);
  let total = 0;
  const linhas = itens.map(function (it) {
    const q = Number(it && it.q);
    if (!Number.isInteger(q) || q < 1 || q > 99) throw new Erro(400, "Item inválido no pedido.");
    const p = precos.get(String((it && it.id) || ""));
    if (!p) throw new Erro(409, "Um item do pedido não está mais no cardápio. Atualize a página e faça o pedido de novo.");
    if (p.esgotado) throw new Erro(409, p.nome + " esgotou. Atualize a página e faça o pedido de novo.");
    total += q * p.cents; // preço do cardápio publicado, nunca o que veio do celular
    return q + "x " + texto(p.nome, 60) + " (" + reais(p.cents) + ")";
  });
  if (Number(b.total_cents) !== total) throw new Erro(409, "O preço de algum item mudou. Atualize a página e faça o pedido de novo.");
  const max = Number(env.MAX_CENTS || 50000);
  if (total > max) throw new Erro(400, "Valor acima do limite do Pix automático (" + reais(max) + ").");

  const corpo = {
    transaction_amount: total / 100,
    description: (env.LOJA_NOME || "Bookafé") + " · Pedido " + pedido,
    payment_method_id: "pix",
    external_reference: pedido,
    date_of_expiration: expiracao(Number(env.EXPIRA_MIN || 30)),
    payer: { email: env.PAYER_EMAIL },
    metadata: { pedido: pedido, quem: texto(b.quem, 80), itens: linhas.join(" | ").slice(0, 1500), total_cents: total }
  };
  // mesma chave = mesma cobrança: se a internet falhar e o cardápio tentar de novo, não nasce um 2º Pix
  const p = await mp(env, "/v1/payments", {
    method: "POST",
    headers: { "X-Idempotency-Key": "bkf-" + pedido + "-" + total },
    body: JSON.stringify(corpo)
  });
  const td = (p.point_of_interaction && p.point_of_interaction.transaction_data) || {};
  if (!td.qr_code) throw new Erro(502, "O Mercado Pago não devolveu o código do Pix.");

  const id = String(p.id);
  const t = await assina(id, env);
  return {
    id: id,
    t: t,
    status: p.status,
    qr_code: td.qr_code,
    expira: p.date_of_expiration || corpo.date_of_expiration,
    total_cents: total,
    conferir: url.origin + "/p/" + id + "?t=" + t
  };
}

// ---------- limite de cobranças por IP ----------
// Usa o Rate Limiting do Cloudflare (binding LIMITE_PIX no wrangler.toml): quem chama
// POST /pix em loop recebe 429 e não cria cobranças na conta do Mercado Pago.
// Sem o binding (ex.: rodando local), não limita.
async function limitePorIp(req, env) {
  if (!env.LIMITE_PIX || typeof env.LIMITE_PIX.limit !== "function") return;
  const ip = req.headers.get("CF-Connecting-IP") || "sem-ip";
  let ok = true;
  try { ok = (await env.LIMITE_PIX.limit({ key: "pix:" + ip })).success; } catch (e) { console.error("limite", e); ok = true; }
  if (!ok) throw new Erro(429, "Muitos pedidos de Pix seguidos deste aparelho ou rede. Espere um minuto e tente de novo.");
}

// ---------- o Pix já foi pago? ----------
async function status(id, t, env) {
  exigeConfig(env);
  if (!(await confere(id, t, env))) throw new Erro(403, "Link inválido.");
  const p = await mp(env, "/v1/payments/" + id);
  return {
    id: id,
    status: p.status,
    pago: p.status === "approved",
    valor_cents: Math.round(Number(p.transaction_amount) * 100),
    pago_em: p.date_approved || null
  };
}

// ---------- página de conferência (para a equipe) ----------
async function pagina(id, t, env) {
  try {
    exigeConfig(env);
    if (!(await confere(id, t, env))) return linkInvalido();
    const p = await mp(env, "/v1/payments/" + id);
    const md = p.metadata || {};
    const valor = reais(Math.round(Number(p.transaction_amount) * 100));
    let box, refresh = false;
    if (p.status === "approved") {
      const entrega = await lerEntrega(env, id);
      if (entrega) {
        box = '<div class="box ruim"><b>JÁ ENTREGUE ⛔</b><span>Este Pix de ' + valor + " já foi usado num pedido entregue em " + quando(entrega.em) +
          ". Não prepare de novo.</span></div>";
      } else {
        box = '<div class="box ok"><b>PAGO ✅</b><span>' + valor + " recebido em " + quando(p.date_approved) + "</span></div>";
        const horas = Number(env.ANTIGO_HORAS || 3);
        const pagoEm = Date.parse(p.date_approved);
        if (pagoEm && Date.now() - pagoEm > horas * 3600000) {
          box += '<p class="aviso">⚠️ Este Pix foi pago há mais de ' + horas + " h. Confira se não é um pedido antigo enviado de novo.</p>";
        }
        box += env.ENTREGAS
          ? '<form method="post" action="/p/' + esc(id) + "/entregue?t=" + encodeURIComponent(t) +
            '" onsubmit="return confirm(\'Marcar como entregue? Depois disso este link passa a mostrar JÁ ENTREGUE.\')">' +
            '<button type="submit">Marcar como entregue</button></form>' +
            '<p class="nota">Toque ao entregar o pedido. Assim ninguém usa este mesmo Pix em outro pedido.</p>'
          : '<p class="aviso">A marcação de entregue não está ligada no servidor (veja o README). Confira a data do pagamento antes de preparar.</p>';
      }
    } else if (p.status === "pending" || p.status === "in_process" || p.status === "authorized") {
      refresh = true;
      box = '<div class="box espera"><b>AGUARDANDO ⏳</b><span>Pix de ' + valor + " ainda não caiu. Esta página atualiza sozinha.</span></div>";
    } else {
      box = '<div class="box ruim"><b>NÃO PAGO ❌</b><span>Situação no Mercado Pago: ' + esc(NOMES[p.status] || p.status) + ". Não prepare antes de receber.</span></div>";
    }
    const itens = String(md.itens || "").split(" | ").filter(Boolean).map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("");
    const corpo = box +
      "<dl><dt>Pedido</dt><dd>" + esc(md.pedido || p.external_reference || "—") + "</dd>" +
      "<dt>Cliente</dt><dd>" + esc(md.quem || "—") + "</dd>" +
      "<dt>Valor do Pix</dt><dd>" + valor + "</dd>" +
      "<dt>Criado em</dt><dd>" + quando(p.date_created) + "</dd></dl>" +
      (itens ? "<h2>Itens</h2><ul>" + itens + "</ul>" : "") +
      '<p class="nota">Dados lidos agora direto do Mercado Pago (pagamento nº ' + esc(id) + "). O texto do WhatsApp pode ser editado pelo cliente; esta página, não.</p>";
    return html(200, "Pedido " + (md.pedido || id), corpo, refresh);
  } catch (e) {
    return erroPagina(e);
  }
}

// ---------- a equipe marca como entregue ----------
async function marcarEntregue(id, t, env) {
  try {
    exigeConfig(env);
    if (!(await confere(id, t, env))) return linkInvalido();
    if (!env.ENTREGAS) return html(500, "Erro", '<div class="box ruim"><b>Marcação desligada</b><span>O servidor ainda não tem o espaço ENTREGAS (veja o README).</span></div>');
    const p = await mp(env, "/v1/payments/" + id);
    if (p.status !== "approved") {
      return html(409, "Não pago", '<div class="box ruim"><b>Ainda não pago</b><span>Só dá para marcar como entregue um Pix que já caiu.</span></div>');
    }
    // vale a primeira marcação: tocar de novo não muda a hora registrada
    if (!(await lerEntrega(env, id))) {
      await env.ENTREGAS.put("pix:" + id, JSON.stringify({ em: new Date().toISOString(), pedido: (p.metadata && p.metadata.pedido) || p.external_reference || "" }));
    }
    return new Response(null, { status: 303, headers: { Location: "/p/" + id + "?t=" + encodeURIComponent(t), "Cache-Control": "no-store" } });
  } catch (e) {
    return erroPagina(e);
  }
}

async function lerEntrega(env, id) {
  if (!env.ENTREGAS) return null;
  const v = await env.ENTREGAS.get("pix:" + id);
  if (!v) return null;
  try { return JSON.parse(v); } catch (e) { return { em: null }; }
}

function linkInvalido() {
  return html(404, "Link inválido", '<div class="box ruim"><b>Link inválido</b><span>Este link de conferência não é do Bookafé ou foi alterado. Não prepare o pedido.</span></div>');
}
function erroPagina(e) {
  const msg = e instanceof Erro ? e.message : "Falha ao consultar o Mercado Pago.";
  if (!(e instanceof Erro)) console.error(e);
  return html(502, "Erro", '<div class="box ruim"><b>Não deu para conferir agora</b><span>' + esc(msg) + " Tente de novo em instantes ou confira no app do Mercado Pago.</span></div>", true);
}

const NOMES = { rejected: "recusado", cancelled: "cancelado ou expirado", refunded: "devolvido", charged_back: "contestado", in_mediation: "em disputa" };

// ---------- preços: lidos do cardápio publicado ----------
let cache = null; // { url, em, mapa }
export function limparCache() { cache = null; }

async function cardapio(env) {
  const url = env.CARDAPIO_URL;
  if (cache && cache.url === url && Date.now() - cache.em < CACHE_MS) return cache.mapa;
  let r = null;
  try { r = await fetch(url, { cf: { cacheTtl: 60 } }); } catch (e) { r = null; }
  if (!r || !r.ok) throw new Erro(503, "Não deu para ler o cardápio e conferir os preços agora.");
  let lista;
  try { lista = lerCardapio(await r.text()); } catch (e) { lista = null; }
  if (!Array.isArray(lista)) throw new Erro(503, "Não deu para ler os preços do cardápio publicado.");
  const mapa = new Map();
  lista.forEach(function (cat) {
    (cat && Array.isArray(cat.itens) ? cat.itens : []).forEach(function (it) {
      const c = Math.round(Number(it && it.preco) * 100);
      if (!it || !it.nome || !Number.isInteger(c) || c < 1) return;
      // mesmo id que o index.html calcula: slug(categoria + "-" + nome)
      mapa.set(slug(cat.categoria + "-" + it.nome), { nome: String(it.nome), cents: c, esgotado: !!it.esgotado });
    });
  });
  if (!mapa.size) throw new Erro(503, "O cardápio publicado está sem preços.");
  cache = { url: url, em: Date.now(), mapa: mapa };
  return mapa;
}

function slug(s) {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// Lê o "var CARDAPIO = [...]" do index.html sem executar nada: só aceita dados
// (listas, objetos, textos, números, true/false/null e comentários).
export function lerCardapio(src) {
  const m = /\bvar\s+CARDAPIO\s*=\s*/.exec(src);
  if (!m) throw new Error("CARDAPIO não encontrado");
  return lerValor({ s: src, i: m.index + m[0].length });
}
function falha(p) { throw new Error("cardápio ilegível perto da posição " + p.i); }
function pula(p) {
  for (;;) {
    const s = p.s, i = p.i;
    if (i < s.length && /\s/.test(s[i])) { p.i++; continue; }
    if (s.startsWith("//", i)) { const f = s.indexOf("\n", i); p.i = f < 0 ? s.length : f + 1; continue; }
    if (s.startsWith("/*", i)) { const f = s.indexOf("*/", i + 2); if (f < 0) falha(p); p.i = f + 2; continue; }
    return;
  }
}
function lerValor(p) {
  pula(p);
  const c = p.s[p.i];
  if (c === "[") {
    p.i++;
    const out = [];
    for (;;) {
      pula(p);
      if (p.s[p.i] === "]") { p.i++; return out; }
      out.push(lerValor(p));
      pula(p);
      if (p.s[p.i] === ",") p.i++; else if (p.s[p.i] !== "]") falha(p);
    }
  }
  if (c === "{") {
    p.i++;
    const out = {};
    for (;;) {
      pula(p);
      if (p.s[p.i] === "}") { p.i++; return out; }
      const k = chave(p);
      pula(p);
      if (p.s[p.i] !== ":") falha(p);
      p.i++;
      const v = lerValor(p);
      if (k !== "__proto__") out[k] = v;
      pula(p);
      if (p.s[p.i] === ",") p.i++; else if (p.s[p.i] !== "}") falha(p);
    }
  }
  if (c === '"' || c === "'") return texto_(p);
  const m = /^(?:-?\d+(?:\.\d+)?|true|false|null)(?![\w$])/.exec(p.s.slice(p.i, p.i + 40));
  if (!m) falha(p);
  p.i += m[0].length;
  return m[0] === "true" ? true : m[0] === "false" ? false : m[0] === "null" ? null : Number(m[0]);
}
function chave(p) {
  const c = p.s[p.i];
  if (c === '"' || c === "'") return texto_(p);
  const m = /^[A-Za-z_$][\w$]*/.exec(p.s.slice(p.i, p.i + 60));
  if (!m) falha(p);
  p.i += m[0].length;
  return m[0];
}
const ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };
function texto_(p) {
  const q = p.s[p.i++];
  let out = "";
  for (;;) {
    const c = p.s[p.i++];
    if (c === undefined || c === "\n") falha(p);
    if (c === q) return out;
    if (c !== "\\") { out += c; continue; }
    const e = p.s[p.i++];
    if (e === "u") {
      const h = p.s.slice(p.i, p.i + 4);
      if (!/^[0-9a-fA-F]{4}$/.test(h)) falha(p);
      out += String.fromCharCode(parseInt(h, 16));
      p.i += 4;
    } else {
      out += ESCAPES[e] !== undefined ? ESCAPES[e] : e;
    }
  }
}

// ---------- Mercado Pago ----------
async function mp(env, caminho, opts) {
  opts = opts || {};
  const headers = Object.assign({ Authorization: "Bearer " + env.MP_ACCESS_TOKEN, "Content-Type": "application/json" }, opts.headers || {});
  const r = await fetch(MP + caminho, { method: opts.method || "GET", headers: headers, body: opts.body });
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  if (r.status === 404) throw new Erro(404, "Pagamento não encontrado no Mercado Pago.");
  if (!r.ok) {
    console.error("Mercado Pago", r.status, j);
    throw new Erro(502, "O Mercado Pago recusou: " + ((j && (j.message || j.error)) || "erro " + r.status) + ".");
  }
  return j || {};
}

// ---------- segurança dos links ----------
async function chaveHmac(env) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(env.LINK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
async function assina(id, env) {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await chaveHmac(env), new TextEncoder().encode("pix:" + id)));
  let s = "";
  for (let i = 0; i < 12; i++) s += String.fromCharCode(sig[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function confere(id, t, env) {
  if (!t) return false;
  const certo = await assina(id, env);
  if (certo.length !== t.length) return false;
  let dif = 0;
  for (let i = 0; i < certo.length; i++) dif |= certo.charCodeAt(i) ^ t.charCodeAt(i);
  return dif === 0;
}

function exigeConfig(env) {
  const falta = ["MP_ACCESS_TOKEN", "LINK_SECRET", "PAYER_EMAIL"].filter(function (k) { return !env[k]; });
  if (falta.length) throw new Erro(500, "Servidor do Pix sem configuração: falta " + falta.join(", ") + ".");
}

// ---------- utilidades ----------
function corsHeaders(req, env) {
  const origem = req.headers.get("Origin");
  const lista = String(env.ALLOWED_ORIGINS || "*").split(",").map(function (s) { return s.trim(); }).filter(Boolean);
  const h = { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", Vary: "Origin" };
  if (lista.indexOf("*") >= 0) h["Access-Control-Allow-Origin"] = "*";
  else if (origem && lista.indexOf(origem) >= 0) h["Access-Control-Allow-Origin"] = origem;
  return h;
}
function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status: status, headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, headers) });
}
function texto(s, max) { return String(s == null ? "" : s).replace(/[\u0000-\u001f|]/g, " ").replace(/\s+/g, " ").trim().slice(0, max); }
function reais(c) { return "R$ " + (c / 100).toFixed(2).replace(".", ","); }
function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
function quando(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d)) return "—";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(d);
}
// horário de Brasília (UTC-3, sem horário de verão), no formato que o Mercado Pago pede
function expiracao(minutos) {
  const d = new Date(Date.now() + Math.max(5, minutos) * 60000 - 3 * 3600000);
  return d.toISOString().replace("Z", "-03:00");
}
function html(status, titulo, corpo, refresh) {
  const doc = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    (refresh ? '<meta http-equiv="refresh" content="5">' : "") +
    '<meta name="robots" content="noindex"><title>' + esc(titulo) + " · Bookafé</title><style>" +
    "body{margin:0;font:17px/1.5 system-ui,sans-serif;background:#faf6f0;color:#2b1d12}main{max-width:32rem;margin:auto;padding:1.25rem}" +
    "h1{font-size:1.1rem;margin:0 0 1rem;color:#7a4b25}h2{font-size:1rem;margin:1.25rem 0 .25rem}" +
    ".box{display:grid;gap:.25rem;padding:1.1rem;border-radius:1rem;text-align:center}.box b{font-size:2rem}" +
    ".ok{background:#dff3d8;color:#1d5a12}.espera{background:#fff1c2;color:#6b4e00}.ruim{background:#fde0da;color:#8a1f0b}" +
    ".aviso{background:#fff1c2;color:#6b4e00;border-radius:.75rem;padding:.75rem 1rem;margin:.75rem 0 0;font-weight:600}" +
    "form{margin:1rem 0 0}button{width:100%;font:inherit;font-weight:700;padding:.9rem;border:0;border-radius:.75rem;background:#7a4b25;color:#fff;cursor:pointer}" +
    "dl{display:grid;grid-template-columns:auto 1fr;gap:.3rem 1rem;margin:1.25rem 0 0}dt{color:#7d6a5a}dd{margin:0;font-weight:600}" +
    "ul{margin:.25rem 0 0;padding-left:1.2rem}.nota{color:#7d6a5a;font-size:.85rem;margin-top:1rem}" +
    "</style></head><body><main><h1>Bookafé · Conferência do Pix</h1>" + corpo + "</main></body></html>";
  return new Response(doc, { status: status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}
