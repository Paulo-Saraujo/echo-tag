// Cena do jogo: desenha o que o dono da sala manda e move o próprio jogador na hora (sem esperar a rede).
// Fugitivo e espectador veem o mapa e os jogadores; o pegador vê tela preta e só os ecos.
import Phaser from 'phaser';
import { CONFIG } from '../config.ts';
import { TEXTOS } from '../textos.ts';
import { PLANTA } from '../logica/planta.ts';
import { criarMapa, moverComColisao, pecasDeMovel, type Mapa } from '../logica/mapa.ts';
import { frenteDaOnda, lancarEco, type Eco } from '../logica/eco.ts';
import { celulaVisivel, jogadorVisivel } from '../logica/visao.ts';
import { tocar, type Som } from '../som.ts';
import { criarVisual, type Visao, type Visual, type Evento } from '../logica/partida.ts';
import type { Conexao } from '../rede/sala.ts';
import type { MsgServidor, InfoLobby } from '../rede/mensagens.ts';

type EventoEco = Extract<Evento, { t: 'eco' }>;
interface EcoVivo { eco: Eco; evento: EventoEco; doPegador: boolean; brilhoCenario: number; criado: number; fim: number }
interface Onda { eco: Eco; alcance: number; cor: number; alfa: number; criado: number }
interface Batida { x: number; y: number; vertical: boolean; criado: number }
interface Pose { x: number; y: number; linha: number; andado: number }

const T = CONFIG.tile;
const R = CONFIG.raioJogador;
const QUADRO = 256; // cada quadro das folhas do GPT: 32 pixels de arte em blocos de 8x8
const N_CAMADAS = 4; // ver camadas()
const CORES_CABELO = [0x3b2020, 0x593026, 0x804232, 0xab6044]; // cores da folha do personagem que só o cabelo usa
const VISUAL_PADRAO = criarVisual(() => 0);
const PASSO_ANIMACAO = 0.35; // blocos andados por quadro da caminhada
const CRISTAS = [1, 0.6, 0.35]; // força de cada crista da onda, da frente para trás
const DIST_CRISTAS = 0.4; // blocos entre uma crista e outra
const TRACO_ESCURO = 24; // brilho abaixo do qual um pixel da arte do mapa é traço de contorno

export class CenaJogo extends Phaser.Scene {
  private mapa!: Mapa;
  private con: Conexao | null = null;
  private visao: Visao | null = null;
  private lobby: InfoLobby | null = null;
  private eu = { x: 0, y: 0 };
  private teleporte = -1;
  private devagar = false;
  private andado = 0;
  private mudou = false;
  private ultimoEnvio = 0;
  private ultimaBatida = 0;
  private agora = 0;
  private dt = 1 / 60;
  private exibidos = new Map<string, { x: number; y: number }>(); // posições suavizadas dos outros
  private nomes = new Map<string, Phaser.GameObjects.Text>();
  private bonecos = new Map<string, Phaser.GameObjects.Sprite[]>(); // um sprite por camada
  private poses = new Map<string, Pose>();
  private ecos: EcoVivo[] = [];
  private ondas: Onda[] = [];
  private batidas: Batida[] = [];
  private aviso = { texto: '', ate: 0 };
  private fundo!: Phaser.GameObjects.Image;
  private pecas!: ReturnType<typeof pecasDeMovel>;
  private contornosMovel: (Phaser.GameObjects.Image | undefined)[] = []; // um por peça de móvel
  private brilhoPeca: number[] = [];
  private fantasmas: Phaser.GameObjects.Sprite[] = []; // contornos de jogador na tela do pegador
  private nFantasmas = 0;
  private g!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Text;
  private textoAviso!: Phaser.GameObjects.Text;
  private teclas!: Record<string, Phaser.Input.Keyboard.Key>;
  private alvoCamera = { x: 0, y: 0 };

  constructor() {
    super('jogo');
  }

  preload() {
    this.load.image('mapa', 'assets/imagens/mapa-casa.png');
    const { corte, roupa, acessorio } = CONFIG.visual;
    for (const nome of ['personagem', 'personagem-careca', 'personagem-camisa', 'venda', ...corte, ...roupa, ...acessorio].filter(Boolean))
      this.load.spritesheet(nome, `assets/sprites/${nome}.png`, { frameWidth: QUADRO, frameHeight: QUADRO });
  }

  create() {
    this.mapa = criarMapa(PLANTA);
    // A arte do mapa segue a planta (a colisão); ela é 1536x1024 e o mundo 60x40 blocos, então amplia 1,25x.
    this.textures.get('mapa').setFilter(Phaser.Textures.FilterMode.LINEAR); // ampliação fracionada fica mais limpa suavizada
    this.fundo = this.add.image(0, 0, 'mapa').setOrigin(0).setDisplaySize(this.mapa.largura * T, this.mapa.altura * T);
    this.pecas = pecasDeMovel(this.mapa);
    this.brilhoPeca = new Array(this.pecas.total).fill(0);
    this.criarContornosMoveis();
    this.criarContornoBoneco();
    this.criarFolhaCinza('cabelo', 'personagem', CORES_CABELO);
    this.criarFolhaCinza('venda-cinza', 'venda');
    this.g = this.add.graphics();
    this.hud = this.add.text(8, 6, '', { fontFamily: 'monospace', fontSize: '11px', color: '#ffffff' })
      .setScrollFactor(0).setDepth(10);
    this.textoAviso = this.add.text(CONFIG.telaLargura / 2, 60, '', {
      fontFamily: 'monospace', fontSize: '16px', color: '#ffffff', backgroundColor: '#000000aa', padding: { x: 8, y: 4 },
    }).setOrigin(0.5).setScrollFactor(0).setDepth(10);

    const p = this.mapa.pontos('P')[0];
    this.eu = { x: p.x, y: p.y };
    this.alvoCamera = { x: p.x * T, y: p.y * T };
    const cam = this.cameras.main;
    cam.setBounds(0, 0, this.mapa.largura * T, this.mapa.altura * T);
    cam.startFollow(this.alvoCamera, true, 0.15, 0.15);

    const kb = this.input.keyboard!;
    this.teclas = kb.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,SHIFT,SPACE,TAB,ESC') as Record<string, Phaser.Input.Keyboard.Key>;
    kb.on('keydown-ESC', () => this.game.events.emit('sair-sala'));
    kb.on('keydown-TAB', () => this.lobby?.treino && this.con?.enviar({ t: 'trocarPapel' }));
    kb.on('keydown-SPACE', () => this.visao?.eu.papel === 'pegador' && this.con?.enviar({ t: 'palma' }));
    this.teclado(false);
    if (import.meta.env.DEV) Object.assign(window, { cena: this }); // para inspecionar no console durante testes
    this.game.events.emit('cena-pronta', this);
  }

  // Com o menu aberto o teclado fica livre para digitar nos campos.
  teclado(ativo: boolean) {
    const kb = this.input.keyboard!;
    kb.enabled = ativo;
    if (ativo) kb.enableGlobalCapture();
    else kb.disableGlobalCapture().resetKeys();
  }

  conectar(con: Conexao) {
    this.limpar();
    this.con = con;
  }

  desconectar() {
    this.limpar();
    this.fundo.setVisible(true);
  }

  receber(msg: MsgServidor) {
    switch (msg.t) {
      case 'lobby': this.lobby = msg; break;
      case 'estado': this.receberEstado(msg); break;
      case 'eco':
        if (this.visao?.eu.papel === 'pegador') {
          this.adicionarEco(msg);
          this.ouvir(msg.palma ? 'palma' : 'passo', msg.ox, msg.oy, msg.palma ? 1 : msg.alcance / CONFIG.passoCorrida.alcance);
        }
        break;
      case 'som': // só chega ao fugitivo, e só se estiver perto
        this.ouvir(msg.tipo, msg.x, msg.y, 1);
        if (msg.de) { // a própria palma obrigatória, por ter ficado parado
          this.soltarOnda(msg.x, msg.y, CONFIG.parado.alcance, this.minhaCor(), 1);
          this.avisar(TEXTOS.palmaObrigatoria, 2);
        }
        break;
      case 'pego': this.avisar(msg.id === this.lobby?.voce ? TEXTOS.vocePego : TEXTOS.foiPego(this.nomeDe(msg.id)), 2.5); break;
      case 'fim': this.aviso.ate = 0; break; // o placar (HTML) mostra o resultado
    }
  }

  update(time: number, delta: number) {
    const dt = Math.min(0.05, delta / 1000); // limita o passo para a colisão nunca pular uma parede
    this.dt = dt;
    this.agora = time / 1000;
    const v = this.visao;
    if (v) {
      const podeAndar = v.fase === 'jogando' && v.eu.papel !== 'espectador' && v.eu.congelado <= 0 && this.input.keyboard!.enabled;
      if (podeAndar) this.moverEu(dt, v.eu.papel === 'pegador');
      if (this.mudou && this.agora - this.ultimoEnvio >= CONFIG.tickRede) {
        this.con?.enviar({ t: 'pos', x: this.eu.x, y: this.eu.y, devagar: this.devagar, tp: this.teleporte });
        this.ultimoEnvio = this.agora;
        this.mudou = false;
      }
      for (const o of v.outros) {
        const e = this.exibidos.get(o.id)!;
        const k = Math.hypot(o.x - e.x, o.y - e.y) > 3 ? 1 : Math.min(1, dt * 15); // longe demais = teleporte, pula direto
        e.x += (o.x - e.x) * k;
        e.y += (o.y - e.y) * k;
      }
    }
    this.ecos = this.ecos.filter((e) => e.fim > this.agora);
    this.ondas = this.ondas.filter((o) => (this.agora - o.criado) * CONFIG.velSom < o.alcance + CRISTAS.length * DIST_CRISTAS);
    this.batidas = this.batidas.filter((b) => this.agora - b.criado < 0.4);
    this.alvoCamera.x = this.eu.x * T;
    this.alvoCamera.y = this.eu.y * T;
    this.desenhar();
    this.mostrarContornos();
  }

  private limpar() {
    this.con = null;
    this.visao = null;
    this.lobby = null;
    this.teleporte = -1;
    this.exibidos.clear();
    this.poses.clear();
    this.ecos = [];
    this.ondas = [];
    this.batidas = [];
    this.aviso.ate = 0;
  }

  private receberEstado(v: Visao) {
    const trocouPapel = this.visao?.eu.papel !== v.eu.papel;
    this.visao = v;
    if (v.eu.corrigir || v.eu.teleporte !== this.teleporte) {
      this.eu.x = v.eu.x;
      this.eu.y = v.eu.y;
      this.teleporte = v.eu.teleporte;
      this.andado = 0;
      this.cameras.main.centerOn(this.eu.x * T, this.eu.y * T); // sem deslizar a câmera pelo mapa
    }
    if (trocouPapel) {
      this.ecos = [];
      this.ondas = [];
      this.batidas = [];
      this.fundo.setVisible(v.eu.papel !== 'pegador');
    }
    const ids = new Set(v.outros.map((o) => o.id));
    for (const id of this.exibidos.keys()) if (!ids.has(id)) this.exibidos.delete(id);
    for (const o of v.outros) if (!this.exibidos.has(o.id)) this.exibidos.set(o.id, { x: o.x, y: o.y });
  }

  private moverEu(dt: number, pegador: boolean) {
    const k = this.teclas;
    let ix = Number(k.D.isDown || k.RIGHT.isDown) - Number(k.A.isDown || k.LEFT.isDown);
    let iy = Number(k.S.isDown || k.DOWN.isDown) - Number(k.W.isDown || k.UP.isDown);
    const len = Math.hypot(ix, iy);
    if (len === 0) return;
    ix /= len;
    iy /= len;
    this.devagar = !pegador && k.SHIFT.isDown;
    const vel = pegador ? CONFIG.velPegador : this.devagar ? CONFIG.velDevagar : CONFIG.velCorrida;
    const m = moverComColisao(this.mapa, this.eu.x, this.eu.y, ix * vel * dt, iy * vel * dt, R);
    const andou = Math.hypot(m.x - this.eu.x, m.y - this.eu.y);
    this.eu.x = m.x;
    this.eu.y = m.y;
    this.mudou ||= andou > 0;
    // Os passos do pegador não acendem nada; só a batida na parede dá um retorno.
    if (pegador && (m.bateuX || m.bateuY) && this.agora - this.ultimaBatida > CONFIG.batidaIntervalo) {
      this.ultimaBatida = this.agora;
      this.batidas.push(m.bateuX
        ? { x: m.x + Math.sign(ix) * R, y: m.y, vertical: true, criado: this.agora }
        : { x: m.x, y: m.y + Math.sign(iy) * R, vertical: false, criado: this.agora });
    }
    // Próprio passo: som baixo para os dois papéis e, no fugitivo, a onda. O eco de verdade quem gera é o dono da sala.
    const p = this.devagar ? CONFIG.passoDevagar : CONFIG.passoCorrida;
    this.andado += andou;
    if (this.andado >= p.distancia) {
      this.andado = 0;
      tocar('passo', CONFIG.volumeProprioPasso * (this.devagar ? 0.4 : 1), 0);
      if (!pegador) this.soltarOnda(m.x, m.y, p.alcance, this.minhaCor(), 0.5); // mostra até onde o próprio barulho chega
    }
  }

  // Som posicional: mais baixo com a distância e do lado de onde veio.
  private ouvir(som: Som, x: number, y: number, forca: number) {
    const k = 1 - Math.hypot(x - this.eu.x, y - this.eu.y) / CONFIG.alcanceAudicao;
    if (k > 0) tocar(som, forca * k * k, Phaser.Math.Clamp((x - this.eu.x) / 8, -1, 1));
  }

  private adicionarEco(e: EventoEco) {
    const doPegador = e.origem === this.lobby?.voce || this.exibidos.has(e.origem); // o pegador só tem na tela a si e aos aliados
    const brilhoCenario = doPegador ? CONFIG.palma.brilho : CONFIG.brilhoDuracao;
    this.ecos.push({
      eco: lancarEco(this.mapa, e.ox, e.oy, e.alcance, e.raios, CONFIG.ricochetes),
      evento: e, doPegador, brilhoCenario, criado: this.agora, fim: this.agora + e.alcance / CONFIG.velSom + brilhoCenario,
    });
    this.soltarOnda(e.ox, e.oy, e.alcance, e.cor, 1);
  }

  private soltarOnda(x: number, y: number, alcance: number, cor: number, alfa: number) {
    this.ondas.push({ eco: lancarEco(this.mapa, x, y, alcance, CONFIG.raiosOnda, CONFIG.ricochetes), alcance, cor, alfa, criado: this.agora });
  }

  private minhaCor() {
    return this.lobby?.jogadores.find((j) => j.id === this.lobby?.voce)?.cor ?? 0xffffff;
  }

  private avisar(texto: string, segundos: number) {
    this.aviso = { texto, ate: this.agora + segundos };
  }

  private visualDe(id: string | undefined) {
    return this.lobby?.jogadores.find((j) => j.id === id)?.visual ?? VISUAL_PADRAO;
  }

  private nomeDe(id: string) {
    return this.lobby?.jogadores.find((j) => j.id === id)?.nome ?? '?';
  }

  private desenhar() {
    const g = this.g;
    g.clear();
    this.nFantasmas = 0;
    this.brilhoPeca.fill(0);
    const v = this.visao;
    const comNome = new Set<string>();
    const comBoneco = new Set<string>();
    const parado = v?.eu.parado ?? 0;
    this.textoAviso.setVisible(parado > 0 || this.agora < this.aviso.ate).setText(parado > 0 ? TEXTOS.mudeDeLugar(parado) : this.aviso.texto);
    if (!v || v.fase === 'lobby') {
      this.hud.setText('');
      this.esconderNomesFora(comNome);
      this.esconderBonecosFora(comBoneco);
      return;
    }
    const pegador = v.eu.papel === 'pegador';
    if (v.eu.papel === 'fugitivo') this.desenharNevoa();
    for (const o of this.ondas) this.desenharOnda(o);
    if (pegador) {
      for (const e of this.ecos) this.desenharEco(e);
      for (const b of this.batidas) {
        const h = CONFIG.trechoParede * T;
        g.lineStyle(2, 0xffffff, 1 - (this.agora - b.criado) / 0.4);
        if (b.vertical) g.lineBetween(b.x * T, b.y * T - h, b.x * T, b.y * T + h);
        else g.lineBetween(b.x * T - h, b.y * T, b.x * T + h, b.y * T);
      }
    }

    // Outros jogadores: para o pegador, só os aliados (contorno fraco); para o fugitivo, quem está na linha de visão.
    for (const o of v.outros) {
      const e = this.exibidos.get(o.id)!;
      // O dono já filtra; a checagem aqui usa a posição atual, que anda na frente da do dono.
      if (v.eu.papel === 'fugitivo' && !jogadorVisivel(this.mapa, this.eu.x, this.eu.y, e.x, e.y)) continue;
      if (pegador) {
        this.contorno(e.x, e.y, this.quadroDe(o.id, e.x, e.y), o.cor, 0.5);
      } else {
        this.desenharBoneco(o.id, e.x, e.y, this.camadas(o.cor, this.visualDe(o.id), o.papel === 'pegador'));
        comBoneco.add(o.id);
      }
      // Nome em vermelho para quem foge: a venda pode ter a cor do cabelo e passar despercebida.
      this.nome(o.id, o.nome, e.x, e.y, pegador ? 0.5 : 1, !pegador && o.papel === 'pegador' ? 0xff6b6b : 0xffffff);
      comNome.add(o.id);
    }
    const minhaCor = this.minhaCor();
    if (pegador) {
      this.contorno(this.eu.x, this.eu.y, this.quadroDe('eu', this.eu.x, this.eu.y), minhaCor, 0.4);
    } else if (v.eu.papel === 'fugitivo') {
      this.desenharBoneco('eu', this.eu.x, this.eu.y, this.camadas(minhaCor, this.visualDe(this.lobby?.voce), false));
      comBoneco.add('eu');
    }
    this.esconderNomesFora(comNome);
    this.esconderBonecosFora(comBoneco);

    const papel = pegador ? TEXTOS.pegador : v.eu.papel === 'fugitivo' ? TEXTOS.fugitivo : TEXTOS.espectador;
    const status = pegador
      ? v.eu.congelado > 0 ? TEXTOS.congelado(v.eu.congelado) : v.eu.palma > 0 ? TEXTOS.palmaRecarga(v.eu.palma) : TEXTOS.palmaPronta
      : '';
    const treino = this.lobby?.treino;
    const linha1 = [papel, !treino && TEXTOS.rodadaCurta(v.rodada, v.total), v.restante !== null && TEXTOS.tempo(v.restante),
      !treino && TEXTOS.restantes(v.fugitivos), status]
      .filter(Boolean).join(' | ');
    const ajuda = v.eu.papel === 'espectador' ? '' : (pegador ? TEXTOS.ajudaPegador : TEXTOS.ajudaFugitivo) + (this.lobby?.treino ? TEXTOS.ajudaTreino : '');
    this.hud.setText(`${linha1}\n${ajuda}`);
  }

  // Linha de visão: escurece os blocos da tela que o fugitivo não enxerga (o mapa ainda aparece de leve).
  private desenharNevoa() {
    const c = this.cameras.main.worldView;
    this.g.fillStyle(0x000000, 0.75);
    for (let ty = Math.floor(c.y / T); ty < Math.ceil(c.bottom / T); ty++)
      for (let tx = Math.floor(c.x / T); tx < Math.ceil(c.right / T); tx++)
        if (!celulaVisivel(this.mapa, this.eu.x, this.eu.y, tx, ty)) this.g.fillRect(tx * T, ty * T, T, T);
  }

  // Camadas do boneco, de baixo para cima: folha e cor. O jogo e a prévia do lobby usam a mesma lista.
  private camadas(cor: number, visual: Visual, pegador: boolean): [string, number][] {
    const opcoes = CONFIG.visual;
    const corte = opcoes.corte[visual.corte], roupa = opcoes.roupa[visual.roupa], acessorio = opcoes.acessorio[visual.acessorio];
    const corCabelo = opcoes.cabelo[visual.cabelo], corAcessorio = opcoes.venda[visual.venda];
    const camadas: [string, number][] = [[corte ? 'personagem-careca' : 'personagem', 0xffffff], [roupa || 'personagem-camisa', cor]];
    // No cabelo e na venda originais, a cor 0 é a do próprio desenho: usa sem pintar.
    if (corte) camadas.push([corte, corCabelo]);
    else if (visual.cabelo) camadas.push(['cabelo', corCabelo]);
    if (pegador) camadas.push(acessorio ? [acessorio, corAcessorio] : visual.venda ? ['venda-cinza', corAcessorio] : ['venda', 0xffffff]);
    return camadas;
  }

  private desenharBoneco(id: string, x: number, y: number, camadas: [string, number][]) {
    let b = this.bonecos.get(id);
    if (!b) this.bonecos.set(id, (b = Array.from({ length: N_CAMADAS }, () => this.add.sprite(0, 0, 'personagem').setDepth(2))));
    const quadro = this.quadroDe(id, x, y);
    b.forEach((s, i) => {
      s.setVisible(i < camadas.length);
      if (i >= camadas.length) return;
      const [folha, cor] = camadas[i];
      s.setTexture(folha, quadro).setScale(T / s.frame.width).setPosition(x * T, y * T).setTint(cor);
    });
  }

  // Boneco parado de frente num canvas comum, para a prévia do lobby.
  retrato(cor: number, visual: Visual, pegador: boolean) {
    const novo = () => Object.assign(document.createElement('canvas'), { width: T, height: T });
    const saida = novo();
    for (const [folha, tinta] of this.camadas(cor, visual, pegador)) {
      const f = this.textures.getFrame(folha, 1)!;
      const c = novo();
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      const desenhar = () => ctx.drawImage(f.source.image as CanvasImageSource, f.cutX, f.cutY, f.cutWidth, f.cutHeight, 0, 0, T, T);
      desenhar();
      ctx.globalCompositeOperation = 'multiply'; // o mesmo que setTint
      ctx.fillStyle = `#${tinta.toString(16).padStart(6, '0')}`;
      ctx.fillRect(0, 0, T, T);
      ctx.globalCompositeOperation = 'destination-in'; // multiply também pinta o fundo; recorta de volta
      desenhar();
      saida.getContext('2d')!.drawImage(c, 0, 0);
    }
    return saida;
  }

  // Direção pela última passada (linhas da folha: baixo, esquerda, direita, cima) e quadro pela distância andada.
  private quadroDe(id: string, x: number, y: number) {
    let p = this.poses.get(id);
    if (!p) this.poses.set(id, (p = { x, y, linha: 0, andado: 0 }));
    const dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy);
    p.x = x;
    p.y = y;
    // Parado também quando a posição suavizada só escorrega entre dois pacotes da rede; o ciclo não recomeça por isso.
    if (d > 1 || d / this.dt < 0.8) return p.linha * 4 + 1; // quadro 1: pernas juntas
    p.linha = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 1 : 2) : dy > 0 ? 0 : 3;
    p.andado += d;
    return p.linha * 4 + (Math.floor(p.andado / PASSO_ANIMACAO) % 4);
  }

  // Som se espalhando: cristas na cor de quem fez o barulho, que batem nas paredes e enfraquecem até o fim do alcance.
  private desenharOnda(o: Onda) {
    const frente = (this.agora - o.criado) * CONFIG.velSom;
    CRISTAS.forEach((forca, i) => {
      const dist = frente - i * DIST_CRISTAS;
      if (dist <= 0 || dist >= o.alcance) return;
      this.g.lineStyle(CRISTAS.length - i, o.cor, o.alfa * forca * (1 - (dist / o.alcance) ** 2)); // some só no fim do alcance
      this.g.beginPath();
      let ant: { x2: number; y2: number } | undefined;
      for (const l of frenteDaOnda(o.eco, dist)) {
        if (l.x1 !== ant?.x2 || l.y1 !== ant.y2) this.g.moveTo(l.x1 * T, l.y1 * T); // onde a onda se partiu
        this.g.lineTo(l.x2 * T, l.y2 * T);
        ant = l;
      }
      this.g.strokePath();
    });
  }

  // Contorno de jogador na tela do pegador, na cor dele.
  private contorno(x: number, y: number, quadro: number, cor: number, alfa: number) {
    let s = this.fantasmas[this.nFantasmas];
    if (!s) this.fantasmas.push((s = this.add.sprite(0, 0, 'contorno').setDepth(2)));
    this.nFantasmas++;
    s.setPosition(x * T, y * T).setFrame(quadro).setTint(cor).setAlpha(alfa).setVisible(true);
  }

  private mostrarContornos() {
    this.contornosMovel.forEach((c, p) => c?.setVisible(this.brilhoPeca[p] > 0).setAlpha(this.brilhoPeca[p]));
    for (let i = this.nFantasmas; i < this.fantasmas.length; i++) this.fantasmas[i].setVisible(false);
  }

  // Contorno dos móveis tirado da própria arte do mapa: os traços escuros dentro e em volta dos blocos de cada peça,
  // menos a beirada das paredes (a parede pintada invade um pouco o bloco vizinho). Roda uma vez, ao abrir o jogo.
  private criarContornosMoveis() {
    const img = this.textures.get('mapa').getSourceImage() as HTMLImageElement;
    const W = img.width, H = img.height, s = W / this.mapa.largura; // pixels da arte por bloco
    const tela = document.createElement('canvas');
    tela.width = W;
    tela.height = H;
    const ctx = tela.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, W, H).data;
    const pontos: number[][] = Array.from({ length: this.pecas.total }, () => []);
    const distCelula = (cx: number, cy: number, fx: number, fy: number) =>
      Math.hypot(Math.max(cx - fx, 0, fx - cx - 1), Math.max(cy - fy, 0, fy - cy - 1));
    for (let py = 0; py < H; py++)
      for (let px = 0; px < W; px++) {
        const i = (py * W + px) * 4;
        if (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2] >= TRACO_ESCURO) continue;
        const fx = px / s, fy = py / s, tx = Math.floor(fx), ty = Math.floor(fy);
        let peca = -1, melhor = Infinity, parede = false;
        for (let j = -1; j <= 1; j++)
          for (let k = -1; k <= 1; k++) {
            const dist = distCelula(tx + k, ty + j, fx, fy);
            if (this.mapa.celula(tx + k, ty + j) === '#' && dist < 0.25) parede = true;
            const p = this.pecas.peca(tx + k, ty + j);
            if (p >= 0 && dist < melhor) [peca, melhor] = [p, dist];
          }
        if (peca >= 0 && !parede) pontos[peca].push(px, py);
      }
    const escala = T / s;
    pontos.forEach((pts, p) => {
      if (!pts.length) return; // sem traço achado: essa peça continua acendendo pelos trechos, como parede
      let x0 = Infinity, y0 = Infinity, x1 = 0, y1 = 0;
      for (let i = 0; i < pts.length; i += 2) {
        x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
        y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
      }
      const c = document.createElement('canvas');
      c.width = x1 - x0 + 1;
      c.height = y1 - y0 + 1;
      const cc = c.getContext('2d')!;
      const dados = cc.createImageData(c.width, c.height);
      for (let i = 0; i < pts.length; i += 2) dados.data.fill(255, ((pts[i + 1] - y0) * c.width + pts[i] - x0) * 4, ((pts[i + 1] - y0) * c.width + pts[i] - x0) * 4 + 4);
      cc.putImageData(dados, 0, 0);
      this.textures.addCanvas(`movel-${p}`, c)!.setFilter(Phaser.Textures.FilterMode.LINEAR);
      this.contornosMovel[p] = this.add.image(x0 * escala, y0 * escala, `movel-${p}`).setOrigin(0).setScale(escala).setDepth(1).setVisible(false);
    });
  }

  // Contorno do personagem (a borda de cada quadro, por dentro e por fora: 2 pixels, para combinar com o traço dos móveis),
  // em branco, para pintar na cor de cada jogador.
  private criarContornoBoneco() {
    const { ctx, d, L } = this.reduzirFolha('personagem');
    const opaco = (x: number, y: number, qx: number, qy: number) =>
      Math.floor(x / T) === qx && Math.floor(y / T) === qy && x >= 0 && y >= 0 && d[(y * L + x) * 4 + 3] > 128;
    const saida = ctx.createImageData(L, L);
    for (let y = 0; y < L; y++)
      for (let x = 0; x < L; x++) {
        const qx = Math.floor(x / T), qy = Math.floor(y / T);
        const dentro = opaco(x, y, qx, qy);
        if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => opaco(x + a, y + b, qx, qy) !== dentro))
          saida.data.fill(255, (y * L + x) * 4, (y * L + x) * 4 + 4);
      }
    this.registrarFolha('contorno', ctx, saida);
  }

  // Folha em tons de cinza, com o tom mais claro em branco, para o jogo pintar com setTint. Com cores, só esses pixels entram.
  private criarFolhaCinza(nome: string, origem: string, cores?: number[]) {
    const { ctx, d, L } = this.reduzirFolha(origem);
    const saida = ctx.createImageData(L, L);
    const tons = new Map<number, number>(); // pixel -> brilho
    for (let i = 0; i < d.length; i += 4)
      if (d[i + 3] > 128 && (!cores || cores.includes((d[i] << 16) | (d[i + 1] << 8) | d[i + 2])))
        tons.set(i, 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]);
    let maximo = 1;
    for (const t of tons.values()) maximo = Math.max(maximo, t);
    for (const [i, t] of tons) {
      saida.data.fill((t / maximo) ** 0.6 * 255, i, i + 3); // clareia os tons médios: a arte é escura, e as cores claras sairiam sujas
      saida.data[i + 3] = 255;
    }
    this.registrarFolha(nome, ctx, saida);
  }

  // Folha do GPT reduzida 8x: 4x4 quadros de 32 pixels.
  private reduzirFolha(nome: string) {
    const L = 4 * T;
    const c = Object.assign(document.createElement('canvas'), { width: L, height: L });
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.textures.get(nome).getSourceImage() as HTMLImageElement, 0, 0, L, L);
    return { ctx, d: ctx.getImageData(0, 0, L, L).data, L };
  }

  private registrarFolha(nome: string, ctx: CanvasRenderingContext2D, pixels: ImageData) {
    ctx.putImageData(pixels, 0, 0);
    const tex = this.textures.addCanvas(nome, ctx.canvas)!;
    for (let q = 0; q < 16; q++) tex.add(q, 0, (q % 4) * T, Math.floor(q / 4) * T, T, T);
  }

  private nome(id: string, texto: string, x: number, y: number, alfa: number, cor: number) {
    let t = this.nomes.get(id);
    if (!t) {
      t = this.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: '8px', color: '#ffffff' }).setOrigin(0.5, 1).setDepth(5);
      this.nomes.set(id, t);
    }
    t.setText(texto).setPosition(x * T, (y - 0.45) * T).setAlpha(alfa).setTint(cor).setVisible(true); // acima da cabeça do boneco
  }

  private esconderNomesFora(comNome: Set<string>) {
    for (const [id, t] of this.nomes) if (!comNome.has(id)) t.setVisible(false);
  }

  private esconderBonecosFora(comBoneco: Set<string>) {
    for (const [id, b] of this.bonecos)
      if (!comBoneco.has(id)) for (const s of b) s.setVisible(false);
  }

  private desenharEco(e: EcoVivo) {
    const g = this.g;
    const idade = this.agora - e.criado;
    // Brilho de um ponto que a frente da onda alcançou após percorrer dist: acende e some em duracao.
    const brilho = (dist: number, duracao: number) => {
      const t = idade - dist / CONFIG.velSom;
      return t < 0 ? 0 : Math.max(0, 1 - t / duracao);
    };

    const h = CONFIG.trechoParede;
    for (const t of e.eco.toques) {
      const a = brilho(t.dist, e.brilhoCenario);
      if (a <= 0) continue;
      const p = this.pecas.peca(t.cx, t.cy);
      if (this.contornosMovel[p]) { // móvel: acende o contorno da peça inteira, não só o trecho
        this.brilhoPeca[p] = Math.max(this.brilhoPeca[p], a);
        continue;
      }
      g.lineStyle(2, 0xffffff, a);
      if (t.vertical) g.lineBetween(t.x * T, (t.y - h) * T, t.x * T, (t.y + h) * T);
      else g.lineBetween((t.x - h) * T, t.y * T, (t.x + h) * T, t.y * T);
    }

    for (const t of e.evento.tocados) {
      const a = brilho(t.dist, CONFIG.brilhoDuracao);
      if (a > 0) this.contorno(t.x, t.y, t.dir * 4 + 1, t.cor, a); // parado, virado para onde andava
    }

    // Quem fez o barulho pisca no lugar dele. Pegador que bateu palma não precisa: já aparece sempre na tela.
    const { ox, oy, dir, cor, palma } = e.evento;
    const origem = 1 - idade / (palma ? CONFIG.brilhoDuracao : 0.4);
    if (!e.doPegador && origem > 0) this.contorno(ox, oy, dir * 4 + 1, cor, origem);
  }
}
