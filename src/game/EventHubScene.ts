import Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback, burgerTexture } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { collectionFrame, loadCollectionArt } from './collectionArt';
import menu from '../content/menu.json';

const HUB = menu.hub;

// 초밥(sushi)은 던지기 손맛이 끝내 안 맞아 로스터에서 제외(D-025) — 코드/엔진은 보관, 허브·대회에서만 뺌.
// 대체: 재료 받기(catch) · 주문 조립(serve).
const EVENTS = [
  { texture: 'medal_gold', name: HUB.tourneyName, desc: HUB.tourneyDesc, color: MENU_COLOR.brass, target: 'tournament', data: {} },
  { texture: 'hub_thumb_burger', name: HUB.burgerName, desc: HUB.burgerDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'burger' } },
  { texture: 'hub_thumb_pour', name: HUB.pourName, desc: HUB.pourDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'pour' } },
  { texture: 'hub_thumb_rhythm', name: HUB.rhythmName, desc: HUB.rhythmDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'rhythm' } },
  { texture: 'hub_thumb_slice', name: HUB.sliceName, desc: HUB.sliceDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'slice' } },
  { texture: 'hub_thumb_catch', name: HUB.catchName, desc: HUB.catchDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'catch' } },
  { texture: 'hub_thumb_serve', name: HUB.serveName, desc: HUB.serveDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'serve' } },
  { texture: 'hub_thumb_latte', name: HUB.latteName, desc: HUB.latteDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'latte' } },
  { texture: 'hub_thumb_roll', name: HUB.rollName, desc: HUB.rollDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'roll' } },
  { texture: 'hub_thumb_grill', name: HUB.grillName, desc: HUB.grillDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'grill' } },
  { texture: 'hub_thumb_noodle', name: HUB.noodleName, desc: HUB.noodleDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'noodle' } },
] as const;

export class EventHubScene extends Phaser.Scene {
  constructor() {
    super('hub');
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    if (!this.textures.exists('hub_thumb_burger')) this.load.image('hub_thumb_burger', burgerTexture('hub_thumb_burger'));
    loadFestivalArt(this, ['hub_thumb_pour', 'hub_thumb_rhythm', 'hub_thumb_slice', 'hub_thumb_catch', 'hub_thumb_serve', 'hub_thumb_latte']);
    if (!this.textures.exists('medal_gold')) this.load.image('medal_gold', TEX.medal_gold);
    if (!this.textures.exists('icon_back')) this.load.svg('icon_back', TEX.icon_back, { width: 56, height: 56 });
    loadCollectionArt(this, ['meta_card_frame']);
  }

  create() {
    mountFestivalBackdrop(this, 'bg', true);
    const x = this.scale.width / 2;
    this.add.text(249, 222, HUB.title, { fontFamily: FONT, fontSize: '71px', color: MENU_COLOR.white })
      .setOrigin(0.5).setShadow(0, 4, MENU_COLOR.shadow, 8, false, true);
    collectionFrame(this, 'meta_card_frame', 578, 223, 212, 101, 5);
    this.add.text(578, 222, menu.collection.title, { fontFamily: FONT, fontSize: '39px', color: MENU_COLOR.primaryEdge })
      .setOrigin(0.5).setDepth(6);
    const locker = this.add.zone(578, 223, 212, 101).setDepth(7).setInteractive({ useHandCursor: true });
    bindMenuPress(locker, () => {
      burgerFeedback.refreshPreferences();
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      this.scene.start('collection');
    });
    // 상단: 대회모드 = 가로 전체 와이드 카드(기존 그대로). 하단: 나머지 미니게임 = 2열 그리드.
    // 2열 전체 폭은 대회 카드 가로(fullW)에 맞춘다(좌우 라인 정렬).
    const fullW = 648;
    const top = 338;
    const bottom = 1240;
    const rowGap = 20;
    const colGap = 20;

    const tourH = 208;
    this.buildWideCard(x, top + tourH / 2, EVENTS[0], fullW, tourH);

    const games = EVENTS.slice(1);
    const colW = (fullW - colGap) / 2;
    const rows = Math.ceil(games.length / 2);
    const gridTop = top + tourH + rowGap + 8;
    const tileH = Math.min(214, (bottom - gridTop - rowGap * (rows - 1)) / rows);
    const leftColX = x - fullW / 2 + colW / 2;
    const rightColX = x + fullW / 2 - colW / 2;
    games.forEach((card, i) => {
      const row = Math.floor(i / 2);
      const col = i % 2;
      const lone = i === games.length - 1 && games.length % 2 === 1; // 홀수 마지막 1장은 가운데
      const cx = lone ? x : (col === 0 ? leftColX : rightColX);
      const cy = gridTop + tileH / 2 + row * (tileH + rowGap);
      this.buildTileCard(cx, cy, card, colW, tileH);
    });
  }

  // 와이드 카드(썸네일 왼쪽 + 텍스트 + 화살표): 대회모드 전용, 가로 전체.
  private buildWideCard(x: number, y: number, card: (typeof EVENTS)[number], w: number, h: number) {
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

  // 컴팩트 타일(썸네일 위 + 이름/설명 가운데): 2열 그리드용 미니게임 카드.
  private buildTileCard(x: number, y: number, card: (typeof EVENTS)[number], w: number, h: number) {
    const left = x - w / 2;
    const top = y - h / 2;
    const radius = Math.min(34, h * 0.16);
    const g = this.add.graphics().setDepth(5);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.33).fillRoundedRect(left, top + 9, w, h, radius);
    g.fillStyle(toInt(MENU_COLOR.paper)).fillRoundedRect(left, top, w, h, radius);
    g.lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(left, top, w, h, radius);

    const r = Math.min(h * 0.24, w * 0.22);
    const thumbY = top + h * 0.30;
    g.fillStyle(toInt(card.color)).fillCircle(x, thumbY, r);
    g.lineStyle(3, toInt(MENU_COLOR.white)).strokeCircle(x, thumbY, r);
    if (this.textures.exists(card.texture)) {
      const thumb = this.add.image(x, thumbY, card.texture).setDepth(6);
      thumb.setScale(Math.min(r * 1.86 / thumb.width, r * 1.73 / thumb.height));
    }

    const nameSize = Math.round(Math.min(h * 0.135, w * 0.11));
    const descSize = Math.round(Math.min(h * 0.088, w * 0.072));
    this.add.text(x, top + h * 0.62, card.name, { fontFamily: FONT, fontSize: `${nameSize}px`, color: MENU_COLOR.ink })
      .setOrigin(0.5).setDepth(6);
    this.add.text(x, top + h * 0.80, card.desc, {
      fontFamily: FONT, fontSize: `${descSize}px`, color: MENU_COLOR.secondary,
      align: 'center', wordWrap: { width: w * 0.84 },
    }).setOrigin(0.5).setDepth(6);

    const zone = this.add.zone(x, y, w, h).setDepth(7).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, () => {
      burgerFeedback.refreshPreferences();
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      this.scene.start(card.target, card.data);
    });
  }

}
