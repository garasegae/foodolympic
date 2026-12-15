import Phaser from 'phaser';
import { MENU_COLOR, SLICE_PROTO } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback, burgerTexture } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import menu from '../content/menu.json';

const HUB = menu.hub;

const EVENTS = [
  { texture: 'sushi', name: HUB.sushiName, desc: HUB.sushiDesc, color: MENU_COLOR.courtTint, data: {}, thumb: 'none' },
  { texture: 'hub_thumb_burger', name: HUB.burgerName, desc: HUB.burgerDesc, color: MENU_COLOR.brass, data: { event: 'burger' }, thumb: 'none' },
  { texture: 'hub_thumb_pour', name: HUB.pourName, desc: HUB.pourDesc, color: MENU_COLOR.courtTint, data: { event: 'pour' }, thumb: 'none' },
  { texture: 'hub_thumb_rhythm', name: HUB.rhythmName, desc: HUB.rhythmDesc, color: MENU_COLOR.brass, data: { event: 'rhythm' }, thumb: 'none' },
  { texture: '', name: HUB.sliceName, desc: HUB.sliceDesc, color: SLICE_PROTO.item, data: { event: 'slice' }, thumb: 'slice' },
] as const;

export class EventHubScene extends Phaser.Scene {
  constructor() {
    super('hub');
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    if (!this.textures.exists('sushi')) this.load.image('sushi', TEX.sushi);
    if (!this.textures.exists('hub_thumb_burger')) this.load.image('hub_thumb_burger', burgerTexture('hub_thumb_burger'));
    loadFestivalArt(this, ['hub_thumb_pour', 'hub_thumb_rhythm']);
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
    if (card.texture && this.textures.exists(card.texture)) {
      const thumb = this.add.image(thumbX, y, card.texture).setDepth(6);
      thumb.setScale(Math.min(r * 1.86 / thumb.width, r * 1.73 / thumb.height));
    } else {
      this.drawSliceThumb(thumbX, y, r); // 썰기 임시 썸네일(아트 발주 전)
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
      this.scene.start('game', card.data);
    });
  }

  /** 썰기 종목 임시 썸네일(아트 발주 전 — 재료+목표선+칼날). */
  private drawSliceThumb(cx: number, cy: number, r: number) {
    const g = this.add.graphics().setDepth(6);
    // 재료(가로 블록)
    g.fillStyle(toInt(SLICE_PROTO.item), 0.95).fillRoundedRect(cx - r * 0.7, cy + r * 0.02, r * 1.4, r * 0.5, 9);
    g.lineStyle(4, toInt(SLICE_PROTO.itemEdge), 0.95).strokeRoundedRect(cx - r * 0.7, cy + r * 0.02, r * 1.4, r * 0.5, 9);
    // 목표 컷선(점선)
    g.lineStyle(4, toInt(SLICE_PROTO.target), 0.95);
    for (let yy = cy - r * 0.12; yy < cy + r * 0.64; yy += r * 0.16) {
      g.lineBetween(cx - r * 0.05, yy, cx - r * 0.05, yy + r * 0.08);
    }
    // 칼날(내려치는 각)
    g.lineStyle(9, toInt(SLICE_PROTO.blade), 1).lineBetween(cx - r * 0.35, cy - r * 0.62, cx + r * 0.1, cy - r * 0.12);
    g.lineStyle(10, toInt(SLICE_PROTO.itemEdge), 1).lineBetween(cx + r * 0.1, cy - r * 0.12, cx + r * 0.22, cy - r * 0.02);
  }
}
