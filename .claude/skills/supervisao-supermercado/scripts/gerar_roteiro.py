"""Gera o roteiro do turno do supervisor em PDF (para imprimir e marcar à caneta).

Uso:
    python3 gerar_roteiro.py [--data AAAA-MM-DD] [--demanda "texto"] [--dor "texto"] [--saida arquivo.pdf]

Sem --data usa o dia de hoje no fuso de São Paulo. Feriados nacionais não são
considerados no cálculo do último dia útil do mês (apenas segunda a sexta).
"""
import argparse
import calendar
import datetime as dt
from zoneinfo import ZoneInfo

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
                                PageBreak, Flowable, KeepTogether)

ap = argparse.ArgumentParser()
ap.add_argument("--data", help="AAAA-MM-DD (padrão: hoje em America/Sao_Paulo)")
ap.add_argument("--demanda", default="", help="demanda do dia (recebimento pesado, feriado, inventário...)")
ap.add_argument("--dor", default="", help="dor do dia (falta de gente, câmara com problema...)")
ap.add_argument("--saida", help="caminho do PDF de saída")
args = ap.parse_args()

DIAS = ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo"]
D = dt.date.fromisoformat(args.data) if args.data else dt.datetime.now(ZoneInfo("America/Sao_Paulo")).date()
DATA_BR = D.strftime("%d/%m/%Y")
DIA = DIAS[D.weekday()]
OUT = args.saida or f"roteiro-supervisao-{D.isoformat()}.pdf"


def ultimo_dia_util(ano, mes):
    d = dt.date(ano, mes, calendar.monthrange(ano, mes)[1])
    while d.weekday() >= 5:
        d -= dt.timedelta(days=1)
    return d


LDU = ultimo_dia_util(D.year, D.month)
DIAS_ATE_LDU = (LDU - D).days
if DIAS_ATE_LDU == 0:
    LEMBRETE_MENSAL = "hoje é o último dia útil do mês: fazer o balanço da pizzaria"
elif 0 < DIAS_ATE_LDU <= 3:
    LEMBRETE_MENSAL = (f"o último dia útil do mês é {LDU.strftime('%d/%m')} ({DIAS[LDU.weekday()]}): "
                       "balanço da pizzaria nesse dia")
else:
    LEMBRETE_MENSAL = None

INK = colors.HexColor("#1f2933")
MUTED = colors.HexColor("#616e7c")
ACCENT = colors.HexColor("#0b6b4f")
LINE = colors.HexColor("#9aa5b1")
BAND = colors.HexColor("#e6f2ee")

h1 = ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=18, leading=22, textColor=INK)
sub = ParagraphStyle("sub", fontName="Helvetica", fontSize=9.5, leading=13, textColor=MUTED)
h2 = ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=11.5, leading=14, textColor=colors.white)
item = ParagraphStyle("item", fontName="Helvetica", fontSize=9.5, leading=12.5, textColor=INK)
small = ParagraphStyle("small", fontName="Helvetica", fontSize=8.5, leading=11, textColor=MUTED)
cell = ParagraphStyle("cell", fontName="Helvetica", fontSize=9, leading=11, textColor=INK)
cellb = ParagraphStyle("cellb", fontName="Helvetica-Bold", fontSize=9, leading=11, textColor=INK)


class Box(Flowable):
    def __init__(self, size=3.6 * mm):
        super().__init__()
        self.size = size
        self.width = size
        self.height = size

    def draw(self):
        self.canv.setStrokeColor(INK)
        self.canv.setLineWidth(0.8)
        self.canv.rect(0, 0, self.size, self.size)


def block(title, items, note=None):
    """items: list of (setor_or_None, texto)."""
    head = Table([[Paragraph(title, h2)]], colWidths=[180 * mm])
    head.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), ACCENT),
        ("LEFTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    rows = []
    for setor, txt in items:
        body = f"<b>{setor}:</b> {txt}" if setor else txt
        rows.append([Box(), Paragraph(body, item)])
    t = Table(rows, colWidths=[8 * mm, 172 * mm])
    t.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LEFTPADDING", (0, 0), (0, -1), 4),
        ("LINEBELOW", (0, 0), (-1, -2), 0.25, colors.HexColor("#d9dee3")),
    ]))
    out = [head, t]
    if note:
        out.append(Paragraph(note, small))
    out.append(Spacer(1, 5 * mm))
    return out


def grid(header, nrows, widths, first_col_labels=None):
    data = [[Paragraph(h, cellb) for h in header]]
    for i in range(nrows):
        row = [""] * len(header)
        if first_col_labels:
            row[0] = Paragraph(first_col_labels[i], cell)
        data.append(row)
    t = Table(data, colWidths=widths, rowHeights=[7 * mm] + [8 * mm] * nrows)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), BAND),
        ("GRID", (0, 0), (-1, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
    ]))
    return t


def footer(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(15 * mm, 9 * mm, f"Roteiro de supervisão — {DATA_BR} ({DIA})")
    canvas.drawRightString(195 * mm, 9 * mm, f"Página {doc.page}")
    canvas.restoreState()


story = []
story.append(Paragraph("Roteiro do turno — Supervisão", h1))
story.append(Paragraph(
    f"{DIA.capitalize()}, {DATA_BR} · Turno 07:00–18:00 · Intervalo 12:00–13:30 · "
    "Todos os setores e o estoque são revisados diariamente; a frente de caixa não entra na ronda. "
    "Cada setor tem seu responsável: o supervisor valida e cobra, quem executa é o responsável nomeado.", sub))
story.append(Spacer(1, 4 * mm))

# Responsáveis do dia
setores = ["Açougue", "Frios e laticínios", "Congelados", "Hortifrúti", "Padaria", "Pizzaria",
           "Mercearia seca", "Bebidas e líquidos", "Higiene e limpeza",
           "Estoque / câmaras / porta-palete", "Conferente 1 (recebimento)", "Conferente 2 (recebimento)"]
story.append(Paragraph("<b>Responsáveis do dia</b> — preencha no início do turno. "
                       "Setor sem dono vira pendência no fechamento.", item))
story.append(Spacer(1, 2 * mm))
story.append(grid(["Setor / função", "Responsável", "Observação"], len(setores),
                  [62 * mm, 55 * mm, 63 * mm], setores))
story.append(Spacer(1, 3 * mm))
story.append(Paragraph("<b>Demanda do dia</b> (recebimento pesado, véspera de feriado, inventário, "
                       "promoção, dia normal): " + (f"<u>{args.demanda}</u>" if args.demanda else "_" * 46), item))
story.append(Spacer(1, 2 * mm))
story.append(Paragraph("<b>Dor do dia</b> (falta de gente, câmara com problema, setor atrasado, "
                       "colaborador para conversar): " + (f"<u>{args.dor}</u>" if args.dor else "_" * 36), item))
story.append(PageBreak())

story += block("07:00 — Abertura de turno (30 min)", [
    (None, "Ler a passagem de turno e as pendências de ontem"),
    (None, "Anotar a temperatura de entrada de cada câmara, ilha e balcão (por equipamento) — "
           "tabela na última página"),
    (None, "Preencher o quadro de responsáveis do dia"),
    (None, "Dividir os fornecedores do dia entre os dois conferentes antes da descarga começar"),
    (None, "Definir quem recebe cargas na janela das 12:00 às 14:00 (doca sem conferente)"),
])

story += block("07:30–17:30 — Conferência do recebimento (2 conferentes, em paralelo)", [
    (None, "Uma nota, um conferente — sem conferência dividida"),
    (None, "Recontagem por amostragem na carga pesada da manhã"),
    (None, "Recontagem por amostragem no início da tarde"),
    (None, "Recontagem por amostragem antes de fechar as notas do dia"),
    (None, "Priorizar maior valor, perecível e fornecedor com histórico de falta"),
    (None, "Divergência registrada pelo conferente antes de o caminhão sair; aceitar, recusar parcial "
           "ou recusar total é decisão do supervisor"),
    (None, "Até 17:30: fechar com os dois as notas do dia, o pendente e o que volta amanhã"),
], note="Bloco dos conferentes. O supervisor divide, amostra e decide.")

story += block("09:30 — Ronda de perecíveis (75 min, um setor de cada vez)", [
    ("Açougue", "temperatura do balcão e da câmara; validade e data de embalagem; cru separado de pronto. "
                "Se errado: isolar o lote, remanejar e cobrar o responsável."),
    ("Frios e laticínios", "temperatura; validade nas pontas e no fundo da prateleira; rodízio do que "
                           "voltou do estoque. Se errado: rebaixar, remanejar, devolver ou descartar."),
    ("Congelados", "temperatura; sinais de descongelamento; produto fora do ponto de carga. "
                   "Congelado que descongelou não volta à venda."),
    ("Hortifrúti", "qualidade e exposição; perda do dia; rodízio. Se errado: separar o que sai da venda "
                   "e registrar a causa."),
    ("Padaria", "bancada, forno e utensílios; insumo aberto com data de abertura; produção contra venda. "
                "Se errado: corrigir na hora e registrar."),
    ("Pizzaria", "refrigerador de insumos com temperatura lida; insumo aberto com data de abertura; "
                 "perda lançada. Se errado: corrigir na hora e registrar."),
], note="Validade (FEFO = primeiro que vence, primeiro que sai): 8 a 15 dias do vencimento = atenção; "
        "até 7 dias = urgente. Se a validade contrariar a ordem de entrada (PEPS), o FEFO manda.")

story += block("10:45 — Ronda da área seca (75 min, um setor de cada vez)", [
    ("Mercearia seca", "frente alinhada; preço presente e legível; validade nas pontas e no fundo; "
                       "ruptura com saldo em estoque. Se errado: repor ou corrigir o endereçamento."),
    ("Bebidas e líquidos", "avaria de manuseio; vencimento; empilhamento seguro. "
                           "Se errado: separar em área identificada."),
    ("Higiene e limpeza", "separação de alimento (químico nunca junto ou acima); validade; avaria. "
                          "Se errado: reorganizar e registrar."),
])

story += block("12:00 — Intervalo (1h30)", [
    (None, "Doca coberta? Conferentes em intervalo das 12:00 às 14:00 — definir quem recebe"),
])

story += block("13:30 — Pico de movimento (60 min)", [
    (None, "Presença nas gôndolas e no atendimento ao cliente"),
    (None, "Ruptura de gôndola com saldo no estoque: acionar reposição"),
    (None, "Conferir se a doca está coberta"),
])

story += block("14:30 — Estoque e porta-palete (60 min)", [
    (None, "Endereçamento: cada palete com rua, nível e posição; item sem endereço vira ruptura com estoque cheio"),
    (None, "Peso por nível respeitado, peso pesado embaixo; palete estável, sem sobra nas bordas"),
    (None, "Estrutura: longarina empenada, coluna amassada, travessa solta — interditar a posição e acionar manutenção"),
    (None, "Corredores livres; saída de emergência e extintor desobstruídos"),
    (None, "Seco e molhado separados; químico longe de alimento"),
    (None, "Câmaras: estrado no piso, produto longe da parede e do evaporador, vedação de porta, gelo acumulado, odor"),
    (None, "Data de entrada anotada nas caixas (sem isso o FEFO no estoque é chute)"),
    (None, "PEPS ao guardar: a carga de hoje vai atrás e embaixo da que já estava"),
])

story += block("15:30 — Perdas e ajustes (60 min, fechar setor por setor)", [
    (None, "Lançar perda e troca no sistema no mesmo turno"),
    (None, "Registrar para cada item: o que, quanto, por quê, quem e o que muda amanhã"),
    (None, "Item com perda por três dias seguidos: marcar como problema de processo"),
    (None, "Trocas com fornecedor: fotografar"),
])

story += block("16:30 — Equipe (45 min)", [
    (None, "Cobrança nominal ao responsável de cada setor, com prazo"),
    (None, "Voltar nos itens cobrados de manhã para conferir"),
    (None, "Reconhecer em público o que foi bem feito; correções em particular"),
])

FECHAMENTO = [
    (None, "Anotar a temperatura de saída de cada equipamento"),
    (None, "Fechar as notas do recebimento com os conferentes"),
    (None, "Revisar limpeza: doca, câmaras, bancadas, área de descarte"),
    (None, "Preencher o relatório de fim de turno e passar as pendências ao próximo turno, com responsável e prazo"),
]
if LEMBRETE_MENSAL:
    FECHAMENTO.append(("Lembrete mensal", LEMBRETE_MENSAL +
                       " (contagem física dos insumos, produção × venda × perda, diferença contra o sistema)"))
story += block("17:15 — Fechamento (45 min)", FECHAMENTO)

story.append(PageBreak())
story.append(Paragraph("Fechamento do turno", h1))
story.append(Spacer(1, 3 * mm))
story.append(Paragraph("<b>Temperaturas</b> — anote o valor lido. As faixas aceitas vêm do POP da rede "
                       "ou da garantia de qualidade. O que não foi lido vai como "
                       "\"não verificado neste turno\".", item))
story.append(Spacer(1, 2 * mm))
story.append(grid(["Equipamento", "Entrada", "Saída", "Status / ação"], 10,
                  [60 * mm, 25 * mm, 25 * mm, 70 * mm]))
story.append(Spacer(1, 6 * mm))
story.append(Paragraph("<b>Pendências para o próximo turno</b>", item))
story.append(Spacer(1, 2 * mm))
story.append(grid(["O que ficou", "Responsável", "Prazo"], 8, [100 * mm, 50 * mm, 30 * mm]))
story.append(Spacer(1, 6 * mm))
story.append(Paragraph("Situação geral do turno (2 a 3 linhas): "
                       "_______________________________________________________________", item))
story.append(Spacer(1, 5 * mm))
story.append(Paragraph("_____________________________________________________________________"
                       "__________________", item))

doc = SimpleDocTemplate(OUT, pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm,
                        topMargin=14 * mm, bottomMargin=16 * mm,
                        title=f"Roteiro do turno — {DATA_BR}", author="Supervisão")
doc.build(story, onFirstPage=footer, onLaterPages=footer)
print(OUT)
