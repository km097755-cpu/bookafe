"""Gera o formulário do relatório de fim de turno do supervisor em PDF (para preencher à caneta).

Uso:
    python3 gerar_relatorio.py [--data AAAA-MM-DD] [--supervisor "Nome"] [--saida arquivo.pdf]

Sem --data usa o dia de hoje no fuso de São Paulo. O formulário segue o Modo 3 da skill
(relatório curto para a gerência e para o supervisor do próximo turno). O que não foi
verificado deve ir como "não verificado neste turno", nunca em branco nem por dedução.
Feriados não são considerados no cálculo do último dia útil do mês (apenas segunda a sexta).
"""
import argparse
import calendar
import datetime as dt
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer,
                                Table, TableStyle)

ap = argparse.ArgumentParser()
ap.add_argument("--data", help="AAAA-MM-DD (padrão: hoje em America/Sao_Paulo)")
ap.add_argument("--supervisor", default="", help="nome do supervisor (opcional)")
ap.add_argument("--saida", help="caminho do PDF de saída")
args = ap.parse_args()

DIAS = ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo"]
D = dt.date.fromisoformat(args.data) if args.data else dt.datetime.now(ZoneInfo("America/Sao_Paulo")).date()
DATA_BR = D.strftime("%d/%m/%Y")
DIA = DIAS[D.weekday()]
OUT = args.saida or f"relatorio-fim-de-turno-{D.isoformat()}.pdf"


def ultimo_dia_util(ano, mes):
    d = dt.date(ano, mes, calendar.monthrange(ano, mes)[1])
    while d.weekday() >= 5:
        d -= dt.timedelta(days=1)
    return d


LDU = ultimo_dia_util(D.year, D.month)
DIAS_ATE_LDU = (LDU - D).days
MENSAL = DIAS_ATE_LDU == 0  # fechamento do mês: balanço da pizzaria entra no relatório

INK = colors.HexColor("#1f2933")
MUTED = colors.HexColor("#616e7c")
ACCENT = colors.HexColor("#0b6b4f")
LINE = colors.HexColor("#9aa5b1")
BAND = colors.HexColor("#e6f2ee")

h1 = ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=17, leading=21, textColor=INK)
sub = ParagraphStyle("sub", fontName="Helvetica", fontSize=9.5, leading=13, textColor=MUTED)
h2 = ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=11, leading=14, textColor=colors.white)
body = ParagraphStyle("body", fontName="Helvetica", fontSize=9.5, leading=12.5, textColor=INK)
hint = ParagraphStyle("hint", fontName="Helvetica", fontSize=8.5, leading=11, textColor=MUTED)
cellb = ParagraphStyle("cellb", fontName="Helvetica-Bold", fontSize=9, leading=11, textColor=INK)


def title(txt):
    t = Table([[Paragraph(txt, h2)]], colWidths=[180 * mm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), ACCENT),
        ("LEFTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    return t


def lines(n, h=8 * mm):
    t = Table([[""]] * n, colWidths=[180 * mm], rowHeights=[h] * n)
    t.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE)]))
    return t


def grid(header, nrows, widths, h=8 * mm):
    data = [[Paragraph(x, cellb) for x in header]] + [[""] * len(header) for _ in range(nrows)]
    t = Table(data, colWidths=widths, rowHeights=[7 * mm] + [h] * nrows)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), BAND),
        ("GRID", (0, 0), (-1, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]))
    return t


def section(name, content, dica=None):
    out = [title(name)]
    if dica:
        out += [Spacer(1, 1 * mm), Paragraph(dica, hint)]
    out += [Spacer(1, 1 * mm)] + content + [Spacer(1, 4 * mm)]
    return KeepTogether(out)


def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(15 * mm, 9 * mm, f"Fechamento de turno — {DATA_BR} ({DIA})")
    canvas.drawRightString(195 * mm, 9 * mm, f"Página {doc.page}")
    canvas.restoreState()


story = []
story.append(Paragraph("Fechamento de turno", h1))
sup = args.supervisor or "______________________________"
story.append(Paragraph(f"{DIA.capitalize()}, {DATA_BR} · Supervisor: {sup} · "
                       "Relatório curto para a gerência e para o supervisor do próximo turno. "
                       "O que não foi verificado vai como <b>\"não verificado neste turno\"</b>.", sub))
story.append(Spacer(1, 4 * mm))

story.append(section("Situação geral", [lines(3)], "2 a 3 linhas: como a loja está saindo."))
story.append(section("Temperaturas", [grid(["Equipamento", "Entrada", "Saída", "Status / ação"], 8,
                                           [60 * mm, 25 * mm, 25 * mm, 70 * mm])],
                     "Valor lido por equipamento. As faixas aceitas vêm do POP da rede ou da garantia de qualidade."))
story.append(section("Recebimento", [lines(3)], "Fornecedores do dia, divergências, notas pendentes de conferência."))
story.append(PageBreak())

story.append(section("Perdas e trocas do dia (por setor)",
                     [grid(["Setor", "Item", "Qtde", "Causa", "Destino", "Valor aprox."], 8,
                           [32 * mm, 45 * mm, 17 * mm, 32 * mm, 29 * mm, 25 * mm]),
                      Spacer(1, 2 * mm),
                      Paragraph("Total de perdas: ____________________ &nbsp;&nbsp; "
                                "Itens reincidentes (3 dias seguidos): ____________________", body)],
                     "Causas: avaria de manuseio, vencimento, quebra operacional, falha de frio, "
                     "furto/desaparecimento, troca com fornecedor. Valor estimado: marque como estimativa."))
story.append(section("Validade", [lines(2)], "O que foi rebaixado, remanejado, devolvido ou descartado."))
story.append(section("Estoque e porta-palete", [lines(2)], "Endereçamento, avarias de estrutura, corredores."))
story.append(section("Equipe", [lines(2)], "Responsáveis do dia, presenças, ocorrências (sem juízo de valor)."))
story.append(section("Setores sem responsável definido", [lines(1)], "Quais e por quê."))
story.append(PageBreak())

story.append(section("Pendências para o próximo turno",
                     [grid(["O que ficou", "Responsável", "Prazo"], 9, [100 * mm, 50 * mm, 30 * mm])]))
if MENSAL:
    story.append(section("Balanço mensal da pizzaria (fechamento do mês)",
                         [grid(["Insumo", "Contagem física", "Saldo do sistema", "Diferença"], 6,
                               [60 * mm, 40 * mm, 40 * mm, 40 * mm]),
                          Spacer(1, 2 * mm),
                          Paragraph("Produção × venda × perda do mês: ______________________________________", body),
                          Spacer(1, 2 * mm),
                          Paragraph("Ação para o mês seguinte (responsável e prazo): "
                                    "__________________________________________", body)],
                         "Último dia útil do mês, fechado com o responsável do setor. Diferença grande costuma ser "
                         "lançamento ou produção não registrada, não erro de contagem."))

doc = SimpleDocTemplate(OUT, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm,
                        topMargin=14 * mm, bottomMargin=16 * mm,
                        title=f"Fechamento de turno — {DATA_BR}", author="Supervisão")
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print(OUT)
