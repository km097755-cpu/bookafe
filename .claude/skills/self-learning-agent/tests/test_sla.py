"""Testes do sla.py com sessões falsas. Rode: python -m unittest tests/test_sla.py"""
import contextlib
import io
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import sla  # noqa: E402

AGORA = datetime.now(timezone.utc)


def ts(dias_atras=0):
    return (AGORA - timedelta(days=dias_atras)).isoformat().replace("+00:00", "Z")


def user(txt, d=1, **extra):
    return {"type": "user", "timestamp": ts(d), "message": {"role": "user", "content": txt}, **extra}


def tool(name, inp, d=1):
    return {"type": "assistant", "timestamp": ts(d),
            "message": {"content": [{"type": "tool_use", "name": name, "input": inp}]}}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        sla.CLAUDE = self.tmp / ".claude"
        sla.BASE = sla.CLAUDE / "self-learning"
        sla.ESTADO = sla.BASE / "estado.json"
        self.proj = sla.CLAUDE / "projects" / "-home-kleber-bookafe"
        self.proj.mkdir(parents=True)

    def sessao(self, nome, linhas):
        (self.proj / f"{nome}.jsonl").write_text("\n".join(json.dumps(l) for l in linhas) + "\nlixo{\n", encoding="utf-8")

    def rodar(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = sla.main(list(args))
        return code, out.getvalue()


class TestMinerar(Base):
    def test_acha_repeticao_e_ignora_ruido(self):
        self.sessao("s1", [
            user("cria a thumbnail do vídeo do Bookafé sobre café coado"),
            user("não, use sempre a fonte maior no título da thumbnail"),
            user([{"type": "tool_result", "content": "saída"}]),
            user("<system-reminder>lixo</system-reminder>"),
            user("texto antigo demais", d=90),
            user("subagente", isSidechain=True),
            tool("Skill", {"skill": "thumbnail-youtube-bookafe"}),
            tool("Bash", {"command": "python gerar.py"}),
        ])
        self.sessao("s2", [user("faz a thumbnail do vídeo do Bookafé sobre bolo de cenoura"),
                           user("<command-name>/simulado</command-name><command-args>prova de história</command-args>")])
        self.sessao("s3", [user("thumbnail do vídeo novo do Bookafé, tema: pão de queijo"),
                           user("minha senha: abc123 e email kleber@x.com, thumbnail do vídeo do Bookafé")])
        code, out = self.rodar("minerar", "--dias", "30")
        self.assertEqual(code, 0)
        rel = json.loads((sla.BASE / "relatorio.json").read_text(encoding="utf-8"))
        self.assertEqual(rel["sessoes_lidas"], 3)
        c = rel["candidatas_a_skill"]
        self.assertEqual(len(c), 1)
        self.assertGreaterEqual(c[0]["vezes"], 3)
        self.assertIn("thumb", c[0]["chave"])
        tudo = json.dumps(rel, ensure_ascii=False)
        self.assertNotIn("abc123", tudo)          # segredo ocultado
        self.assertNotIn("kleber@x.com", tudo)
        self.assertNotIn("texto antigo", tudo)    # fora do período
        self.assertNotIn("subagente", tudo)
        self.assertEqual(len(rel["correcoes_e_preferencias"]), 1)
        self.assertIn(["simulado", 1], rel["comandos_barra"])
        self.assertIn(["thumbnail-youtube-bookafe", 1], rel["skills_usadas"])
        self.assertIn("Candidatas a skill", out)

    def test_rejeitar_esconde_candidata(self):
        for i in range(3):
            self.sessao(f"s{i}", [user(f"resumo das vendas do caixa da semana {i}")])
        self.rodar("minerar")
        k = json.loads((sla.BASE / "relatorio.json").read_text(encoding="utf-8"))["candidatas_a_skill"][0]["chave"]
        self.rodar("rejeitar", k)
        self.rodar("minerar")
        rel = json.loads((sla.BASE / "relatorio.json").read_text(encoding="utf-8"))
        self.assertEqual(rel["candidatas_a_skill"], [])

    def test_marca_ja_coberta(self):
        sk = sla.CLAUDE / "skills" / "resumo-caixa"
        sk.mkdir(parents=True)
        (sk / "SKILL.md").write_text("---\nname: resumo-caixa\ndescription: Use quando pedir resumo das vendas do caixa da semana\n---\nx", encoding="utf-8")
        for i in range(3):
            self.sessao(f"s{i}", [user(f"resumo das vendas do caixa da semana {i}")])
        self.rodar("minerar")
        c = json.loads((sla.BASE / "relatorio.json").read_text(encoding="utf-8"))["candidatas_a_skill"][0]
        self.assertEqual(c["ja_coberta_por"], "resumo-caixa")

    def test_pasta_inexistente(self):
        code, out = self.rodar("minerar", "--pasta", str(self.tmp / "nada"))
        self.assertEqual(code, 1)


class TestMemoria(Base):
    def test_vencido_duplicado_contradicao_semdata(self):
        velho = (datetime.now() - timedelta(days=100)).date()
        hoje = datetime.now().date()
        (sla.CLAUDE / "CLAUDE.md").write_text(
            f"cabeçalho\n{sla.INICIO}\n"
            f"- Kleber prefere respostas em tópicos curtos (desde {velho})\n"
            f"- Thumbnails do Bookafé usam fonte pequena no título (desde {hoje})\n"
            f"- Thumbnails do Bookafé usam fonte pequena no título (desde {hoje})\n"
            f"- Fato sem data\n{sla.FIM}\n", encoding="utf-8")
        sla.BASE.mkdir(parents=True)
        (sla.BASE / "relatorio.json").write_text(json.dumps({"correcoes_e_preferencias": [
            {"texto": "não, use sempre fonte maior no título da thumbnail", "data": str(hoje)}]}), encoding="utf-8")
        _, out = self.rodar("memoria")
        for tag in ("VENCIDO", "DUPLICADO", "POSSÍVEL CONTRADIÇÃO", "SEM DATA"):
            self.assertIn(tag, out)

    def test_sem_secao(self):
        _, out = self.rodar("memoria")
        self.assertIn("self-learning:inicio", out)


class TestTestar(Base):
    def skill(self, nome, desc, evals, corpo="Passos."):
        p = self.tmp / "rasc" / nome
        p.mkdir(parents=True)
        (p / "SKILL.md").write_text(f"---\nname: {nome}\ndescription: {desc}\n---\n{corpo}\n", encoding="utf-8")
        if evals is not None:
            (p / "evals.json").write_text(json.dumps(evals), encoding="utf-8")
        return p

    BOM = {"deve_acionar": ["resumo do caixa", "vendas da semana", "fechamento do caixa"],
           "nao_deve_acionar": ["cria thumbnail", "checklist de hoje"],
           "casos": [{"pedido": "resumo do caixa", "criterios": ["total"], "resultado": "passou"}]}

    def test_aprova_skill_boa(self):
        p = self.skill("resumo-caixa", "Use quando o Kleber pedir resumo do caixa, vendas da semana ou fechamento do caixa.", self.BOM)
        code, out = self.rodar("testar", str(p))
        self.assertEqual(code, 0, out)
        self.assertIn("APROVADA", out)

    def test_reprova_skill_ruim(self):
        p = self.skill("Nome Ruim", "curta", None, corpo="veja scripts/nao_existe.py")
        code, out = self.rodar("testar", str(p))
        self.assertEqual(code, 1)
        for trecho in ("name inválido", "description com", "QUANDO", "evals.json", "nao_existe.py"):
            self.assertIn(trecho, out)

    def test_reprova_gatilho_sem_palavra_e_duplicata(self):
        sk = sla.CLAUDE / "skills" / "outra"
        sk.mkdir(parents=True)
        d = "Use quando o Kleber pedir resumo do caixa, vendas da semana ou fechamento do caixa."
        (sk / "SKILL.md").write_text(f"---\nname: outra\ndescription: {d}\n---\nx", encoding="utf-8")
        ev = dict(self.BOM, deve_acionar=["resumo do caixa", "vendas da semana", "previsão do tempo amanhã"])
        p = self.skill("resumo-caixa", d, ev)
        code, out = self.rodar("testar", str(p))
        self.assertEqual(code, 1)
        self.assertIn("previsão do tempo", out)
        self.assertIn("quase igual", out)


if __name__ == "__main__":
    unittest.main()
