# Echo Tag — regras de trabalho

Jogo de pega-pega online (até 10 jogadores) em que o pegador tem a tela escura e só "vê" pelo eco dos sons.

## Divisão de trabalho
- Claude cuida da lógica, das regras, da jogabilidade, do código e da planta dos mapas.
- O ChatGPT (ou Codex) faz toda a arte. **Claude nunca gera imagens.** A única exceção é a planta esquemática do mapa (`npm run planta`), que tem só quadrados e serve de referência para o GPT.
- Quando precisar de uma arte, escreva o pedido com o prompt pronto em `EchoTag-Vault/Imagens/` e avise o usuário.

## Vault do Obsidian
- Fica em `G:\ClaudeCode\Projetos\EchoTag-Vault`. É a fonte única do design (`Projeto/Game Design.md`).
- Atualize sempre que algo mudar: `Projeto/Status.md`, `Diario/Log.md`, `Decisoes/Registro.md` e `Imagens/Pedidos pendentes.md`.
- O usuário escreve em português. Notas, textos do jogo e comentários também em português.

## Código
- Phaser 4 + TypeScript + Vite. Publicado no GitHub Pages, com repositório público.
- `src/logica/`: regras puras, sem Phaser e sem rede, para poder trocar o P2P por um servidor no futuro.
- `src/logica/partida.ts`: a partida como o dono da sala a vê (regras, validação de movimento, `visaoDe` filtrada por jogador).
- `src/rede/`: PeerJS. O jogo só conhece a interface `Conexao`; trocar o P2P por servidor mexe só em `sala.ts`.
- `src/cenas/`: cenas do Phaser (desenho e entrada). `src/ui.ts`: telas HTML de menu e lobby.
- Em `npm run dev`, a cena fica em `window.cena` e a partida do dono em `window.partida`, para inspeção. Para adiantar uma rodada nos testes, use `partida.fimRodada = partida.tempo + 0.1` (nunca `atualizar()` com dt grande: os bots atravessariam paredes).
- `src/config.ts`: todos os números de balanceamento. `src/textos.ts`: todos os textos de interface.
- Anti-trapaça: o dono da sala nunca envia a posição dos fugitivos para os pegadores, só os eventos de som.

## Comandos
- `npm run dev`: roda localmente.
- `npm test`: testes da lógica (node:test, sem dependências).
- `npm run build`: checa os tipos e gera `dist/`.
- `npm run planta`: gera `EchoTag-Vault/Imagens/planta-mapa.png` a partir de `src/logica/planta.ts`.
