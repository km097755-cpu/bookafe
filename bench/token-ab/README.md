# Teste A/B de tokens (Bookafé)

Mede, com números reais do Claude Code, quanto cada configuração gasta nas mesmas tarefas.

## Rodar
```bash
python3 bench/token-ab/run.py dry                         # mostra a matriz, não gasta nada
python3 bench/token-ab/run.py run --reps 1 --tasks T1     # fumaça (2-4 execuções)
python3 bench/token-ab/run.py run --reps 5                # teste real: 3 variantes (A,B,E) x 5 tarefas x 5 = 75 execuções
python3 bench/token-ab/run.py report                      # tabela comparativa
```
Opções: `--model sonnet|opus`, `--variants A,B`, `--tasks T1,T3`, `--budget 1.0` (teto US$ por execução).

## Variantes (muda um fator por vez)
| | Configuração |
|---|---|
| A | Baseline: repo completo com as 26 skills, saída normal |
| B | Sem `.claude/skills` (testa o custo de carregar skills) |
| C | Instrução de saída curta (`--append-system-prompt`) |
| D | B + C |
| E | Limpeza real: só as 5 skills que ficaram em `.claude/skills` (as outras 21 estão em `.claude/skills-off`) |

Para testar Caveman, RTK, etc., adicione uma entrada em `VARIANTS` (flag, plugin ou hook) e rode de novo.

## Tarefas (cada uma com verificação automática de acerto)
T1 trocar preço · T2 marcar esgotado · T3 pergunta de leitura · T4 adicionar item · T5 ligar entrega.

## Como ler
- **Acerto primeiro.** Economia com acerto menor não conta.
- Métrica principal: **custo US$** (já pondera cache e saída). "Tokens" soma input+cache+output.
- **Cache distorce:** o 1º uso de um prefixo paga escrita de cache. As execuções são embaralhadas para diluir isso, mas rode `--reps 5+`; com poucas repetições, diferenças < ~15% são ruído.
- Cada execução roda numa cópia limpa em pasta temporária e com `--setting-sources project`, então CLAUDE.md/skills de usuário não contaminam.

## Fumaça já medida (1 execução, T1, sonnet)
A: US$0.0545 · 78.8k tokens · 348 saída | D: US$0.0986 · 67.3k tokens · 324 saída.
Menos tokens, mas custo maior: efeito de cache (1 amostra não conclui nada). Por isso a recomendação de 5+ repetições.
