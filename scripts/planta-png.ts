// Gera a planta esquemática (só quadrados) que vai como referência para o GPT pintar o mapa.
// Paredes pretas, móveis cinza, piso branco, linhas de grade cinza-claro. 25px por bloco = 1500x1000 (proporção 3:2).
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PLANTA } from '../src/logica/planta.ts';

const PX = 25;
const largura = PLANTA[0].length * PX;
const altura = PLANTA.length * PX;
const cor = (c: string) => (c === '#' ? [0, 0, 0] : c === 'm' ? [150, 150, 150] : [255, 255, 255]);

const linhas: Buffer[] = [];
for (let y = 0; y < altura; y++) {
  const linha = Buffer.alloc(1 + largura * 3); // primeiro byte: filtro 0 (nenhum)
  for (let x = 0; x < largura; x++) {
    let [r, g, b] = cor(PLANTA[Math.floor(y / PX)][Math.floor(x / PX)]);
    if ((x % PX === 0 || y % PX === 0) && r === 255) [r, g, b] = [220, 220, 220];
    linha.set([r, g, b], 1 + x * 3);
  }
  linhas.push(linha);
}

const bloco = (tipo: string, dados: Buffer) => {
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, 'ascii'), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tamanho, corpo, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(largura, 0);
ihdr.writeUInt32BE(altura, 4);
ihdr.set([8, 2, 0, 0, 0], 8); // 8 bits, RGB

const destino = fileURLToPath(new URL('../../EchoTag-Vault/Imagens/planta-mapa.png', import.meta.url));
writeFileSync(destino, Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  bloco('IHDR', ihdr),
  bloco('IDAT', deflateSync(Buffer.concat(linhas))),
  bloco('IEND', Buffer.alloc(0)),
]));
console.log(`Planta salva em ${destino} (${largura}x${altura})`);
