import Phaser from 'phaser';
import { EventHubScene } from './game/EventHubScene';
import { CollectionScene, AthleteDetailScene, LatteGalleryScene } from './game/CollectionScene';
import { GameScene } from './game/GameScene';
import { BurgerScene } from './game/BurgerScene';
import { PourScene } from './game/PourScene';
import { RhythmScene } from './game/RhythmScene';
import { SliceScene } from './game/SliceScene';
import { CatchScene } from './game/CatchScene';
import { ServeScene } from './game/ServeScene';
import { LatteScene } from './game/LatteScene';
import { RollScene } from './game/RollScene';
import { GrillScene } from './game/GrillScene';
import { NoodleScene } from './game/NoodleScene';
import { PuddingScene } from './game/PuddingScene';
import { PopcornScene } from './game/PopcornScene';
import { SortScene } from './game/SortScene';
import { TournamentScene } from './game/TournamentScene';
import { TournamentResultScene } from './game/TournamentResultScene';
import { PauseOverlayScene } from './game/pause';
import { validateContent } from './engine/sim';
import { MENU_COLOR } from './game/palette';
import { TEX, loadJua } from './game/art';
import rawContent from './content/sushi-toss.json';

const content = validateContent(rawContent);
document.body.style.setProperty('--festival-image', `url("${TEX.bg}")`);
document.body.style.setProperty('--festival-overlay', MENU_COLOR.overlay);

// Jua 폰트를 먼저 로딩한 뒤 게임을 띄운다(텍스트 첫 렌더가 올바른 글꼴로 나오도록).
await loadJua();

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: content.world.width,
  height: content.world.height,
  transparent: true,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  scene: [EventHubScene, CollectionScene, AthleteDetailScene, LatteGalleryScene, GameScene, BurgerScene, PourScene, RhythmScene, SliceScene, CatchScene, ServeScene, LatteScene, RollScene, GrillScene, NoodleScene, PuddingScene, PopcornScene, SortScene, TournamentScene, TournamentResultScene, PauseOverlayScene],
});
