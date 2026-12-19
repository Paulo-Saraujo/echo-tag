# Echo Tag

Pega-pega online para até 10 jogadores. O pegador tem a tela totalmente escura e só "vê" pelo eco: os passos dos fugitivos soltam ondas sonoras que ricocheteiam nas paredes e fazem o cenário brilhar em branco e cada jogador brilhar na própria cor.

Em desenvolvimento. Hoje existe um protótipo local da mecânica de eco, com você e 3 bots.

## Como rodar

```
npm install
npm run dev
```

Controles do protótipo: WASD ou setas para andar, Shift para andar devagar (fugitivo), Espaço para bater palma (pegador), Tab para trocar de papel.

## Comandos

- `npm run dev`: servidor local
- `npm test`: testes da lógica
- `npm run build`: checagem de tipos e build em `dist/`
- `npm run planta`: gera a planta esquemática do mapa (referência para a arte)

## Estrutura

- `src/logica/`: regras puras (mapa, colisão, eco), sem Phaser e sem rede
- `src/cenas/`: cenas do Phaser
- `src/config.ts`: números de balanceamento
- `src/textos.ts`: textos da interface
- `public/assets/`: sprites e imagens

Feito com Phaser 4, TypeScript e Vite. Publicado no GitHub Pages a cada push na `main`.
