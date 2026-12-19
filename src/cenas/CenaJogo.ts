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
interface Pose { x: number; y: number; linha: number; andado: number }
interface Boneco { corpo: Phaser.GameObjects.Sprite; camisa: Phaser.GameObjects.Sprite; venda: Phaser.GameObjects.Sprite }

const T = CONFIG.tile;
const R = CONFIG.raioJogador;
const QUADRO = 256; // cada quadro das folhas do GPT: 32 pixels de arte em blocos de 8x8
const ESCALA_BONECO = T / QUADRO; // reduz 8x: um pixel de arte vira um pixel do jogo
const PASSO_ANIMACAO = 0.35; // blocos andados por quadro da caminhada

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
  private bonecos = new Map<string, Boneco>();
  private poses = new Map<string, Pose>();
  private ecos: EcoVivo[] = [];
  private aneis: Anel[] = [];
  private batidas: Batida[] = [];
  private aviso = { texto: '', ate: 0 };
  private fundo!: Phaser.GameObjects.Image;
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
    for (const nome of ['personagem', 'personagem-camisa', 'venda'])
      this.load.spritesheet(nome, `assets/sprites/${nome}.png`, { frameWidth: QUADRO, frameHeight: QUADRO });
  }

  create() {
    this.mapa = criarMapa(PLANTA);
    // A arte do mapa segue a planta (a colisão); ela é 1536x1024 e o mundo 60x40 blocos, então amplia 1,25x.
    this.textures.get('mapa').setFilter(Phaser.Textures.FilterMode.LINEAR); // ampliação fracionada fica mais limpa suavizada
    this.fundo = this.add.image(0, 0, 'mapa').setOrigin(0).setDisplaySize(this.mapa.largura * T, this.mapa.altura * T);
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
      case 'som': this.ouvir(msg.tipo, msg.x, msg.y, 1); break; // só chega ao fugitivo, e só se estiver perto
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
    this.poses.clear();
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

  private desenhar() {
    const g = this.g;
    g.clear();
    const v = this.visao;
    const comNome = new Set<string>();
    const comBoneco = new Set<string>();
    this.textoAviso.setVisible(this.agora < this.aviso.ate).setText(this.aviso.texto);
    if (!v || v.fase === 'lobby') {
      this.hud.setText('');
      this.esconderNomesFora(comNome);
      this.esconderBonecosFora(comBoneco);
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
        this.desenharBoneco(o.id, e.x, e.y, o.cor, o.papel === 'pegador');
        comBoneco.add(o.id);
      }
      this.nome(o.id, o.nome, e.x, e.y, pegador ? 0.5 : 1);
      comNome.add(o.id);
    }
    const minhaCor = this.lobby?.jogadores.find((j) => j.id === this.lobby?.voce)?.cor ?? 0xffffff;
    if (pegador) {
      g.lineStyle(1, minhaCor, 0.4);
      g.strokeCircle(this.eu.x * T, this.eu.y * T, R * T);
    } else if (v.eu.papel === 'fugitivo') {
      this.desenharBoneco('eu', this.eu.x, this.eu.y, minhaCor, false);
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

  // Personagem do GPT: corpo, camisa pintada na cor do jogador e, no pegador, a venda por cima.
  private desenharBoneco(id: string, x: number, y: number, cor: number, venda: boolean) {
    let b = this.bonecos.get(id);
    if (!b) {
      const sprite = (folha: string) => this.add.sprite(0, 0, folha).setScale(ESCALA_BONECO).setDepth(2);
      b = { corpo: sprite('personagem'), camisa: sprite('personagem-camisa'), venda: sprite('venda') };
      this.bonecos.set(id, b);
    }
    const quadro = this.quadroDe(id, x, y);
    for (const s of [b.corpo, b.camisa, b.venda]) s.setPosition(x * T, y * T).setFrame(quadro).setVisible(true);
    b.camisa.setTint(cor);
    b.venda.setVisible(venda);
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

  private nome(id: string, texto: string, x: number, y: number, alfa: number) {
    let t = this.nomes.get(id);
    if (!t) {
      t = this.add.text(0, 0, '', { fontFamily: 'monospace', fontSize: '8px', color: '#ffffff' }).setOrigin(0.5, 1).setDepth(5);
      this.nomes.set(id, t);
    }
    t.setText(texto).setPosition(x * T, (y - 0.45) * T).setAlpha(alfa).setVisible(true); // acima da cabeça do boneco
  }

  private esconderNomesFora(comNome: Set<string>) {
    for (const [id, t] of this.nomes) if (!comNome.has(id)) t.setVisible(false);
  }

  private esconderBonecosFora(comBoneco: Set<string>) {
    for (const [id, b] of this.bonecos)
      if (!comBoneco.has(id)) for (const s of [b.corpo, b.camisa, b.venda]) s.setVisible(false);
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
