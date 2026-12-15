import Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback, burgerTexture } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import menu from '../content/menu.json';

const HUB = menu.hub;

const EVENTS = [
  { texture: 'medal_gold', name: HUB.tourneyName, desc: HUB.tourneyDesc, color: MENU_COLOR.brass, target: 'tournament', data: {} },
  { texture: 'sushi', name: HUB.sushiName, desc: HUB.sushiDesc, color: MENU_COLOR.courtTint, target: 'game', data: {} },
  { texture: 'hub_thumb_burger', name: HUB.burgerName, desc: HUB.burgerDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'burger' } },
  { texture: 'hub_thumb_pour', name: HUB.pourName, desc: HUB.pourDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'pour' } },
  { texture: 'hub_thumb_rhythm', name: HUB.rhythmName, desc: HUB.rhythmDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'rhythm' } },
  { texture: 'hub_thumb_slice', name: HUB.sliceName, desc: HUB.sliceDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'slice' } },
] as const;

export class EventHubScene extends Phaser.Scene {
  constructor() {
    super('hub');
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    if (!this.textures.exists('sushi')) this.load.image('sushi', TEX.sushi);
    if (!this.textures.exists('hub_thumb_burger')) this.load.image('hub_thumb_burger', burgerTexture('hub_thumb_burger'));
    loadFestivalArt(this, ['hub_thumb_pour', 'hub_thumb_rhythm', 'hub_thumb_slice']);
    if (!this.textures.exists('medal_gold')) this.load.image('medal_gold', TEX.medal_gold);
    if (!this.textures.exists('icon_back')) this.load.svg('icon_back', TEX.icon_back, { width: 56, height: 56 });
  }

  create() {
    mountFestivalBackdrop(this, 'bg', true);
    const x = this.scale.width / 2;
    this.add.text(x, 222, HUB.title, { fontFamily: FONT, fontSize: '76px', color: MENU_COLOR.white })
      .setOrigin(0.5).setShadow(0, 4, MENU_COLOR.shadow, 8, false, true);
    // 카드 수에 맞춰 높이·간격 자동 분배(종목이 늘어도 한 화면에 들어오게).
    const N = EVENTS.length;
    const top = 338;
    const bottom = 1240;
    const gap = 20;
    const h = Math.min(248, (bottom - top - gap * (N - 1)) / N);
    EVENTS.forEach((card, i) => this.buildCard(x, top + h / 2 + i * (h + gap), card, h));
  }

  private buildCard(x: number, y: number, card: (typeof EVENTS)[number], h: number) {
    const w = 648;
    const left = x - w / 2;
    const top = y - h / 2;
    const radius = Math.min(38, h * 0.18);
    const g = this.add.graphics().setDepth(5);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.33).fillRoundedRect(left, top + 9, w, h, radius);
    g.fillStyle(toInt(MENU_COLOR.paper)).fillRoundedRect(left, top, w, h, radius);
    g.lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(left, top, w, h, radius);

    const r = h * 0.36;
    const thumbX = left + 120;
    g.fillStyle(toInt(card.color)).fillCircle(thumbX, y, r);
    g.lineStyle(3, toInt(MENU_COLOR.white)).strokeCircle(thumbX, y, r);
    if (this.textures.exists(card.texture)) {
      const thumb = this.add.image(thumbX, y, card.texture).setDepth(6);
      thumb.setScale(Math.min(r * 1.86 / thumb.width, r * 1.73 / thumb.height));
    }

    const textX = left + 229;
    const nameSize = Math.round(h * 0.19);
    const descSize = Math.round(h * 0.125);
    this.add.text(textX, y - h * 0.105, card.name, { fontFamily: FONT, fontSize: `${nameSize}px`, color: MENU_COLOR.ink })
      .setOrigin(0, 0.5).setDepth(6);
    this.add.text(textX, y + h * 0.135, card.desc, {
      fontFamily: FONT, fontSize: `${descSize}px`, color: MENU_COLOR.secondary,
      wordWrap: { width: 321 },
    }).setOrigin(0, 0.5).setDepth(6);

    const arrowX = left + w - 53;
    g.fillStyle(toInt(MENU_COLOR.courtTint)).fillCircle(arrowX, y, 30);
    this.add.image(arrowX, y, 'icon_back').setDisplaySize(32, 32).setFlipX(true).setDepth(6);
    const zone = this.add.zone(x, y, w, h).setDepth(7).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, () => {
      burgerFeedback.refreshPreferences();
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      this.scene.start(card.target, card.data);
    });
  }

}
