import Phaser from 'phaser';
import { MENU_COLOR, POUR_PROTO } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback, burgerTexture } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import menu from '../content/menu.json';

const HUB = menu.hub;

const EVENTS = [
  { texture: 'sushi', name: HUB.sushiName, desc: HUB.sushiDesc, color: MENU_COLOR.courtTint, data: {} },
  { texture: 'hub_thumb_burger', name: HUB.burgerName, desc: HUB.burgerDesc, color: MENU_COLOR.brass, data: { event: 'burger' } },
  { texture: '', name: HUB.pourName, desc: HUB.pourDesc, color: POUR_PROTO.glassBody, data: { event: 'pour' } },
] as const;

export class EventHubScene extends Phaser.Scene {
  constructor() {
    super('hub');
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    if (!this.textures.exists('sushi')) this.load.image('sushi', TEX.sushi);
    if (!this.textures.exists('hub_thumb_burger')) this.load.image('hub_thumb_burger', burgerTexture('hub_thumb_burger'));
    if (!this.textures.exists('icon_back')) this.load.svg('icon_back', TEX.icon_back, { width: 56, height: 56 });
  }

  create() {
    mountFestivalBackdrop(this, 'bg', true);
    const x = this.scale.width / 2;
    this.add.text(x, 222, HUB.title, { fontFamily: FONT, fontSize: '76px', color: MENU_COLOR.white })
      .setOrigin(0.5).setShadow(0, 4, MENU_COLOR.shadow, 8, false, true);
    EVENTS.forEach((card, i) => this.buildCard(x, 520 + i * 280, card));
  }

  private buildCard(x: number, y: number, card: (typeof EVENTS)[number]) {
    const w = 648;
    const h = 248;
    const left = x - w / 2;
    const top = y - h / 2;
    const radius = 38;
    const g = this.add.graphics().setDepth(5);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.33).fillRoundedRect(left, top + 9, w, h, radius);
    g.fillStyle(toInt(MENU_COLOR.paper)).fillRoundedRect(left, top, w, h, radius);
    g.lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(left, top, w, h, radius);

    const thumbX = left + 120;
    g.fillStyle(toInt(card.color)).fillCircle(thumbX, y, 89);
    g.lineStyle(3, toInt(MENU_COLOR.white)).strokeCircle(thumbX, y, 89);
    if (card.texture && this.textures.exists(card.texture)) {
      const thumb = this.add.image(thumbX, y, card.texture).setDepth(6);
      thumb.setScale(Math.min(166 / thumb.width, 154 / thumb.height));
    } else {
      this.drawGlassThumb(thumbX, y); // 음료 임시 썸네일(아트 발주 전)
    }

    const textX = left + 229;
    this.add.text(textX, y - 26, card.name, { fontFamily: FONT, fontSize: '47px', color: MENU_COLOR.ink })
      .setOrigin(0, 0.5).setDepth(6);
    this.add.text(textX, y + 33, card.desc, {
      fontFamily: FONT, fontSize: '31px', color: MENU_COLOR.secondary,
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
      this.scene.start('game', card.data);
    });
  }

  /** 음료 종목 임시 썸네일(아트 발주 전 — 유리잔+음료 도형). */
  private drawGlassThumb(cx: number, cy: number) {
    const g = this.add.graphics().setDepth(6);
    const w = 86;
    const h = 108;
    const left = cx - w / 2;
    const top = cy - h / 2;
    g.fillStyle(toInt(POUR_PROTO.liquid), 0.95).fillRoundedRect(left + 6, top + h * 0.42, w - 12, h * 0.58 - 6, 10);
    g.fillStyle(toInt(POUR_PROTO.foam), 0.95).fillRoundedRect(left + 6, top + h * 0.42 - 4, w - 12, 12, 6);
    g.lineStyle(6, toInt(POUR_PROTO.glassEdge), 0.95).strokeRoundedRect(left, top, w, h, 16);
    g.lineStyle(5, toInt(POUR_PROTO.target), 0.9).lineBetween(left - 8, top + h * 0.36, left + w + 8, top + h * 0.36);
  }
}
