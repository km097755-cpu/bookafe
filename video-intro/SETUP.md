# Vídeo de intro do Bookafé (HyperFrames)

Reels vertical 1080×1920, 10 s, 30 fps. Cores e textos do cardápio digital.

## Instalar na sua máquina (uma vez)
    ./setup-hyperframes.sh
Ou à mão: `npm i -g hyperframes && hyperframes skills update` (Node 22+ e FFmpeg).

## Usar
    cd video-intro
    npx hyperframes preview                          # abre no navegador
    npx hyperframes check --json --safe-zone reels   # valida
    npx hyperframes render -o bookafe-intro.mp4      # gera o MP4

## Onde mudar o quê
- `compositions/hook.html`  cena 1 (0–3 s): "Café, livros e fé."
- `compositions/scan.html`  cena 2 (3–6,8 s): QR da mesa + Pix/Cartão/Dinheiro
- `compositions/brand.html` cena 3 (6,5–10 s): Bookafé, "Livros que levam à fé"
- `index.html` duração e ordem das cenas

Ou peça ao Claude Code: "Usando /hyperframes, troque o texto da cena 1 para ...".
