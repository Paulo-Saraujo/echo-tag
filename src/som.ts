// Sons com Web Audio: volume e lado (esquerda/direita) por chamada.
// Usa public/sons/<nome>.ogg quando o arquivo existe; até lá, um som provisório gerado aqui (placeholder, como os círculos).
export type Som = 'passo' | 'palma';

let ctx: AudioContext | null = null;
let sons: Record<Som, AudioBuffer>;

// Ruído filtrado com um envelope: suavizar menor = mais abafado.
function ruido(c: AudioContext, segundos: number, suavizar: number, envelope: (t: number) => number) {
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * segundos), c.sampleRate);
  const d = buf.getChannelData(0);
  let y = 0;
  for (let i = 0; i < d.length; i++) {
    y += (Math.random() * 2 - 1 - y) * suavizar;
    d[i] = y * envelope(i / c.sampleRate);
  }
  return buf;
}

// Criado só no primeiro som: depois de um clique na página o navegador já libera o áudio.
function iniciar(): AudioContext {
  const c = new AudioContext();
  sons = {
    passo: ruido(c, 0.09, 0.08, (t) => 4 * Math.exp(-t * 45)), // baque curto e grave
    palma: ruido(c, 0.15, 0.6, (t) => [0, 0.008, 0.016].reduce((s, a) => s + (t >= a ? Math.exp(-(t - a) * 60) : 0), 0) * 0.7), // estalo
  };
  for (const nome of Object.keys(sons) as Som[]) {
    fetch(`sons/${nome}.ogg`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then((b) => c.decodeAudioData(b))
      .then((b) => (sons[nome] = b))
      .catch(() => {}); // sem o arquivo, fica o provisório
  }
  return c;
}

export function tocar(som: Som, volume: number, lado: number) {
  ctx ??= iniciar();
  if (ctx.state === 'suspended') void ctx.resume();
  const fonte = ctx.createBufferSource();
  fonte.buffer = sons[som];
  fonte.playbackRate.value = 0.9 + Math.random() * 0.2; // um pouco de variação para não soar repetido
  const ganho = ctx.createGain();
  ganho.gain.value = volume;
  const pan = ctx.createStereoPanner();
  pan.pan.value = lado;
  fonte.connect(ganho).connect(pan).connect(ctx.destination);
  fonte.start();
}
