# Echo Tag

Pega-pega online para até 10 jogadores. O pegador tem a tela totalmente escura e só "vê" pelo eco: os passos dos fugitivos soltam ondas sonoras que ricocheteiam nas paredes e fazem o cenário brilhar em branco e cada jogador brilhar na própria cor.

Em desenvolvimento. Já dá para jogar online: um jogador cria a sala, passa o código de 5 letras e os outros entram (3 a 10 jogadores; o dono pode completar com bots). Também há um treino sozinho com bots.

A conexão é P2P (WebRTC via PeerJS): o navegador de quem criou a sala roda a partida. Se ele sair, a partida acaba.

## Como rodar

```
npm install
npm run dev
```

Controles: WASD ou setas para andar, Shift para andar devagar (fugitivo), Espaço para bater palma (pegador), Esc para sair. No treino, Tab troca de papel.

## Comandos

- `npm run dev`: servidor local
- `npm test`: testes da lógica
- `npm run build`: checagem de tipos e build em `dist/`
- `npm run planta`: gera a planta esquemática do mapa (referência para a arte)

## Estrutura

- `src/logica/`: regras puras (mapa, colisão, eco, partida), sem Phaser e sem rede
- `src/rede/`: salas P2P e mensagens
- `src/cenas/`: cenas do Phaser
- `src/ui.ts`: telas de menu e lobby
- `src/config.ts`: números de balanceamento
- `src/textos.ts`: textos da interface
- `public/assets/`: sprites e imagens

Feito com Phaser 4, TypeScript e Vite. Publicado no GitHub Pages a cada push na `main`.
