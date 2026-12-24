// Todos os números de balanceamento. Distâncias em blocos, tempos em segundos.
export const CONFIG = {
  tile: 32,
  telaLargura: 640,
  telaAltura: 360,

  raioJogador: 0.35,
  velCorrida: 4,
  velDevagar: 2, // 50% da corrida
  velPegador: 4.2, // 105% da corrida

  // distancia = quanto andar entre um passo e outro; alcance e raios = tamanho da onda
  passoCorrida: { distancia: 1.1, alcance: 7, raios: 48 },
  passoDevagar: { distancia: 2.2, alcance: 2.5, raios: 24 },
  palma: { recarga: 8, alcance: 4, raios: 72, brilho: 2.5 }, // brilho: segundos que móveis e paredes ficam acesos, para dar tempo de memorizar
  // Fugitivo que não se afasta mais que raio em limite segundos bate palma sem querer; os últimos aviso segundos têm contagem na tela.
  // Com um pegador a até pausa blocos (mesmo atrás da parede) o tempo não corre, para ninguém ficar de tocaia esperando a palma.
  parado: { raio: 4, limite: 20, aviso: 5, pausa: 8, alcance: 10, raios: 96 },
  ricochetes: 2,

  velSom: 12, // velocidade visual da frente da onda
  raiosOnda: 90, // só para o desenho da onda (mais que isso pesa com muita gente correndo); o que o eco revela depende dos raios de cada som
  brilhoDuracao: 1.5, // quanto tempo um ponto aceso leva para sumir
  trechoParede: 0.35, // metade do comprimento do trecho de parede que acende
  batidaIntervalo: 0.3, // intervalo mínimo entre brilhos de batida na parede

  // Partida
  maxJogadores: 10,
  minJogadores: 3,
  segundoPegadorCom: 7, // a partir de quantos jogadores começam 2 pegadores
  duracaoRodada: 240,
  congelamentoInicial: 10,
  congelamentoInfectado: 2,
  telaFim: 6, // segundos mostrando o placar entre uma rodada e outra
  telaFinal: 12, // segundos mostrando o placar final antes de voltar ao lobby
  rodadasPadrao: 5,
  maxRodadas: 10,
  pontosSobreviver: 150, // para cada fugitivo vivo quando o tempo acaba
  pontosCaptura: 50, // para quem pegou
  alcanceAudicao: 14, // blocos até onde um passo ou palma ainda se ouve (o volume cai com a distância)
  volumeProprioPasso: 0.25, // o próprio passo soa baixo, só como retorno
  alcanceVisao: 12, // blocos que o fugitivo enxerga (a tela mostra uns 10 para cada lado)
  tempoReconexao: 30, // segundos que quem caiu no meio da partida tem para voltar com o mesmo papel e pontos

  // Rede
  tickRede: 0.05, // o dono da sala manda o estado 20 vezes por segundo
  folgaVelocidade: 1.2, // tolerância da checagem de velocidade (atraso de rede)

  // Paleta fixa dos 10 jogadores: distintas entre si e do branco do cenário.
  cores: [0xff4d4d, 0x4d7dff, 0xffe14d, 0x3dff8b, 0xff9a3d, 0xa06dff, 0x3de8ff, 0xff5ce1, 0xa8ff3d, 0xff8fb1],

  // Visual escolhido no lobby: cada jogador guarda a posição escolhida em cada lista. Só aparência; quem identifica o jogador é a camisa.
  visual: {
    // Cores do tom mais claro; os tons escuros saem da arte. A primeira de cada lista é a cor original do desenho.
    cabelo: [0xab6044, 0x565066, 0xf2cc62, 0xe8662c, 0xeeeef5, 0x5aa0ff, 0xff8ac8, 0x62d06a],
    venda: [0xed3841, 0x4d8dff, 0x3fc45f, 0xa060f0, 0xff9838, 0xff80c0, 0xffdc50, 0xf0f0f5], // cor do acessório do pegador
    // Formatos: folhas em public/assets/sprites. O primeiro, vazio, é o desenho original (cabelo do personagem, camiseta e venda).
    corte: ['', 'cabelo-cacheado', 'cabelo-rabo', 'cabelo-espetado'],
    roupa: ['', 'roupa-moletom', 'roupa-listrada', 'roupa-jaqueta'],
    acessorio: ['', 'acessorio-oculos', 'acessorio-mascara', 'acessorio-balde'],
  },
};
