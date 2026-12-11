import Phaser from 'phaser';
import { GameScene } from './game/GameScene';
import { validateContent } from './engine/sim';
import { PAL } from './game/palette';
import rawContent from './content/sushi-toss.json';

const content = validateContent(rawContent);

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: content.world.width,
  height: content.world.height,
  backgroundColor: PAL.bgBottom,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [GameScene],
});
