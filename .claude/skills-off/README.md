# Skills desligadas

Skills guardadas aqui **não são carregadas** pelo Claude Code (só `.claude/skills/` é lida), então não gastam tokens de contexto.
Medido no teste A/B (`bench/token-ab`): com todas as 26 skills ativas o custo mediano foi ~30% maior.

Para usar uma skill, mova a pasta de volta:

    git mv .claude/skills-off/<nome> .claude/skills/<nome>

Ativas por padrão: supervisao-supermercado, pdf, xlsx, frontend-design, webapp-testing.
