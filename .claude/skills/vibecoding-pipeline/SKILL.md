---
name: "vibecoding-pipeline"
description: "Conduz um projeto de software da ideia à produção em 20 etapas com prompts prontos: PRD.md, DESIGN.md, ARCHITECTURE.md, DATABASE.md, API.md, AGENTS.md, plano de implementação, setup, features, banco/backend, autenticação, MCP, integrações, testes/QA, debug, auditoria de segurança, code review, deploy, monitoramento e auditoria final de lançamento. Use quando o usuário pedir para criar um app/produto do zero, 'vibecoding', PRD, documentos-fonte do projeto, plano de implementação, ou citar qualquer etapa (ex.: 'rode o prompt de segurança', 'faça o PRD', 'auditoria final de produção')."
---

# Vibecoding Pipeline

Pipeline de 20 prompts para construir software com um agente de código. A regra central: **cada etapa lê os documentos das anteriores como fonte da verdade**, então o agente não inventa requisitos nem reescreve código sem motivo.

Os prompts completos estão em `references/prompts.md`. Leia a seção da etapa antes de executá-la e preencha os placeholders `[ENTRE COLCHETES]`.

## Mapa das etapas

| Fase | # | Etapa | Entrega | Lê |
|---|---|---|---|---|
| Documentos-fonte | 1 | PRD | `PRD.md` | — |
| | 2 | Design | `DESIGN.md` | PRD |
| | 3 | Arquitetura | `ARCHITECTURE.md` | PRD, DESIGN |
| | 4 | Banco de dados | `DATABASE.md` | PRD, ARCHITECTURE |
| | 5 | API | `API.md` | PRD, ARCHITECTURE, DATABASE |
| | 6 | Regras do agente | `AGENTS.md` | todos acima |
| Construção | 7 | Plano de implementação | plano em fases | todos |
| | 8 | Setup do projeto | projeto rodando | PRD, DESIGN, ARCHITECTURE, AGENTS |
| | 9 | Feature (`[TASK]`) | feature + testes | todos |
| | 10 | Banco e backend | schema, migrações, serviços | DATABASE, ARCHITECTURE, API, AGENTS |
| | 11 | Autenticação | auth + permissões | PRD, ARCHITECTURE, DATABASE, API, AGENTS |
| | 12 | MCP (`[MCP SERVER]`) | MCP configurado | AGENTS |
| | 13 | Integração externa (`[SERVICE]`) | integração testada | API, ARCHITECTURE, DATABASE, AGENTS |
| Qualidade | 14 | Testes e QA | testes + relatório de bugs | PRD, API, ARCHITECTURE |
| | 15 | Debug / causa raiz (`[PROBLEM]`) | fix mínimo | AGENTS |
| | 16 | Auditoria de segurança | achados + correções | todos |
| | 17 | Code review e refatoração | achados + refatoração | todos |
| Lançamento | 18 | Deploy | deploy verificado | ARCHITECTURE, API, DATABASE, AGENTS |
| | 19 | Monitoramento | observabilidade | ARCHITECTURE |
| | 20 | Auditoria final | veredito READY / READY WITH WARNINGS / NOT READY | todos |

## Como conduzir

1. **Descubra onde o usuário está.** Veja quais `.md` de fonte já existem na raiz do projeto (`PRD.md`, `DESIGN.md`, ...). Comece da primeira etapa ausente, ou da etapa que o usuário pediu.
2. **Colete só o que falta.** Para a etapa 1, precisa de `[PROJECT IDEA]`: o que o app faz, para quem e qual problema resolve. Se já houver código ou README no repositório, extraia daí e peça apenas confirmação. Etapas 9, 12, 13 e 15 pedem seu placeholder próprio.
3. **Execute o prompt da etapa** (`references/prompts.md`) respeitando papel, contexto, tarefa, regras e formato de saída. Nas etapas de documento, o resultado é só Markdown limpo, sem código, salvo em arquivo.
4. **Pare no portão de aprovação.** Depois de cada documento das etapas 1 a 6, mostre um resumo curto, liste as decisões que exigem aprovação do usuário e **espere o OK antes de seguir**. Um PRD vago contamina todas as etapas seguintes.
5. **Nas etapas de código**, inspecione o código existente antes de mexer, mantenha as mudanças focadas e reporte arquivos alterados, testes rodados e pendências. Se houver ambiguidade bloqueante, pare e pergunte.
6. **Nunca pule a verificação.** Rode o app, os testes e o build antes de dizer que uma etapa terminou. Se algo falhar, diga exatamente o que falhou.

## Regras que valem em todas as etapas

- Não invente funcionalidades nem dependências que não estejam nos documentos-fonte.
- Segredos só em variáveis de ambiente, nunca no código nem no cliente. Autorização sempre no servidor.
- Em caso de conflito entre o pedido do momento e um documento-fonte, aponte o conflito e peça decisão. Não mude requisito em silêncio.
- Etapas 16 (segurança) e 20 (auditoria final) verificam de fato; "o código existe" não significa "funciona".

## Atalhos que o usuário pode usar

- "Faça o PRD de [ideia]" → etapa 1
- "Próxima etapa" → primeira etapa sem entrega no mapa
- "Rode a etapa N" → executa a etapa N com os documentos que existirem
- "Status do pipeline" → tabela com cada etapa marcada como feita, pendente ou bloqueada
