#!/bin/bash
# 42 Things to install in Claude: global (user-scope) setup. Idempotent.
set -u
export HOME=${HOME:-/root}
mkdir -p ~/.config/caveman ~/.claude/skills
[ -f ~/.config/caveman/config.json ] || echo '{"defaultMode":"off"}' > ~/.config/caveman/config.json
for m in obra/superpowers garrytan/gstack jarrodwatts/claude-hud nextlevelbuilder/ui-ux-pro-max-skill \
  pbakaus/impeccable Leonxlnx/taste-skill emilkowalski/skills firecrawl/firecrawl-claude-plugin \
  mvanhorn/last30days-skill blader/humanizer JuliusBrussee/caveman anthropics/claude-plugins-official; do
  claude plugin marketplace add "$m" >/dev/null 2>&1 || true
done
for p in superpowers@superpowers-dev gstack@gstack claude-hud@claude-hud ui-ux-pro-max@ui-ux-pro-max-skill \
  impeccable@impeccable taste-skill@taste-skill emil@emilkowalski firecrawl@firecrawl last30days@last30days-skill \
  humanizer@humanizer caveman@caveman figma@claude-plugins-official slack@claude-plugins-official; do
  claude plugin install "$p" --scope user >/dev/null 2>&1 || true
done
if [ ! -d ~/.claude/skills/gstack ]; then
  git clone -q --single-branch --depth 1 https://github.com/garrytan/gstack.git ~/.claude/skills/gstack \
    && (cd ~/.claude/skills/gstack && ./setup --host claude --prefix --no-browser -y -q) || true
fi
(cd ~ && npx -y skills@latest add remotion-dev/skills -g -y -a claude-code >/dev/null 2>&1) || true
(cd ~ && npx -y skills@latest add vercel-labs/skills --skill find-skills -g -y -a claude-code >/dev/null 2>&1) || true
npm install -g vercel @openai/codex @google/gemini-cli >/dev/null 2>&1 || true
command -v graphify >/dev/null || ~/.local/bin/uv tool install graphifyy >/dev/null 2>&1 || true
~/.local/bin/graphify install --platform claude >/dev/null 2>&1 || true
claude mcp get playwright >/dev/null 2>&1 || claude mcp add -s user playwright -- npx @playwright/mcp@latest >/dev/null 2>&1 || true
exit 0
