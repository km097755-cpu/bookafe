// =====================================================================
// Bookafé · Pix automático
// Servidor pequeno (Cloudflare Worker) que fala com o Mercado Pago:
//   POST /pix          cria a cobrança Pix do pedido e devolve o QR
//   GET  /pix/:id?t=   diz se aquele Pix já foi pago (o cardápio pergunta sozinho)
//   GET  /p/:id?t=     página de conferência para a equipe (PAGO / AGUARDANDO / JÁ USADO)
//   POST /p/:id/preparar?t=   botão "Vou preparar": marca o Pix como usado (KV CONFERIDOS)
//   GET  /equipe?k=&dia=      pedidos preparados no dia, para a equipe (chave EQUIPE_CHAVE)
//   POST /equipe/aviso-teste?k=   manda uma mensagem de teste no WhatsApp do dono
//   Cron a cada 5 min (wrangler.toml): avisa no WhatsApp os Pix pagos e não preparados
// Os segredos ficam no Cloudflare, nunca no cardápio. Passo a passo: README.md
// =====================================================================

const MP = "https://api.mercadopago.com";
const MAX_ITENS = 50;
const HORAS_ANTIGO = 6;  // Pix pago há mais que isso ganha alerta de "pagamento antigo"
const DIAS_MARCA = 400;  // por quanto tempo o KV lembra que um Pix já foi usado
const MIN_ATUALIZA = 5;  // /equipe se atualiza sozinha a cada 5 min (o KV grátis tem 1.000 list() por dia)
const MIN_RECENTE = 15;  // Pix pago há menos que isso e ainda não preparado: amarelo, não vermelho
const HORAS_VIGIA = 6;    // o cron olha os Pix pagos nas últimas 6 horas
const MAX_NO_AVISO = 10;  // pedidos listados por mensagem de WhatsApp
const COOKIE_NOME = "bkf_equipe"; // o celular da equipe lembra quem é (só o nome)

class Erro extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

export default {
  // Cron Trigger (wrangler.toml): vigia os Pix pagos e não preparados
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(vigiar(env).catch(function (e) { console.error("vigia", e); }));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const conferir = url.pathname.match(/^\/p\/(\d+)$/);
    if (req.method === "GET" && conferir) return pagina(conferir[1], url.searchParams.get("t"), env, nomeLembrado(req));
    const prep = url.pathname.match(/^\/p\/(\d+)\/preparar$/);
    if (req.method === "POST" && prep) return preparar(req, prep[1], url.searchParams.get("t"), env);
    if (req.method === "GET" && url.pathname === "/equipe") return equipe(url, env);
    if (req.method === "POST" && url.pathname === "/equipe/aviso-teste") return avisoTeste(url, env);

    try {
      if (req.method === "POST" && url.pathname === "/pix") return json(await criar(req, url, env), 201, cors);
      const st = url.pathname.match(/^\/pix\/(\d+)$/);
      if (req.method === "GET" && st) return json(await status(st[1], url.searchParams.get("t"), env), 200, cors);
      if (req.method === "GET" && url.pathname === "/") return json({ ok: true, servico: "Bookafé · Pix automático" }, 200, cors);
      return json({ erro: "Endereço não encontrado." }, 404, cors);
    } catch (e) {
      if (e instanceof Erro) return json({ erro: e.message }, e.status, cors);
      console.error(e);
      return json({ erro: "Falha interna no servidor do Pix." }, 502, cors);
    }
  }
};

// ---------- criar a cobrança ----------
async function criar(req, url, env) {
  exigeConfig(env);
  let b;
  try { b = await req.json(); } catch (e) { throw new Erro(400, "Pedido em formato inválido."); }

  const pedido = String((b && b.pedido) || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25);
  if (!pedido) throw new Erro(400, "Falta o código do pedido.");

  const itens = Array.isArray(b.itens) ? b.itens : [];
  if (!itens.length || itens.length > MAX_ITENS) throw new Erro(400, "Lista de itens inválida.");
  let total = 0;
  const linhas = itens.map(function (it) {
    const q = Number(it && it.q), c = Number(it && it.cents);
    if (!Number.isInteger(q) || q < 1 || q > 99 || !Number.isInteger(c) || c < 1 || c > 100000) throw new Erro(400, "Item inválido no pedido.");
    total += q * c;
    return q + "x " + texto(it.nome, 60) + " (" + reais(c) + ")";
  });
  if (Number(b.total_cents) !== total) throw new Erro(400, "O total não confere com os itens.");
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
async function pagina(id, t, env, lembrado) {
  try {
    exigeConfig(env);
    if (!(await confere(id, t, env))) return html(404, "Link inválido", '<div class="box ruim"><b>Link inválido</b><span>Este link de conferência não é do Bookafé ou foi alterado. Não prepare o pedido.</span></div>');
    const p = await mp(env, "/v1/payments/" + id);
    const md = p.metadata || {};
    const valor = reais(Math.round(Number(p.transaction_amount) * 100));
    let box, refresh = false;
    if (p.status === "approved") {
      const usado = await marcaDe(id, env);
      if (usado) {
        box = '<div class="box espera"><b>JÁ USADO ⚠️</b><span>Este Pix de ' + valor + " foi marcado como preparado " +
          (usado.quem ? "por <strong>" + esc(usado.quem) + "</strong> " : "") + "em " + quando(usado.em) + ". Não prepare de novo. Se este pedido é novo, o link pode ser de um pedido antigo: confira o nº do pedido abaixo.</span></div>";
      } else {
        box = '<div class="box ok"><b>PAGO ✅</b><span>' + valor + " recebido em " + quando(p.date_approved) + "</span></div>";
        const horas = (Date.now() - new Date(p.date_approved).getTime()) / 3600000;
        if (horas > HORAS_ANTIGO) {
          box += '<div class="box espera alerta"><b>⚠️ Pago há mais de ' + HORAS_ANTIGO + " horas</b><span>Confira se este pagamento é mesmo deste pedido (nº e itens abaixo).</span></div>";
        }
        box += env.CONFERIDOS
          ? '<form method="post" action="/p/' + esc(id) + "/preparar?t=" + esc(t) + '">' +
            '<label for="nome">Seu nome</label><input id="nome" name="nome" required maxlength="30" autocomplete="name" value="' + esc(lembrado || "") + '">' +
            "<button>🍳 Vou preparar este pedido</button></form>" +
            '<p class="nota">Toque só na hora de preparar. Depois disso, este link passa a mostrar JÁ USADO para quem abrir de novo.</p>'
          : '<p class="nota">Aviso de link reaproveitado desligado: falta ligar o KV CONFERIDOS (veja o README).</p>';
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
    const msg = e instanceof Erro ? e.message : "Falha ao consultar o Mercado Pago.";
    if (!(e instanceof Erro)) console.error(e);
    return html(502, "Erro", '<div class="box ruim"><b>Não deu para conferir agora</b><span>' + esc(msg) + " Tente de novo em instantes ou confira no app do Mercado Pago.</span></div>", true);
  }
}

// ---------- "Vou preparar": marca o Pix como usado ----------
// É um botão (POST) de propósito: a prévia de link do WhatsApp abre a página (GET)
// sozinha, e não pode gastar o link antes de a equipe ver.
async function preparar(req, id, t, env) {
  try {
    exigeConfig(env);
    if (!(await confere(id, t, env))) return html(404, "Link inválido", '<div class="box ruim"><b>Link inválido</b><span>Este link de conferência não é do Bookafé ou foi alterado. Não prepare o pedido.</span></div>');
    if (!env.CONFERIDOS) return html(501, "Aviso desligado", '<div class="box espera"><b>Aviso desligado</b><span>Falta ligar o KV CONFERIDOS no servidor (veja o README). Confira o nº do pedido antes de preparar.</span></div>');
    const volta = "/p/" + id + "?t=" + encodeURIComponent(t);
    let nome = "";
    try { nome = texto((await req.formData()).get("nome"), 30); } catch (e) { nome = ""; }
    if (!nome) return html(400, "Falta o nome", '<div class="box espera"><b>Escreva seu nome</b><span>Para marcar quem vai preparar, escreva seu nome antes de tocar no botão.</span></div><p><a href="' + esc(volta) + '">← Voltar ao pedido</a></p>');
    const p = await mp(env, "/v1/payments/" + id);
    if (p.status !== "approved") return html(409, "Ainda não pago", '<div class="box ruim"><b>Ainda não pago</b><span>Este Pix ainda não foi pago. Não prepare antes de receber.</span></div>');
    if (!(await marcaDe(id, env))) {
      const em = new Date().toISOString(), ttl = DIAS_MARCA * 86400, md = p.metadata || {};
      await env.CONFERIDOS.put("prep:" + id, JSON.stringify({ em: em, quem: nome }), { expirationTtl: ttl });
      // índice do dia para a página /equipe: tudo vai no metadata, então 1 list() lê o dia inteiro
      await env.CONFERIDOS.put("dia:" + diaSP(new Date(em)) + ":" + id, "1", {
        expirationTtl: ttl,
        metadata: { em: em, quem: nome, pedido: texto(md.pedido || p.external_reference, 25), cliente: texto(md.quem, 40), cents: Math.round(Number(p.transaction_amount) * 100) }
      });
    }
    return new Response(null, { status: 303, headers: {
      Location: volta,
      "Cache-Control": "no-store",
      "Set-Cookie": COOKIE_NOME + "=" + encodeURIComponent(nome) + "; Path=/p; Max-Age=31536000; SameSite=Lax; Secure"
    } });
  } catch (e) {
    const msg = e instanceof Erro ? e.message : "Falha ao consultar o Mercado Pago.";
    if (!(e instanceof Erro)) console.error(e);
    return html(502, "Erro", '<div class="box ruim"><b>Não deu para marcar agora</b><span>' + esc(msg) + " Tente de novo em instantes.</span></div>");
  }
}
// quando e por quem este Pix foi marcado como preparado: { em, quem } (ou null)
async function marcaDe(id, env) {
  if (!env.CONFERIDOS) return null;
  const v = await env.CONFERIDOS.get("prep:" + id);
  if (!v) return null;
  try {
    const m = JSON.parse(v);
    return m && m.em ? { em: m.em, quem: texto(m.quem, 30) } : null;
  } catch (e) { return null; }
}
// o nome que este celular da equipe já usou (cookie), para vir preenchido
function nomeLembrado(req) {
  const ck = req.headers.get("Cookie") || "";
  const m = ck.match(new RegExp("(?:^|;\\s*)" + COOKIE_NOME + "=([^;]*)"));
  if (!m) return "";
  try { return texto(decodeURIComponent(m[1]), 30); } catch (e) { return ""; }
}

// ---------- /equipe: pedidos preparados no dia ----------
async function equipe(url, env) {
  const cab = "Bookafé · Pedidos do dia";
  try { return await equipeDia(url, env, cab); } catch (e) {
    console.error(e);
    return html(502, "Erro", '<div class="box ruim"><b>Não deu para carregar agora</b><span>Tente de novo em alguns minutos. Se repetir o dia todo, pode ser o limite diário grátis do Cloudflare KV (veja o README).</span></div>', false, cab);
  }
}
async function equipeDia(url, env, cab) {
  if (!env.EQUIPE_CHAVE) return html(501, "Página da equipe desligada", '<div class="box espera"><b>Desligada</b><span>Falta cadastrar a chave EQUIPE_CHAVE no servidor (veja o README).</span></div>', false, cab);
  const k = url.searchParams.get("k") || "";
  if (!iguais(k, env.EQUIPE_CHAVE)) return html(403, "Chave inválida", '<div class="box ruim"><b>Chave inválida</b><span>Use o atalho da equipe com a chave certa.</span></div>', false, cab);
  if (!env.CONFERIDOS) return html(501, "Página da equipe desligada", '<div class="box espera"><b>Desligada</b><span>Falta ligar o KV CONFERIDOS no servidor (veja o README).</span></div>', false, cab);

  const hoje = diaSP(new Date());
  let dia = url.searchParams.get("dia") || hoje;
  if (!diaValido(dia)) dia = hoje;

  const lista = [];
  let cursor;
  do {
    const r = await env.CONFERIDOS.list({ prefix: "dia:" + dia + ":", cursor: cursor });
    for (const item of r.keys) if (item.metadata) lista.push(Object.assign({ id: item.name.split(":").pop() }, item.metadata));
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  lista.sort(function (a, b) { return String(b.em).localeCompare(String(a.em)); });

  const total = lista.reduce(function (t, x) { return t + (Number(x.cents) || 0); }, 0);
  const porPessoa = {};
  lista.forEach(function (x) { const q = texto(x.quem, 30) || "—"; porPessoa[q] = (porPessoa[q] || 0) + 1; });
  const pessoas = Object.keys(porPessoa).sort(function (a, b) { return porPessoa[b] - porPessoa[a] || a.localeCompare(b); })
    .map(function (q) { return esc(q) + ": " + porPessoa[q]; }).join(" · ");

  const linhas = [];
  for (const x of lista) {
    const id = String(x.id).replace(/\D/g, "");
    linhas.push('<li><a href="' + esc("/p/" + id + "?t=" + (await assina(id, env))) + '"><span class="hora">' + hora(x.em) + "</span>" +
      "<span><b>" + esc(texto(x.pedido, 25) || "—") + "</b><span class=\"cli\">" + esc(texto(x.cliente, 40) || "—") + "</span><small>por " + esc(texto(x.quem, 30) || "—") + "</small></span>" +
      '<span class="valor">' + reais(Number(x.cents) || 0) + "</span></a></li>");
  }
  // pagos no Mercado Pago x preparados: quem pagou e ninguém tocou em "Vou preparar"?
  let pagos = null;
  try { pagos = await pagosDoDia(dia, env); } catch (e) { console.error(e); }
  let blocoPagos;
  if (!pagos) {
    blocoPagos = '<div class="box espera alerta"><b>⚠️ Não deu para buscar os Pix pagos no Mercado Pago agora</b><span>A lista de preparados abaixo está certa; confira os pagos no app do Mercado Pago.</span></div>';
  } else {
    const vermelhos = [], recentes = [];
    for (const p of pagos) {
      if (await marcaDe(p.id, env)) continue;
      const min = (Date.now() - Date.parse(p.em)) / 60000;
      (min < MIN_RECENTE ? recentes : vermelhos).push(p);
    }
    const item = async function (p, extra) {
      return '<li><a href="' + esc("/p/" + p.id + "?t=" + (await assina(p.id, env))) + '"><span class="hora">' + hora(p.em) + "</span>" +
        "<span><b>" + esc(p.pedido || "—") + '</b><span class="cli">' + esc(p.cliente || "—") + "</span><small>" + extra + "</small></span>" +
        '<span class="valor">' + reais(p.cents) + "</span></a></li>";
    };
    const nv = vermelhos.length, linhasV = [], linhasR = [];
    for (const p of vermelhos) linhasV.push(await item(p, "pago às " + hora(p.em) + " · ninguém marcou “Vou preparar”"));
    for (const p of recentes) linhasR.push(await item(p, "acabou de pagar (" + hora(p.em) + ")"));
    const recebido = pagos.reduce(function (t, p) { return t + p.cents; }, 0);
    blocoPagos =
      (nv ? '<div class="box ruim"><b>⚠️ ' + nv + (nv === 1 ? " pago e não preparado" : " pagos e não preparados") + "</b>" +
            "<span>Toque para conferir: o cliente pagou e ninguém tocou em “Vou preparar”.</span></div>" +
            '<ul class="dia faltam">' + linhasV.join("") + "</ul>"
          : '<p class="nota tudo-ok">✅ Todos os Pix pagos ' + (recentes.length ? "há mais de " + MIN_RECENTE + " min" : "neste dia") + " foram preparados.</p>") +
      (recentes.length ? '<ul class="dia recente">' + linhasR.join("") + "</ul>" : "") +
      '<p class="nota">Recebido no Mercado Pago: ' + pagos.length + " Pix · " + reais(recebido) + "</p>";
  }
  const ir = function (d) { return esc("/equipe?k=" + encodeURIComponent(k) + "&dia=" + d); };
  const nav = '<nav><a href="' + ir(somaDia(dia, -1)) + '">← dia anterior</a>' +
    (dia < hoje ? '<a href="' + ir(somaDia(dia, 1)) + '">próximo dia →</a>' : "") + "</nav>";
  const n = lista.length;
  const corpo = "<h2>" + (dia === hoje ? "Hoje, " : "") + dia.slice(8, 10) + "/" + dia.slice(5, 7) + "</h2>" +
    blocoPagos + "<h2>Preparados</h2>" +
    '<div class="box ok resumo"><b>' + n + (n === 1 ? " pedido" : " pedidos") + " · " + reais(total) + "</b>" +
    (pessoas ? "<span>" + pessoas + "</span>" : "") + "</div>" +
    (n ? '<ul class="dia">' + linhas.join("") + "</ul>" : '<p class="nota">Nenhum pedido preparado neste dia.</p>') + nav +
    (avisoLigado(env)
      ? '<p class="nota">📲 Aviso no WhatsApp: ligado (final ' + esc(String(env.AVISO_WHATSAPP_FONE).replace(/\D/g, "").slice(-4)) + "). " +
        "Quando um Pix pago passar de " + MIN_RECENTE + " min sem ninguém preparar, chega uma mensagem.</p>" +
        '<form method="post" action="' + esc("/equipe/aviso-teste?k=" + encodeURIComponent(k)) + '"><button class="sec">Enviar aviso de teste</button></form>'
      : '<p class="nota">📲 Aviso no WhatsApp: desligado (veja o README para ligar).</p>') +
    '<p class="nota">Só entram aqui os pedidos marcados no botão "Vou preparar". Toque num pedido para abrir a conferência.' +
    (dia === hoje ? " Esta página atualiza sozinha a cada " + MIN_ATUALIZA + " minutos; puxe para baixo para ver na hora." : "") + "</p>";
  return html(200, "Pedidos " + dia, corpo, dia === hoje ? MIN_ATUALIZA * 60 : false, cab);
}
// ---------- aviso no WhatsApp (CallMeBot: manda só para o WhatsApp do dono) ----------
function avisoLigado(env) { return !!(env.AVISO_WHATSAPP_FONE && env.AVISO_WHATSAPP_APIKEY); }
// troque só esta função para usar outro jeito de mandar (ex.: WhatsApp Cloud API da Meta)
async function enviaWhats(env, texto) {
  const q = new URLSearchParams({ phone: env.AVISO_WHATSAPP_FONE, text: texto, apikey: env.AVISO_WHATSAPP_APIKEY });
  try {
    const r = await fetch("https://api.callmebot.com/whatsapp.php?" + q.toString());
    if (!r.ok) console.error("WhatsApp (CallMeBot)", r.status);
    return r.ok;
  } catch (e) {
    console.error("WhatsApp (CallMeBot)", e);
    return false;
  }
}
// a cada 5 min: Pix pagos há 15+ min, sem "Vou preparar" e ainda não avisados
async function vigiar(env) {
  if (!avisoLigado(env) || !env.CONFERIDOS || !env.MP_ACCESS_TOKEN) return;
  const agora = Date.now();
  const pagos = await pagosEntre(isoSP(agora - HORAS_VIGIA * 3600000), isoSP(agora), env);
  const novos = [];
  for (const p of pagos) {
    if ((agora - Date.parse(p.em)) / 60000 < MIN_RECENTE) continue;
    if (await marcaDe(p.id, env)) continue;
    if (await env.CONFERIDOS.get("aviso:" + p.id)) continue;
    novos.push(p);
  }
  if (!novos.length) return;
  novos.sort(function (a, b) { return String(a.em).localeCompare(String(b.em)); });
  const n = novos.length;
  // só nº do pedido, valor e hora: nada de nome do cliente nem links (a mensagem passa por um serviço de terceiros)
  const linhas = novos.slice(0, MAX_NO_AVISO).map(function (p) { return "• " + (p.pedido || "—") + " · " + reais(p.cents) + " · pago às " + hora(p.em); });
  const texto = "⚠️ " + (env.LOJA_NOME || "Bookafé") + ": " + n + (n === 1 ? " Pix pago e não preparado" : " Pix pagos e não preparados") + "\n" +
    linhas.join("\n") + (n > MAX_NO_AVISO ? "\n…e mais " + (n - MAX_NO_AVISO) + "." : "") +
    "\nAbra a página da equipe para conferir.";
  if (!(await enviaWhats(env, texto))) return; // não marca: tenta de novo na próxima rodada
  for (const p of novos) await env.CONFERIDOS.put("aviso:" + p.id, "1", { expirationTtl: 2 * 86400 });
}
async function avisoTeste(url, env) {
  const cab = "Bookafé · Pedidos do dia";
  const k = url.searchParams.get("k") || "";
  if (!env.EQUIPE_CHAVE || !iguais(k, env.EQUIPE_CHAVE)) return html(403, "Chave inválida", '<div class="box ruim"><b>Chave inválida</b><span>Use o atalho da equipe com a chave certa.</span></div>', false, cab);
  const volta = '<p><a href="' + esc("/equipe?k=" + encodeURIComponent(k)) + '">← Voltar aos pedidos do dia</a></p>';
  if (!avisoLigado(env)) return html(501, "Aviso desligado", '<div class="box espera"><b>Aviso desligado</b><span>Falta cadastrar AVISO_WHATSAPP_FONE e AVISO_WHATSAPP_APIKEY (veja o README).</span></div>' + volta, false, cab);
  const ok = await enviaWhats(env, "✅ " + (env.LOJA_NOME || "Bookafé") + ": teste do aviso de Pix pago e não preparado. Se chegou, está funcionando.");
  return ok
    ? html(200, "Teste enviado", '<div class="box ok"><b>Mensagem de teste enviada</b><span>Confira o WhatsApp em até 1 minuto.</span></div>' + volta, false, cab)
    : html(502, "Falhou", '<div class="box ruim"><b>Não deu para enviar</b><span>Confira o número e a apikey do CallMeBot (veja o README) e tente de novo.</span></div>' + volta, false, cab);
}
// horário de Brasília (UTC-3) no formato que o Mercado Pago aceita
function isoSP(ms) { return new Date(ms - 3 * 3600000).toISOString().replace("Z", "-03:00"); }

// Pix do cardápio aprovados no dia (horário de Brasília), direto do Mercado Pago
async function pagosDoDia(dia, env) {
  return pagosEntre(dia + "T00:00:00.000-03:00", dia + "T23:59:59.999-03:00", env);
}
async function pagosEntre(inicio, fim, env) {
  const loja = (env.LOJA_NOME || "Bookafé") + " · Pedido ";
  const achados = new Map();
  let offset = 0;
  for (let pagina = 0; pagina < 20; pagina++) {
    const q = new URLSearchParams({
      sort: "date_approved", criteria: "desc", range: "date_approved", status: "approved",
      begin_date: inicio, end_date: fim,
      limit: "100", offset: String(offset)
    });
    const r = await mp(env, "/v1/payments/search?" + q.toString());
    const res = Array.isArray(r.results) ? r.results : [];
    for (const p of res) {
      const md = p.metadata || {};
      // só os Pix que este servidor criou (ignora maquininha, link de pagamento etc.)
      const doCardapio = p.payment_method_id === "pix" && (md.pedido || String(p.description || "").indexOf(loja) === 0);
      if (!doCardapio || p.status !== "approved") continue;
      achados.set(String(p.id), {
        id: String(p.id).replace(/\D/g, ""), em: p.date_approved,
        pedido: texto(md.pedido || p.external_reference, 25), cliente: texto(md.quem, 40),
        cents: Math.round(Number(p.transaction_amount) * 100) || 0
      });
    }
    offset += res.length;
    const total = Number(r.paging && r.paging.total);
    if (!res.length || !(offset < total)) break;
  }
  return [...achados.values()].sort(function (a, b) { return String(b.em).localeCompare(String(a.em)); });
}
// data de hoje no horário de Brasília, no formato AAAA-MM-DD
function diaSP(d) { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d); }
function diaValido(dia) {
  if (!/^\d{4}-\d\d-\d\d$/.test(dia)) return false;
  const d = new Date(dia + "T12:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === dia; // recusa 2026-13-45 e 2026-02-31
}
function somaDia(dia, n) { return new Date(Date.parse(dia + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10); }
function hora(iso) {
  const d = new Date(iso);
  return isNaN(d) ? "—" : new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(d);
}

const NOMES = { rejected: "recusado", cancelled: "cancelado ou expirado", refunded: "devolvido", charged_back: "contestado", in_mediation: "em disputa" };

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
async function chave(env) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(env.LINK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
async function assina(id, env) {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await chave(env), new TextEncoder().encode("pix:" + id)));
  let s = "";
  for (let i = 0; i < 12; i++) s += String.fromCharCode(sig[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function confere(id, t, env) {
  if (!t) return false;
  return iguais(t, await assina(id, env));
}
// compara sem vazar pelo tempo de resposta quantas letras acertou
function iguais(a, b) {
  a = String(a); b = String(b);
  if (!a || a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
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
function html(status, titulo, corpo, refresh, cabecalho) {
  const doc = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    (refresh ? '<meta http-equiv="refresh" content="' + (refresh === true ? 5 : refresh) + '">' : "") +
    '<meta name="robots" content="noindex"><title>' + esc(titulo) + " · Bookafé</title><style>" +
    "body{margin:0;font:17px/1.5 system-ui,sans-serif;background:#faf6f0;color:#2b1d12}main{max-width:32rem;margin:auto;padding:1.25rem}" +
    "h1{font-size:1.1rem;margin:0 0 1rem;color:#7a4b25}h2{font-size:1rem;margin:1.25rem 0 .25rem}" +
    ".box{display:grid;gap:.25rem;padding:1.1rem;border-radius:1rem;text-align:center}.box b{font-size:2rem}" +
    ".ok{background:#dff3d8;color:#1d5a12}.espera{background:#fff1c2;color:#6b4e00}.ruim{background:#fde0da;color:#8a1f0b}" +
    "dl{display:grid;grid-template-columns:auto 1fr;gap:.3rem 1rem;margin:1.25rem 0 0}dt{color:#7d6a5a}dd{margin:0;font-weight:600}" +
    "ul{margin:.25rem 0 0;padding-left:1.2rem}.nota{color:#7d6a5a;font-size:.85rem;margin-top:1.5rem}" +
    ".alerta{margin-top:.75rem}.alerta b{font-size:1.15rem}" +
    "form{margin:1rem 0 0;display:grid;gap:.4rem}label{font-weight:600;color:#7a4b25}" +
    "input{font:inherit;padding:.8rem;border:2px solid #d9c6b3;border-radius:.8rem;background:#fff}" +
    "button{width:100%;font:inherit;font-weight:700;padding:1rem;border:0;border-radius:1rem;background:#7a4b25;color:#fff;cursor:pointer}" +
    ".sec{background:#fff;color:#7a4b25;border:2px solid #7a4b25;padding:.7rem}" +
    ".dia{list-style:none;padding:0;margin:1rem 0 0;display:grid;gap:.5rem}.dia a{display:grid;grid-template-columns:auto 1fr auto;gap:.75rem;align-items:center;padding:.75rem;border-radius:.8rem;background:#fff;color:inherit;text-decoration:none;border:1px solid #eadccd}" +
    ".faltam a{border:2px solid #e0846f;background:#fff5f2}.faltam small{color:#8a1f0b!important;font-weight:600}.recente a{border:2px solid #e8c66a;background:#fffaf0}.tudo-ok{color:#1d5a12;font-weight:600}" +
    ".dia small,.dia .cli{display:block}.dia small{color:#7d6a5a}.resumo b{font-size:1.5rem}.valor,.resumo b{white-space:nowrap}" +
    ".hora{font-weight:700;color:#7a4b25}.valor{font-weight:700}" +
    "nav{display:flex;justify-content:space-between;margin-top:1rem}nav a{color:#7a4b25;font-weight:600}" +
    "</style></head><body><main><h1>" + esc(cabecalho || "Bookafé · Conferência do Pix") + "</h1>" + corpo + "</main></body></html>";
  return new Response(doc, { status: status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" } });
}
