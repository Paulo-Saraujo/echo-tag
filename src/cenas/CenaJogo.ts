// Protótipo local da mecânica de eco: você + 3 bots, sem rede.
// Tab troca entre a visão do fugitivo (mapa visível) e a do pegador (tela escura, só ecos).
// shortcut: bots andam ao acaso e "pegar" só os teleporta; a partida de verdade (infecção, rodadas) vem com o P2P.
import Phaser from 'phaser';
import { CONFIG } from '../config.ts';
import { TEXTOS } from '../textos.ts';
import { PLANTA } from '../logica/planta.ts';
import { criarMapa, moverComColisao, type Mapa } from '../logica/mapa.ts';
import { lancarEco, jogadoresTocados, type Eco, type ToqueJogador } from '../logica/eco.ts';

type Papel = 'fugitivo' | 'pegador';

interface Entidade {
  id: string; x: number; y: number; cor: number;
  andado: number; devagar: boolean; dirX: number; dirY: number; trocaDir: number;
}
interface EcoVivo { eco: Eco; ox: number; oy: number; cor: number; criado: number; fim: number; tocados: (ToqueJogador & { cor: number })[] }
interface Anel { x: number; y: number; raio: number; criado: number }
interface Batida { x: number; y: number; vertical: boolean; criado: number }

const T = CONFIG.tile;
const R = CONFIG.raioJogador;

export class CenaJogo extends Phaser.Scene {
  private mapa!: Mapa;
  private papel: Papel = 'fugitivo';
  private jogador!: Entidade;
  private bots: Entidade[] = [];
  private ecos: EcoVivo[] = [];
  private aneis: Anel[] = [];
  private batidas: Batida[] = [];
  private gMapa!: Phaser.GameObjects.Graphics;
  private g!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Text;
  private teclas!: Record<string, Phaser.Input.Keyboard.Key>;
  private alvoCamera = { x: 0, y: 0 };
  private recargaPalma = 0;
  private ultimaBatida = 0;
  private pegos = 0;
  private agora = 0;

  constructor() {
    super('jogo');
  }

  init() {
    this.papel = 'fugitivo';
    this.bots = [];
    this.ecos = [];
    this.aneis = [];
    this.batidas = [];
    this.recargaPalma = 0;
    this.pegos = 0;
  }

  create() {
    this.mapa = criarMapa(PLANTA);
    this.gMapa = this.add.graphics();
    this.desenharMapa();
    this.g = this.add.graphics();

    const nova = (id: string, p: { x: number; y: number }, cor: number): Entidade =>
      ({ id, x: p.x, y: p.y, cor, andado: 0, devagar: false, dirX: 0, dirY: 0, trocaDir: 0 });
    this.jogador = nova('voce', this.mapa.pontos('P')[0], CONFIG.cores[0]);
    const fs = this.mapa.pontos('f');
    this.bots = [1, 2, 3].map((i) => nova(`bot${i}`, fs[(i * 3) % fs.length], CONFIG.cores[i]));

    this.alvoCamera = { x: this.jogador.x * T, y: this.jogador.y * T }; // a câmera já começa no jogador
    const cam = this.cameras.main;
    cam.setBounds(0, 0, this.mapa.largura * T, this.mapa.altura * T);
    cam.startFollow(this.alvoCamera, true, 0.15, 0.15);
    this.hud = this.add.text(8, 6, '', { fontFamily: 'monospace', fontSize: '11px', color: '#ffffff' })
      .setScrollFactor(0).setDepth(10);

    const kb = this.input.keyboard!;
    this.teclas = kb.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,SHIFT,SPACE,TAB') as Record<string, Phaser.Input.Keyboard.Key>;
    kb.on('keydown-TAB', () => this.trocarPapel());
    kb.on('keydown-SPACE', () => this.palma());
    this.trocarPapel('fugitivo');
  }

  update(time: number, delta: number) {
    const dt = Math.min(0.05, delta / 1000); // limita o passo para a colisão nunca pular uma parede
    this.agora = time / 1000;
    this.moverJogador(dt);
    for (const b of this.bots) this.moverBot(b, dt);
    if (this.papel === 'pegador') this.pegarBots();
    this.recargaPalma = Math.max(0, this.recargaPalma - dt);
    this.ecos = this.ecos.filter((e) => e.fim > this.agora);
    this.aneis = this.aneis.filter((a) => this.agora - a.criado < 0.5);
    this.batidas = this.batidas.filter((b) => this.agora - b.criado < 0.4);
    this.alvoCamera.x = this.jogador.x * T;
    this.alvoCamera.y = this.jogador.y * T;
    this.desenhar();
  }

  private trocarPapel(papel: Papel = this.papel === 'fugitivo' ? 'pegador' : 'fugitivo') {
    this.papel = papel;
    this.gMapa.setVisible(papel === 'fugitivo');
    this.aneis = [];
    this.batidas = [];
  }

  private moverJogador(dt: number) {
    const k = this.teclas;
    let ix = Number(k.D.isDown || k.RIGHT.isDown) - Number(k.A.isDown || k.LEFT.isDown);
    let iy = Number(k.S.isDown || k.DOWN.isDown) - Number(k.W.isDown || k.UP.isDown);
    const len = Math.hypot(ix, iy);
    if (len === 0) return;
    ix /= len;
    iy /= len;
    const j = this.jogador;
    const pegador = this.papel === 'pegador';
    j.devagar = !pegador && k.SHIFT.isDown;
    const vel = pegador ? CONFIG.velPegador : j.devagar ? CONFIG.velDevagar : CONFIG.velCorrida;
    const m = moverComColisao(this.mapa, j.x, j.y, ix * vel * dt, iy * vel * dt, R);
    const andou = Math.hypot(m.x - j.x, m.y - j.y);
    j.x = m.x;
    j.y = m.y;
    if (pegador) {
      // Os passos do pegador não acendem nada; só a batida na parede dá um retorno.
      if ((m.bateuX || m.bateuY) && this.agora - this.ultimaBatida > CONFIG.batidaIntervalo) {
        this.ultimaBatida = this.agora;
        this.batidas.push(m.bateuX
          ? { x: j.x + Math.sign(ix) * R, y: j.y, vertical: true, criado: this.agora }
          : { x: j.x, y: j.y + Math.sign(iy) * R, vertical: false, criado: this.agora });
      }
    } else if (this.contarPasso(j, andou)) {
      const p = j.devagar ? CONFIG.passoDevagar : CONFIG.passoCorrida;
      this.aneis.push({ x: j.x, y: j.y, raio: p.alcance / 4, criado: this.agora });
    }
  }

  private moverBot(b: Entidade, dt: number) {
    b.trocaDir -= dt;
    if (b.trocaDir <= 0) {
      const parado = Math.random() < 0.2;
      const a = Math.random() * Math.PI * 2;
      b.dirX = parado ? 0 : Math.cos(a);
      b.dirY = parado ? 0 : Math.sin(a);
      b.devagar = Math.random() < 0.3;
      b.trocaDir = 1 + Math.random() * 2;
    }
    if (b.dirX === 0 && b.dirY === 0) return;
    const vel = b.devagar ? CONFIG.velDevagar : CONFIG.velCorrida;
    const m = moverComColisao(this.mapa, b.x, b.y, b.dirX * vel * dt, b.dirY * vel * dt, R);
    const andou = Math.hypot(m.x - b.x, m.y - b.y);
    b.x = m.x;
    b.y = m.y;
    if (m.bateuX || m.bateuY) b.trocaDir = 0;
    if (this.contarPasso(b, andou)) {
      const p = b.devagar ? CONFIG.passoDevagar : CONFIG.passoCorrida;
      this.emitirEco(b, p.alcance, p.raios);
    }
  }

  // Soma a distância andada e diz se completou um passo.
  private contarPasso(e: Entidade, andou: number) {
    e.andado += andou;
    const distancia = e.devagar ? CONFIG.passoDevagar.distancia : CONFIG.passoCorrida.distancia;
    if (e.andado < distancia) return false;
    e.andado = 0;
    return true;
  }

  private emitirEco(origem: Entidade, alcance: number, raios: number) {
    const eco = lancarEco(this.mapa, origem.x, origem.y, alcance, raios, CONFIG.ricochetes);
    const alvos = this.bots.filter((b) => b !== origem);
    const tocados = jogadoresTocados(eco, alvos, R)
      .map((t) => ({ ...t, cor: this.bots.find((b) => b.id === t.id)!.cor }));
    this.ecos.push({
      eco, ox: origem.x, oy: origem.y, cor: origem.cor, criado: this.agora, tocados,
      fim: this.agora + alcance / CONFIG.velSom + CONFIG.brilhoDuracao,
    });
  }

  private palma() {
    if (this.papel !== 'pegador' || this.recargaPalma > 0) return;
    this.recargaPalma = CONFIG.palma.recarga;
    this.emitirEco(this.jogador, CONFIG.palma.alcance, CONFIG.palma.raios);
  }

  private pegarBots() {
    const fs = this.mapa.pontos('f');
    for (const b of this.bots) {
      if (Math.hypot(b.x - this.jogador.x, b.y - this.jogador.y) > R * 2) continue;
      this.pegos++;
      const p = fs[Math.floor(Math.random() * fs.length)];
      b.x = p.x;
      b.y = p.y;
    }
  }

  private desenharMapa() {
    const cores: Record<string, number> = { '#': 0x9aa0b4, m: 0x7a5a3a };
    for (let y = 0; y < this.mapa.altura; y++)
      for (let x = 0; x < this.mapa.largura; x++) {
        this.gMapa.fillStyle(cores[this.mapa.celula(x, y)] ?? 0x2a2d3a, 1);
        this.gMapa.fillRect(x * T, y * T, T, T);
      }
  }

  private desenhar() {
    const g = this.g;
    const j = this.jogador;
    g.clear();
    if (this.papel === 'fugitivo') {
      for (const e of [...this.bots, j]) {
        g.fillStyle(e.cor, 1);
        g.fillCircle(e.x * T, e.y * T, R * T);
      }
      for (const a of this.aneis) {
        const k = (this.agora - a.criado) / 0.5;
        g.lineStyle(1, 0xffffff, 0.6 * (1 - k));
        g.strokeCircle(a.x * T, a.y * T, a.raio * T * k);
      }
      this.hud.setText(`${TEXTOS.fugitivo}\n${TEXTOS.ajudaFugitivo}`);
      return;
    }
    for (const e of this.ecos) this.desenharEco(e);
    for (const b of this.batidas) {
      const a = 1 - (this.agora - b.criado) / 0.4;
      const h = CONFIG.trechoParede * T;
      g.lineStyle(2, 0xffffff, a);
      if (b.vertical) g.lineBetween(b.x * T, b.y * T - h, b.x * T, b.y * T + h);
      else g.lineBetween(b.x * T - h, b.y * T, b.x * T + h, b.y * T);
    }
    g.lineStyle(1, j.cor, 0.4);
    g.strokeCircle(j.x * T, j.y * T, R * T);
    const palma = this.recargaPalma > 0 ? TEXTOS.palmaRecarga(this.recargaPalma) : TEXTOS.palmaPronta;
    this.hud.setText(`${TEXTOS.pegador} | ${palma} | ${TEXTOS.pegos(this.pegos)}\n${TEXTOS.ajudaPegador}`);
  }

  private desenharEco(e: EcoVivo) {
    const g = this.g;
    const idade = this.agora - e.criado;
    const frente = idade * CONFIG.velSom;
    // Brilho de um ponto que a frente da onda alcançou após percorrer dist: acende e some em brilhoDuracao.
    const brilho = (dist: number) => {
      const t = idade - dist / CONFIG.velSom;
      return t < 0 ? 0 : Math.max(0, 1 - t / CONFIG.brilhoDuracao);
    };

    g.lineStyle(1, 0xffffff, 0.12 * Math.max(0, 1 - idade / (e.fim - e.criado)));
    for (const s of e.eco.segmentos) {
      if (s.dist0 >= frente) continue;
      const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      const k = len === 0 ? 1 : Math.min(1, (frente - s.dist0) / len);
      g.lineBetween(s.x1 * T, s.y1 * T, (s.x1 + (s.x2 - s.x1) * k) * T, (s.y1 + (s.y2 - s.y1) * k) * T);
    }

    const h = CONFIG.trechoParede;
    for (const t of e.eco.toques) {
      const a = brilho(t.dist);
      if (a <= 0) continue;
      g.lineStyle(2, 0xffffff, a);
      if (t.vertical) g.lineBetween(t.x * T, (t.y - h) * T, t.x * T, (t.y + h) * T);
      else g.lineBetween((t.x - h) * T, t.y * T, (t.x + h) * T, t.y * T);
    }

    for (const t of e.tocados) {
      const a = brilho(t.dist);
      if (a <= 0) continue;
      g.fillStyle(t.cor, a);
      g.fillCircle(t.x * T, t.y * T, R * T);
    }

    const origem = 1 - idade / 0.4;
    if (origem > 0) {
      g.fillStyle(e.cor, origem);
      g.fillCircle(e.ox * T, e.oy * T, 3);
    }
  }
}
