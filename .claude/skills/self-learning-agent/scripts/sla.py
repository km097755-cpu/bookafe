#!/usr/bin/env python3
"""self-learning-agent: lê as sessões do Claude Code no SEU computador e aponta
o que se repete (candidatas a skill), o que você corrigiu (candidatas a memória)
e o que na memória pode estar velho ou errado.

Só usa a biblioteca padrão do Python. Não acessa a internet. Não apaga nada.
Só grava na pasta ~/.claude/self-learning/ (relatório e estado).

Uso:
  python sla.py minerar  [--dias 30] [--min 3] [--pasta CAMINHO]
  python sla.py memoria  [--arquivo ~/.claude/CLAUDE.md] [--validade 60]
  python sla.py testar   CAMINHO_DA_SKILL
  python sla.py rejeitar "CHAVE"      (não sugerir mais esse padrão)
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:  # acentos no terminal do Windows
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

HOME = Path.home()
CLAUDE = HOME / ".claude"
BASE = CLAUDE / "self-learning"
ESTADO = BASE / "estado.json"
INICIO = "<!-- self-learning:inicio -->"
FIM = "<!-- self-learning:fim -->"

STOP = set("""
a o e de da do das dos em no na nos nas um uma uns umas para pra pro por com sem que
se me te lhe eu voce vc isso isto esse essa este esta ele ela eles elas meu minha seu sua
mais menos muito bem ja so tambem como qual quais quando onde porque pq sobre ate entao
ai la aqui ou mas nao sim ok tudo todo toda faz fazer favor pode poderia quero queria
preciso agora hoje vou vamos ser ter tem foi era esta estao sao the and for with this that
you your can please what how claude
""".split())

CORRECAO = re.compile(
    r"^(nao[ ,]|errado|esta errado|ta errado|de novo|ja falei|ja disse|eu disse|"
    r"prefiro|lembra|lembre|para de|pare de|evite|nunca|sempre)"
    r"|a partir de agora|da proxima vez|toda vez que|nunca mais|sempre que|"
    r"nao e assim|nao era isso|nao foi isso que|nao gostei|eu prefiro"
)

SEGREDO = re.compile(
    r"(sk-[A-Za-z0-9_\-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|"
    r"xox[abpr]-[A-Za-z0-9\-]{10,}|eyJ[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]+|"
    r"(?i:(senha|password|token|api[_-]?key|secret)\s*[:=]\s*\S+)|"
    r"[\w.+-]+@[\w-]+\.[\w.]+|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b)"
)
TAGS_LIXO = re.compile(r"<(system-reminder|local-command-stdout|local-command-stderr)>.*?</\1>", re.S)


# ---------------------------------------------------------------- utilidades
def normalizar(txt: str) -> str:
    txt = unicodedata.normalize("NFKD", txt.lower())
    return "".join(c for c in txt if not unicodedata.combining(c))


def termos(txt: str) -> set[str]:
    """Palavras com significado, cortadas em 5 letras (criar/criei/criação ~ cria/crie)."""
    out = set()
    for p in re.findall(r"[a-z0-9]+", normalizar(txt)):
        if len(p) >= 3 and p not in STOP and not p.isdigit():
            out.add(p[:5])
    return out


def jaccard(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def parecido(a: set, b: set) -> float:
    """Mesmo pedido com assunto trocado ("thumbnail sobre café" / "thumbnail sobre bolo")."""
    comum = len(a & b)
    if comum >= 3 and comum / min(len(a), len(b)) >= 0.5:
        return max(jaccard(a, b), 0.5)
    return jaccard(a, b)


def ocultar(txt: str, n: int = 240) -> str:
    txt = SEGREDO.sub("[oculto]", " ".join(txt.split()))
    return txt if len(txt) <= n else txt[: n - 1] + "…"


def data(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None


def carregar_estado() -> dict:
    try:
        return json.loads(ESTADO.read_text(encoding="utf-8"))
    except Exception:
        return {"rejeitados": [], "ultima_execucao": None}


def salvar_estado(est: dict) -> None:
    BASE.mkdir(parents=True, exist_ok=True)
    ESTADO.write_text(json.dumps(est, ensure_ascii=False, indent=2), encoding="utf-8")


# ---------------------------------------------------------- leitura de sessões
def texto_do_usuario(msg) -> tuple[str, str | None]:
    """Devolve (texto digitado, comando /barra) de uma mensagem do usuário."""
    c = msg.get("content") if isinstance(msg, dict) else None
    if isinstance(c, list):
        if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in c):
            return "", None
        c = "\n".join(b.get("text", "") for b in c if isinstance(b, dict) and b.get("type") == "text")
    if not isinstance(c, str):
        return "", None
    cmd = re.search(r"<command-name>\s*/?([^<\s]+)\s*</command-name>", c)
    args = re.search(r"<command-args>(.*?)</command-args>", c, re.S)
    if cmd:
        return (args.group(1).strip() if args else ""), cmd.group(1)
    c = TAGS_LIXO.sub("", c).strip()
    if c.startswith(("Caveat:", "[Request interrupted", "<command-message>")):
        return "", None
    m = re.match(r"/([a-z0-9][\w:-]*)\b", c)
    return c, (m.group(1) if m else None)


def ler_sessoes(pasta: Path, dias: int):
    limite = datetime.now(timezone.utc) - timedelta(days=dias)
    pedidos, comandos, ferramentas, skills_usadas = [], Counter(), Counter(), Counter()
    sessoes = 0
    for arq in sorted(pasta.rglob("*.jsonl")):
        if "subagents" in arq.parts:
            continue
        contou = False
        with arq.open(encoding="utf-8", errors="replace") as f:
            for n, linha in enumerate(f, 1):
                try:
                    d = json.loads(linha)
                except ValueError:
                    continue
                quando = data(d.get("timestamp"))
                if quando and quando < limite:
                    continue
                if d.get("isSidechain") or d.get("isMeta"):
                    continue
                tipo, msg = d.get("type"), d.get("message") or {}
                if tipo == "user":
                    txt, cmd = texto_do_usuario(msg)
                    if cmd:
                        comandos[cmd] += 1
                    if txt:
                        contou = True
                        pedidos.append({
                            "texto": txt, "termos": termos(txt), "sessao": arq.stem[:8],
                            "projeto": arq.parent.name, "arquivo": str(arq), "linha": n,
                            "data": quando.date().isoformat() if quando else "?",
                        })
                elif tipo == "assistant" and isinstance(msg.get("content"), list):
                    for b in msg["content"]:
                        if isinstance(b, dict) and b.get("type") == "tool_use":
                            nome, inp = b.get("name", "?"), b.get("input") or {}
                            ferramentas[nome] += 1
                            if nome == "Skill" and inp.get("skill"):
                                skills_usadas[inp["skill"]] += 1
                            if nome == "Bash" and isinstance(inp.get("command"), str):
                                prog = inp["command"].strip().split()
                                if prog:
                                    ferramentas["bash:" + Path(prog[0]).name] += 1
        sessoes += contou
    return pedidos, comandos, ferramentas, skills_usadas, sessoes


def skills_instaladas(extras: list[str]) -> list[dict]:
    raizes = [CLAUDE / "skills", CLAUDE / "plugins", Path.cwd() / ".claude" / "skills"]
    raizes += [Path(e).expanduser() for e in extras]
    vistas, out = set(), []
    for r in raizes:
        if not r.exists():
            continue
        for sk in r.rglob("SKILL.md"):
            fm = frontmatter(sk.read_text(encoding="utf-8", errors="replace"))
            nome = fm.get("name") or sk.parent.name
            if nome in vistas:
                continue
            vistas.add(nome)
            out.append({"nome": nome, "descricao": fm.get("description", ""), "caminho": str(sk.parent),
                        "termos": termos(nome.replace("-", " ") + " " + fm.get("description", ""))})
    return out


def frontmatter(txt: str) -> dict:
    m = re.match(r"^---\s*\n(.*?)\n---", txt, re.S)
    out = {}
    if m:
        for linha in m.group(1).splitlines():
            if ":" in linha and not linha.startswith(" "):
                k, v = linha.split(":", 1)
                out[k.strip()] = v.strip().strip("\"'")
    return out


# ------------------------------------------------------------------- minerar
def agrupar(pedidos: list[dict], corte: float = 0.4) -> list[list[dict]]:
    grupos: list[list[dict]] = []
    for p in pedidos:
        if len(p["termos"]) < 2:
            continue
        melhor, nota = None, corte
        for g in grupos:
            s = max(parecido(p["termos"], q["termos"]) for q in g[:6])
            if s >= nota:
                melhor, nota = g, s
        (melhor.append(p) if melhor is not None else grupos.append([p]))
    return grupos


def chave(grupo: list[dict]) -> str:
    cont = Counter(t for p in grupo for t in p["termos"])
    return " ".join(sorted(t for t, _ in cont.most_common(4)))


def cmd_minerar(a) -> int:
    pasta = Path(a.pasta).expanduser()
    if not pasta.exists():
        print(f"Não achei sessões em {pasta}. Use --pasta com o caminho certo.")
        return 1
    est = carregar_estado()
    pedidos, comandos, ferramentas, skills_usadas, nsess = ler_sessoes(pasta, a.dias)
    instaladas = skills_instaladas(a.skills)

    candidatas = []
    for g in agrupar(pedidos):
        sess = {p["sessao"] for p in g}
        if len(g) < a.min or len(sess) < 2:
            continue
        k = chave(g)
        if k in est["rejeitados"]:
            continue
        foco = set(k.split())
        cobre = max(instaladas, key=lambda s: len(foco & s["termos"]), default=None)
        coberta = cobre["nome"] if cobre and len(foco & cobre["termos"]) >= 3 else None
        datas = sorted(p["data"] for p in g)
        candidatas.append({
            "chave": k, "vezes": len(g), "sessoes": len(sess), "primeira": datas[0], "ultima": datas[-1],
            "ja_coberta_por": coberta,
            "exemplos": [{"texto": ocultar(p["texto"]), "data": p["data"], "arquivo": p["arquivo"], "linha": p["linha"]}
                         for p in g[:5]],
        })
    candidatas.sort(key=lambda c: (c["ja_coberta_por"] is not None, -c["sessoes"], -c["vezes"]))

    correcoes = [{"texto": ocultar(p["texto"], 300), "data": p["data"], "arquivo": p["arquivo"], "linha": p["linha"]}
                 for p in pedidos if CORRECAO.search(normalizar(p["texto"]))]

    nomes_usados = {s.split(":")[-1] for s in skills_usadas} | {c.split(":")[-1] for c in comandos}
    paradas = sorted(s["nome"] for s in instaladas if s["nome"].split(":")[-1] not in nomes_usados)

    rel = {
        "gerado_em": datetime.now().isoformat(timespec="minutes"), "periodo_dias": a.dias,
        "sessoes_lidas": nsess, "pedidos_lidos": len(pedidos),
        "candidatas_a_skill": candidatas, "correcoes_e_preferencias": correcoes[-40:],
        "comandos_barra": comandos.most_common(20), "skills_usadas": skills_usadas.most_common(20),
        "skills_sem_uso_no_periodo": paradas, "ferramentas": ferramentas.most_common(15),
    }
    BASE.mkdir(parents=True, exist_ok=True)
    (BASE / "relatorio.json").write_text(json.dumps(rel, ensure_ascii=False, indent=2), encoding="utf-8")
    (BASE / "relatorio.md").write_text(relatorio_md(rel), encoding="utf-8")
    est["ultima_execucao"] = rel["gerado_em"]
    salvar_estado(est)
    print(relatorio_md(rel))
    print(f"\nRelatório salvo em {BASE / 'relatorio.md'}")
    return 0


def relatorio_md(r: dict) -> str:
    L = [f"# Relatório self-learning ({r['gerado_em']})",
         f"{r['sessoes_lidas']} sessões, {r['pedidos_lidos']} pedidos, últimos {r['periodo_dias']} dias.", "",
         "## Candidatas a skill (pedidos que se repetem)"]
    if not r["candidatas_a_skill"]:
        L.append("Nenhum padrão repetido o bastante ainda.")
    for i, c in enumerate(r["candidatas_a_skill"], 1):
        cob = f" — já coberta por `{c['ja_coberta_por']}`" if c["ja_coberta_por"] else ""
        L.append(f"{i}. **{c['chave']}**: {c['vezes']}x em {c['sessoes']} sessões ({c['primeira']} a {c['ultima']}){cob}")
        for e in c["exemplos"][:3]:
            L.append(f"   - {e['data']}: \"{e['texto']}\"")
    L += ["", "## Correções e preferências (candidatas a memória)"]
    L += [f"- {c['data']}: \"{c['texto']}\"" for c in r["correcoes_e_preferencias"]] or ["Nenhuma."]
    L += ["", "## Uso", "- Comandos /: " + (", ".join(f"{k} ({v})" for k, v in r["comandos_barra"]) or "nenhum"),
          "- Skills usadas: " + (", ".join(f"{k} ({v})" for k, v in r["skills_usadas"]) or "nenhuma"),
          f"- Skills sem uso no período: {len(r['skills_sem_uso_no_periodo'])}"]
    return "\n".join(L) + "\n"


# ------------------------------------------------------------------- memória
FATO = re.compile(r"\(desde (\d{4}-\d{2}-\d{2})(?:, confirmado (\d{4}-\d{2}-\d{2}))?\)")


def cmd_memoria(a) -> int:
    arq = Path(a.arquivo).expanduser()
    txt = arq.read_text(encoding="utf-8") if arq.exists() else ""
    if INICIO not in txt or FIM not in txt:
        print(f"Ainda não há seção de memória em {arq}.\nCrie com:\n\n{INICIO}\n## Memória (self-learning)\n"
              f"- Exemplo de fato (desde {datetime.now().date()})\n{FIM}")
        return 0
    bloco = txt.split(INICIO, 1)[1].split(FIM, 1)[0]
    fatos = [l.strip()[2:] for l in bloco.splitlines() if l.strip().startswith("- ")]
    hoje = datetime.now().date()
    try:
        correcoes = json.loads((BASE / "relatorio.json").read_text(encoding="utf-8"))["correcoes_e_preferencias"]
    except Exception:
        correcoes = []
    problemas, vistos = [], []
    for f in fatos:
        m = FATO.search(f)
        t = termos(FATO.sub("", f))
        if not m:
            problemas.append(("SEM DATA", f, "acrescente (desde AAAA-MM-DD)"))
            ref = None
        else:
            ref = datetime.fromisoformat(m.group(2) or m.group(1)).date()
            idade = (hoje - ref).days
            if idade > a.validade:
                problemas.append(("VENCIDO", f, f"{idade} dias sem confirmar: pergunte ao Kleber se ainda vale"))
        for v in vistos:
            if jaccard(t, v[1]) >= 0.7:
                problemas.append(("DUPLICADO", f, f"parecido com: {v[0]}"))
        vistos.append((f, t))
        for c in correcoes:
            if (ref is None or c["data"] >= ref.isoformat()) and len(t & termos(c["texto"])) >= 2:
                problemas.append(("POSSÍVEL CONTRADIÇÃO", f, f"{c['data']}: \"{c['texto']}\""))
    print(f"{len(fatos)} fatos na memória, {len(problemas)} pontos para revisar.")
    for tipo, f, det in problemas:
        print(f"- [{tipo}] {f}\n    {det}")
    return 0


# -------------------------------------------------------------------- testar
def cmd_testar(a) -> int:
    pasta = Path(a.skill).expanduser().resolve()
    erros, avisos = [], []
    sk = pasta / "SKILL.md"
    if not sk.exists():
        print(f"REPROVADA: não existe {sk}")
        return 1
    txt = sk.read_text(encoding="utf-8")
    fm = frontmatter(txt)
    nome, desc = fm.get("name", ""), fm.get("description", "")
    corpo = re.sub(r"^---.*?\n---", "", txt, count=1, flags=re.S).strip()
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", nome) or len(nome) > 64:
        erros.append(f"name inválido: '{nome}' (use minúsculas-com-hífen, até 64)")
    elif nome != pasta.name:
        erros.append(f"name '{nome}' diferente da pasta '{pasta.name}'")
    if not 40 <= len(desc) <= 1024:
        erros.append(f"description com {len(desc)} caracteres (precisa de 40 a 1024)")
    if not re.search(r"\b(use quando|use when|quando)\b", normalizar(desc)):
        erros.append("description não diz QUANDO usar (comece com 'Use quando ...')")
    if not corpo:
        erros.append("SKILL.md sem instruções")
    elif len(corpo.splitlines()) > 500:
        avisos.append("SKILL.md com mais de 500 linhas: mova detalhes para references/")
    for ref in set(re.findall(r"(?:scripts|references|assets)/[\w./-]+\w", corpo)):
        if not (pasta / ref).exists():
            erros.append(f"cita {ref}, mas o arquivo não existe")

    ev = pasta / "evals.json"
    if not ev.exists():
        erros.append("falta evals.json (testes)")
    else:
        try:
            e = json.loads(ev.read_text(encoding="utf-8"))
        except ValueError as x:
            e = {}
            erros.append(f"evals.json inválido: {x}")
        sim, nao, casos = e.get("deve_acionar", []), e.get("nao_deve_acionar", []), e.get("casos", [])
        if len(sim) < 3:
            erros.append("evals.json: precisa de 3+ frases em deve_acionar")
        if len(nao) < 2:
            erros.append("evals.json: precisa de 2+ frases em nao_deve_acionar")
        if not casos or not all(c.get("pedido") and c.get("criterios") for c in casos):
            erros.append("evals.json: precisa de 1+ caso com 'pedido' e 'criterios'")
        td = termos(nome.replace("-", " ") + " " + desc)
        for f in sim:
            if not termos(f) & td:
                erros.append(f"a description não tem nenhuma palavra de \"{f}\": a skill não seria acionada")
        for f in nao:
            tf = termos(f)
            if tf and len(tf & td) / len(tf) >= 0.6:
                avisos.append(f"\"{f}\" (não deveria acionar) parece demais com a description")
        for c in casos:
            if c.get("resultado") not in ("passou",):
                avisos.append(f"caso ainda não executado/aprovado: \"{ocultar(c.get('pedido', ''), 80)}\"")

    td = termos(nome.replace("-", " ") + " " + desc)
    for s in skills_instaladas(a.skills):
        if Path(s["caminho"]).resolve() == pasta.resolve():
            continue
        if s["nome"].split(":")[-1] == nome:
            erros.append(f"já existe uma skill chamada '{nome}' em {s['caminho']}")
        elif jaccard(td, s["termos"]) >= 0.5:
            erros.append(f"description quase igual à da skill '{s['nome']}': junte ou diferencie")

    for x in erros:
        print(f"ERRO   {x}")
    for x in avisos:
        print(f"AVISO  {x}")
    print("REPROVADA" if erros else ("APROVADA com avisos" if avisos else "APROVADA"))
    return 1 if erros else 0


def cmd_rejeitar(a) -> int:
    est = carregar_estado()
    if a.chave not in est["rejeitados"]:
        est["rejeitados"].append(a.chave)
    salvar_estado(est)
    print(f"Ok, não vou mais sugerir: {a.chave}")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="self-learning-agent (local, sem internet)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("minerar")
    m.add_argument("--pasta", default=str(CLAUDE / "projects"))
    m.add_argument("--dias", type=int, default=30)
    m.add_argument("--min", type=int, default=3)
    m.add_argument("--skills", action="append", default=[])
    m.set_defaults(f=cmd_minerar)
    me = sub.add_parser("memoria")
    me.add_argument("--arquivo", default=str(CLAUDE / "CLAUDE.md"))
    me.add_argument("--validade", type=int, default=60)
    me.set_defaults(f=cmd_memoria)
    t = sub.add_parser("testar")
    t.add_argument("skill")
    t.add_argument("--skills", action="append", default=[])
    t.set_defaults(f=cmd_testar)
    r = sub.add_parser("rejeitar")
    r.add_argument("chave")
    r.set_defaults(f=cmd_rejeitar)
    a = ap.parse_args(argv)
    return a.f(a)


if __name__ == "__main__":
    sys.exit(main())
