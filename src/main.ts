import Phaser from 'phaser';
import { GameScene } from './game/GameScene';
import { validateContent } from './engine/sim';
import { PAL } from './game/palette';
import { loadJua } from './game/art';
import rawContent from './content/sushi-toss.json';

const content = validateContent(rawContent);

// Jua 폰트를 먼저 로딩한 뒤 게임을 띄운다(텍스트 첫 렌더가 올바른 글꼴로 나오도록).
await loadJua();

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
