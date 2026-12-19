import Phaser from 'phaser';
import { CONFIG } from './config.ts';
import { CenaJogo } from './cenas/CenaJogo.ts';

new Phaser.Game({
  type: Phaser.AUTO,
  width: CONFIG.telaLargura,
  height: CONFIG.telaAltura,
  backgroundColor: '#000000',
  pixelArt: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [CenaJogo],
});
