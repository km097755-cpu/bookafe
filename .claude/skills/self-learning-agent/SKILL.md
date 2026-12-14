---
name: self-learning-agent
description: Use quando o Kleber digitar /self-learning-agent, /aprender ou pedir para revisar as sessões, aprender com o histórico, achar o que se repete, transformar rotina em skill ou revisar a memória. Lê as sessões do Claude Code no próprio computador, propõe skills testadas e mantém a memória do CLAUDE.md certa. Nada é instalado sem aprovação.
---

# Self-learning agent

Transforma o que se repete nas sessões em skills testadas e numa memória que continua certa.
Tudo roda local: o script não usa internet e só grava em `~/.claude/self-learning/`.

## Regras fixas
- Nunca instalar skill nem mudar a memória sem um "sim" explícito do Kleber.
- Nunca copiar segredo (senha, token, CPF, e-mail) das sessões para uma skill ou para a memória.
- No máximo 3 skills novas por rodada. Qualidade antes de quantidade.
- Se a ideia já está coberta por uma skill existente, propor MELHORAR essa skill, não criar outra.

## Passo 1: minerar
Rode (no Windows, se `python` não existir, tente `py`):

```
python scripts/sla.py minerar --dias 30
```

O relatório sai em `~/.claude/self-learning/relatorio.md` e traz:
candidatas a skill (pedidos que se repetem em 2+ sessões), correções e preferências,
comandos e skills usados, e skills sem uso no período.

Se não houver Python, faça na mão: procure nos `.jsonl` de `~/.claude/projects/`
as linhas `"type":"user"` e siga os mesmos passos.

## Passo 2: escolher as candidatas
Para cada candidata, abra 2 ou 3 exemplos (o relatório dá arquivo e linha) e leia o
que o Claude fez e o que o Kleber aprovou ou corrigiu depois. Só vira skill se:
1. o mesmo tipo de pedido aparece 3+ vezes em 2+ sessões;
2. os passos ou o formato de resposta são estáveis (dá para escrever a receita);
3. o Kleber teve que repetir instruções ou corrigir o resultado (há ganho real).

Descarte o resto. Se o Kleber recusar uma candidata, rode
`python scripts/sla.py rejeitar "CHAVE"` para ela não voltar.

## Passo 3: escrever a skill num rascunho
Crie `~/.claude/self-learning/rascunhos/<nome-da-skill>/` com:
- `SKILL.md`: frontmatter `name` (igual à pasta) e `description` começando por
  "Use quando ...", com as palavras que o Kleber realmente usa nos pedidos. O corpo traz
  a receita em passos curtos, o formato da entrega e as correções que ele já fez.
- `evals.json`, no formato:

```json
{
  "deve_acionar": ["3+ pedidos reais copiados das sessões"],
  "nao_deve_acionar": ["2+ pedidos parecidos que NÃO são desta skill"],
  "casos": [{"pedido": "um pedido real", "criterios": ["o que a resposta certa precisa ter"], "resultado": "pendente"}]
}
```

## Passo 4: testar (obrigatório)
1. Teste da estrutura: `python scripts/sla.py testar ~/.claude/self-learning/rascunhos/<nome>`.
   Corrija até sair APROVADA. Um ERRO bloqueia a entrega.
2. Teste real: execute o primeiro caso seguindo só o SKILL.md do rascunho. Compare com os
   critérios e com o que o Kleber aprovou na sessão original. Se cumprir todos, marque
   `"resultado": "passou"` em evals.json. Se não cumprir, ajuste a skill e teste de novo.

## Passo 5: revisar a memória
A memória fica no `~/.claude/CLAUDE.md`, entre `<!-- self-learning:inicio -->` e
`<!-- self-learning:fim -->`. É lida em toda sessão. Cada fato ocupa uma linha:
`- fato curto e verificável (desde AAAA-MM-DD, confirmado AAAA-MM-DD)`.

Rode `python scripts/sla.py memoria` e monte as propostas:
- **Adicionar**: preferências e correções do relatório que se repetiram ou que o Kleber
  disse com "sempre", "nunca" ou "a partir de agora".
- **Confirmar**: fatos VENCIDOS. Pergunte se ainda valem; se sim, atualize a data.
- **Corrigir ou remover**: POSSÍVEL CONTRADIÇÃO e DUPLICADO. Mostre o fato e a frase recente lado a lado.
Fato que vale só para um projeto vai para o CLAUDE.md do projeto, não para o geral.

## Passo 6: entregar e pedir aprovação
Mostre numa mensagem só:
1. Resumo: sessões lidas, padrões achados, quantos viraram proposta.
2. Cada skill proposta: por que (vezes, sessões, exemplo real), o texto inteiro do SKILL.md
   e o resultado dos dois testes.
3. As mudanças de memória como lista de antes e depois.
4. A pergunta final, sozinha: quais skills instalar e quais mudanças de memória aplicar.

Só depois do "sim": copie a pasta aprovada para `~/.claude/skills/<nome>/` sem mudar nenhuma
linha, aplique as mudanças de memória e registre a atividade no README do Kleber
(`C:\Users\User\Claude\README.md`, da mais nova para a mais antiga), se ele existir.

## Ritmo sugerido
Uma rodada por semana. Para automatizar, crie uma tarefa agendada semanal com o pedido
"roda o self-learning-agent". Mesmo no automático, o passo 6 sempre espera o "sim".
