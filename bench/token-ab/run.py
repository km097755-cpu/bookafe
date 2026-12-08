#!/usr/bin/env python3
"""Teste A/B de tokens para o Bookafé.

Roda tarefas fixas com `claude -p` em cópias limpas do repositório, variando UMA
configuração por vez, e mede tokens/custo reais (JSON do próprio Claude Code).

  python3 bench/token-ab/run.py run     [--reps 3] [--model sonnet] [--variants A,B,C,D] [--tasks T1,T2]
  python3 bench/token-ab/run.py report  [--file bench/token-ab/results/results.jsonl]
  python3 bench/token-ab/run.py dry                      # mostra a matriz, não gasta nada
"""
import argparse, json, os, random, re, shutil, statistics as st, subprocess, sys, tempfile, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).parent / "results"

# ---------- VARIANTES (cada uma muda um fator em relação à A) ----------
FIVE = {"pdf", "xlsx", "frontend-design", "webapp-testing"}
TERSE = ("Responda no mínimo de palavras possível. Sem preâmbulo, sem recapitular o pedido, "
         "sem explicar o que fez. Faça a tarefa e termine com no máximo 1 linha.")
VARIANTS = {
    "A": dict(desc="Baseline: todas as 26 skills ativas",              skills="all",  append=None),
    "B": dict(desc="Nenhuma skill",                                    skills="none", append=None),
    "C": dict(desc="Saída curta (system prompt 'terse'), 26 skills",   skills="all",  append=TERSE),
    "D": dict(desc="Nenhuma skill + saída curta",                      skills="none", append=TERSE),
    "E": dict(desc="Limpeza real: só as skills de .claude/skills hoje (1: supervisao-supermercado)", skills="lean", append=None),
    "G": dict(desc="5 skills: supervisao + pdf, xlsx, frontend-design, webapp-testing", skills="five", append=None),
}

# ---------- TAREFAS + verificação automática de correção ----------
def _html(d): return (d / "index.html").read_text(encoding="utf-8")
def _item(h, nome):
    m = re.search(r'\{\s*nome:\s*"%s"[^\n]*' % re.escape(nome), h)
    return m.group(0) if m else ""

TASKS = {
 "T1": dict(kind="edit", prompt="Mude o preço do Cappuccino para 11.00 no index.html.",
            check=lambda d, r: "preco: 11.00" in _item(_html(d), "Cappuccino")),
 "T2": dict(kind="edit", prompt="O Brownie acabou. Marque como esgotado no cardápio.",
            check=lambda d, r: "esgotado: true" in _item(_html(d), "Brownie")),
 "T3": dict(kind="read", prompt="Quantas mesas o Bookafé tem, e qual o limite de letras do nome e da cidade do Pix? Responda só com os números.",
            check=lambda d, r: all(n in r for n in ("10", "25", "15"))),
 "T4": dict(kind="edit", prompt='Adicione na categoria "Bebidas geladas" o item "Chá gelado", 350 ml, R$ 8.00, tag vegetariano, com uma descrição curta.',
            check=lambda d, r: (lambda it: "Chá gelado" in it and "8.00" in it and "vegetariano" in it)(_item(_html(d), "Chá gelado"))),
 "T5": dict(kind="edit", prompt="Habilite o modo entrega no cardápio (modos.entrega).",
            check=lambda d, r: re.search(r"entrega:\s*true", _html(d)) is not None),
}

def prepare(variant, dest):
    """Cópia limpa do repo (sem .git; skills só se a variante pedir)."""
    for f in ("index.html", "qr-mesas.html", "README.md"):
        shutil.copy(ROOT / f, dest / f)
    mode = VARIANTS[variant]["skills"]
    if mode in ("all", "lean", "five"):
        sk = dest / ".claude" / "skills"; sk.mkdir(parents=True)
        srcs = [ROOT / ".claude" / "skills"]
        if mode in ("all", "five"): srcs.append(ROOT / ".claude" / "skills-off")  # baseline = antes da limpeza
        for src in srcs:
            for p in src.iterdir():
                if p.is_dir() and (mode != "five" or src.name == "skills" or p.name in FIVE):
                    shutil.copytree(p, sk / p.name)

def run_one(variant, tid, rep, model, budget, timeout):
    v, t = VARIANTS[variant], TASKS[tid]
    with tempfile.TemporaryDirectory(prefix=f"bkf-{variant}{tid}-") as td:
        d = Path(td); prepare(variant, d)
        cmd = ["claude", "-p", t["prompt"], "--output-format", "json", "--model", model,
               "--permission-mode", "acceptEdits", "--allowedTools", "Read Edit Grep Glob",
               "--setting-sources", "project", "--no-session-persistence",
               "--max-budget-usd", str(budget)]
        if v["append"]: cmd += ["--append-system-prompt", v["append"]]
        t0 = time.time()
        try:
            p = subprocess.run(cmd, cwd=d, capture_output=True, text=True, timeout=timeout)
            j = json.loads(p.stdout.strip().splitlines()[-1]) if p.stdout.strip() else {}
            err = None if j else (p.stderr[-300:] or "sem saída")
        except Exception as e:
            j, err = {}, repr(e)
        u = j.get("usage", {}) or {}
        res = j.get("result", "") or ""
        try: ok = bool(t["check"](d, res)) if not err and not j.get("is_error") else False
        except Exception: ok = False
        return dict(variant=variant, task=tid, rep=rep, model=model, ok=ok, error=err or (res if j.get("is_error") else None),
                    input=u.get("input_tokens", 0), cache_write=u.get("cache_creation_input_tokens", 0),
                    cache_read=u.get("cache_read_input_tokens", 0), output=u.get("output_tokens", 0),
                    cost_usd=j.get("total_cost_usd", 0.0), turns=j.get("num_turns", 0),
                    wall_s=round(time.time() - t0, 1), answer=res[:200])

def cmd_run(a):
    variants, tasks = a.variants.split(","), a.tasks.split(",")
    cells = [(v, t, r) for r in range(a.reps) for t in tasks for v in variants]
    random.Random(a.seed).shuffle(cells)  # intercala para diluir ruído de horário/cache
    f0 = Path(a.file)
    if a.resume and f0.exists():  # pula o que já foi medido (mesma ordem embaralhada, mesma seed)
        feitos = {(r["variant"], r["task"], r["rep"]) for r in (json.loads(l) for l in f0.read_text(encoding="utf-8").splitlines() if l.strip())}
        cells = [c for c in cells if c not in feitos]
    print(f"{len(cells)} execuções | modelo={a.model} | teto/execução=US${a.budget}")
    OUT.mkdir(exist_ok=True); f = Path(a.file)
    with f.open("a", encoding="utf-8") as fh:
        for i, (v, t, r) in enumerate(cells, 1):
            row = run_one(v, t, r, a.model, a.budget, a.timeout)
            fh.write(json.dumps(row, ensure_ascii=False) + "\n"); fh.flush()
            print(f"[{i}/{len(cells)}] {v}/{t}/r{r} ok={row['ok']} custo=${row['cost_usd']:.4f} "
                  f"in+cache={row['input']+row['cache_write']+row['cache_read']} out={row['output']}"
                  + (f" ERRO={row['error']}" if row['error'] else ""))
    print("fim ->", f); cmd_report(a)

def med(xs): return st.median(xs) if xs else 0

def cmd_report(a):
    rows = [json.loads(l) for l in Path(a.file).read_text(encoding="utf-8").splitlines() if l.strip()]
    if not rows: print("sem dados"); return
    by = {}
    for r in rows: by.setdefault(r["variant"], []).append(r)
    base = by.get("A", [])
    bc = med([r["cost_usd"] for r in base]); bt = med([r["input"]+r["cache_write"]+r["cache_read"]+r["output"] for r in base])
    print(f"\n{'Var':3} {'n':>3} {'acerto':>7} {'custo med US$':>14} {'Δcusto':>8} {'tokens med':>11} {'Δtok':>7} {'saída med':>10} {'turnos':>6} {'seg':>5}")
    for v in sorted(by):
        rs = by[v]; c = med([r["cost_usd"] for r in rs])
        tk = med([r["input"]+r["cache_write"]+r["cache_read"]+r["output"] for r in rs])
        dc = f"{(c/bc-1)*100:+.0f}%" if bc else "-"; dt = f"{(tk/bt-1)*100:+.0f}%" if bt else "-"
        print(f"{v:3} {len(rs):3} {sum(r['ok'] for r in rs)/len(rs)*100:6.0f}% {c:14.4f} {dc:>8} {tk:11.0f} {dt:>7} "
              f"{med([r['output'] for r in rs]):10.0f} {med([r['turns'] for r in rs]):6.0f} {med([r['wall_s'] for r in rs]):5.0f}")
    print("\nLeitura: só vale a economia se o acerto da variante for >= ao da A. Δ negativo = gastou menos que a baseline.")
    print("Com poucas repetições, diferenças < ~15% são ruído; rode --reps 5+ antes de decidir.")

def cmd_dry(a):
    for k, v in VARIANTS.items(): print(f"{k}: {v['desc']}")
    for k, t in TASKS.items(): print(f"{k} [{t['kind']}]: {t['prompt']}")
    n = len(a.variants.split(",")) * len(a.tasks.split(",")) * a.reps
    print(f"\n{n} execuções com --reps {a.reps}")

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["run", "report", "dry"])
    ap.add_argument("--reps", type=int, default=3); ap.add_argument("--model", default="sonnet")
    ap.add_argument("--variants", default="A,B,E,G"); ap.add_argument("--tasks", default=",".join(TASKS))
    ap.add_argument("--budget", type=float, default=1.0); ap.add_argument("--timeout", type=int, default=300)
    ap.add_argument("--seed", type=int, default=7); ap.add_argument("--resume", action="store_true")
    ap.add_argument("--file", default=str(OUT / "results.jsonl"))
    a = ap.parse_args()
    {"run": cmd_run, "report": cmd_report, "dry": cmd_dry}[a.cmd](a)
