// Cena do jogo: desenha o que o dono da sala manda e move o próprio jogador na hora (sem esperar a rede).
// Fugitivo e espectador veem o mapa e os jogadores; o pegador vê tela preta e só os ecos.
import Phaser from 'phaser';
import { CONFIG } from '../config.ts';
import { TEXTOS } from '../textos.ts';
import { PLANTA } from '../logica/planta.ts';
import { criarMapa, moverComColisao, type Mapa } from '../logica/mapa.ts';
import { lancarEco, type Eco } from '../logica/eco.ts';
import { celulaVisivel, jogadorVisivel } from '../logica/visao.ts';
import { tocar, type Som } from '../som.ts';
import type { Visao, Evento } from '../logica/partida.ts';
import type { Conexao } from '../rede/sala.ts';
import type { MsgServidor, InfoLobby } from '../rede/mensagens.ts';

type EventoEco = Extract<Evento, { t: 'eco' }>;
interface EcoVivo { eco: Eco; ox: number; oy: number; cor: number; criado: number; fim: number; tocados: EventoEco['tocados'] }
interface Anel { x: number; y: number; raio: number; criado: number }
interface Batida { x: number; y: number; vertical: boolean; criado: number }

const T = CONFIG.tile;
const R = CONFIG.raioJogador;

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
  private exibidos = new Map<string, { x: number; y: number }>(); // posições suavizadas dos outros
  private nomes = new Map<string, Phaser.GameObjects.Text>();
  private ecos: EcoVivo[] = [];
  private aneis: Anel[] = [];
  private batidas: Batida[] = [];
  private aviso = { texto: '', ate: 0 };
  private gMapa!: Phaser.GameObjects.Graphics;
  private g!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Text;
  private textoAviso!: Phaser.GameObjects.Text;
  private teclas!: Record<string, Phaser.Input.Keyboard.Key>;
  private alvoCamera = { x: 0, y: 0 };

  constructor() {
    super('jogo');
  }

  create() {
    this.mapa = criarMapa(PLANTA);
    this.gMapa = this.add.graphics();
    this.desenharMapa();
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
    this.gMapa.setVisible(true);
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
      case 'som': this.ouvir(msg.tipo, msg.x, msg.y, 1); break; // só chega ao fugitivo, e só se estiver perto
      case 'pego': this.avisar(msg.id === this.lobby?.voce ? TEXTOS.vocePego : TEXTOS.foiPego(this.nomeDe(msg.id)), 2.5); break;
      case 'fim': this.aviso.ate = 0; break; // o placar (HTML) mostra o resultado
    }
  }

  update(time: number, delta: number) {
    const dt = Math.min(0.05, delta / 1000); // limita o passo para a colisão nunca pular uma parede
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
    this.aneis = this.aneis.filter((a) => this.agora - a.criado < 0.5);
    this.batidas = this.batidas.filter((b) => this.agora - b.criado < 0.4);
    this.alvoCamera.x = this.eu.x * T;
    this.alvoCamera.y = this.eu.y * T;
    this.desenhar();
  }

  private limpar() {
    this.con = null;
    this.visao = null;
    this.lobby = null;
    this.teleporte = -1;
    this.exibidos.clear();
    this.ecos = [];
    this.aneis = [];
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
      this.aneis = [];
      this.batidas = [];
      this.gMapa.setVisible(v.eu.papel !== 'pegador');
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
    // Próprio passo: som baixo para os dois papéis e, no fugitivo, um anel. O eco de verdade quem gera é o dono da sala.
    const p = this.devagar ? CONFIG.passoDevagar : CONFIG.passoCorrida;
    this.andado += andou;
    if (this.andado >= p.distancia) {
      this.andado = 0;
      tocar('passo', CONFIG.volumeProprioPasso * (this.devagar ? 0.4 : 1), 0);
      if (!pegador) this.aneis.push({ x: m.x, y: m.y, raio: p.alcance / 4, criado: this.agora });
    }
  }

  // Som posicional: mais baixo com a distância e do lado de onde veio.
  private ouvir(som: Som, x: number, y: number, forca: number) {
    const k = 1 - Math.hypot(x - this.eu.x, y - this.eu.y) / CONFIG.alcanceAudicao;
    if (k > 0) tocar(som, forca * k * k, Phaser.Math.Clamp((x - this.eu.x) / 8, -1, 1));
  }

  private adicionarEco(e: EventoEco) {
    this.ecos.push({
      eco: lancarEco(this.mapa, e.ox, e.oy, e.alcance, e.raios, CONFIG.ricochetes),
      ox: e.ox, oy: e.oy, cor: e.cor, criado: this.agora, tocados: e.tocados,
      fim: this.agora + e.alcance / CONFIG.velSom + CONFIG.brilhoDuracao,
    });
  }

  private avisar(texto: string, segundos: number) {
    this.aviso = { texto, ate: this.agora + segundos };
  }

  private nomeDe(id: string) {
    return this.lobby?.jogadores.find((j) => j.id === id)?.nome ?? '?';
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
    g.clear();
    const v = this.visao;
    const comNome = new Set<string>();
    this.textoAviso.setVisible(this.agora < this.aviso.ate).setText(this.aviso.texto);
    if (!v || v.fase === 'lobby') {
      this.hud.setText('');
      this.esconderNomesFora(comNome);
      return;
    }
    const pegador = v.eu.papel === 'pegador';
    if (pegador) {
      for (const e of this.ecos) this.desenharEco(e);
      for (const b of this.batidas) {
        const h = CONFIG.trechoParede * T;
        g.lineStyle(2, 0xffffff, 1 - (this.agora - b.criado) / 0.4);
        if (b.vertical) g.lineBetween(b.x * T, b.y * T - h, b.x * T, b.y * T + h);
        else g.lineBetween(b.x * T - h, b.y * T, b.x * T + h, b.y * T);
      }
    } else {
      if (v.eu.papel === 'fugitivo') this.desenharNevoa();
      for (const a of this.aneis) {
        const k = (this.agora - a.criado) / 0.5;
        g.lineStyle(1, 0xffffff, 0.6 * (1 - k));
        g.strokeCircle(a.x * T, a.y * T, a.raio * T * k);
      }
    }

    // Outros jogadores: para o pegador, só os aliados (contorno fraco); para o fugitivo, quem está na linha de visão.
    for (const o of v.outros) {
      const e = this.exibidos.get(o.id)!;
      // O dono já filtra; a checagem aqui usa a posição atual, que anda na frente da do dono.
      if (v.eu.papel === 'fugitivo' && !jogadorVisivel(this.mapa, this.eu.x, this.eu.y, e.x, e.y)) continue;
      if (pegador) {
        g.lineStyle(1, o.cor, 0.5);
        g.strokeCircle(e.x * T, e.y * T, R * T);
      } else {
        this.desenharBoneco(e.x, e.y, o.cor, o.papel === 'pegador');
      }
      this.nome(o.id, o.nome, e.x, e.y, pegador ? 0.5 : 1);
      comNome.add(o.id);
    }
    const minhaCor = this.lobby?.jogadores.find((j) => j.id === this.lobby?.voce)?.cor ?? 0xffffff;
    if (pegador) {
      g.lineStyle(1, minhaCor, 0.4);
      g.strokeCircle(this.eu.x * T, this.eu.y * T, R * T);
    } else if (v.eu.papel === 'fugitivo') {
      this.desenharBoneco(this.eu.x, this.eu.y, minhaCor, false);
    }
    this.esconderNomesFora(comNome);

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

  // Placeholder até o sprite do GPT chegar: círculo na cor do jogador; pegador ganha uma faixa escura (a venda).
  private desenharBoneco(x: number, y: number, cor: number, venda: boolean) {
    this.g.fillStyle(cor, 1);
    this.g.fillCircle(x * T, y * T, R * T);
    if (venda) {
      this.g.fillStyle(0x111111, 1);
      this.g.fillRect((x - R) * T, (y - R * 0.45) * T, R * 2 * T, R * 0.5 * T);
    }
  }

  private nome(id: string, texto: string, x: number, y: number, alfa: number) {
    let t = this.nomes.get(id);
    if (!t) {
      t = this.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: '8px', color: '#ffffff' }).setOrigin(0.5, 1).setDepth(5);
      this.nomes.set(id, t);
    }
    t.setText(texto).setPosition(x * T, (y - R) * T - 2).setAlpha(alfa).setVisible(true);
  }

  private esconderNomesFora(comNome: Set<string>) {
    for (const [id, t] of this.nomes) if (!comNome.has(id)) t.setVisible(false);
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
