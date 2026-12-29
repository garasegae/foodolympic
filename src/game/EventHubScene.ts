import Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback, burgerTexture } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { preloadTrialArt } from './trialArt';
import { collectionFrame, loadCollectionArt } from './collectionArt';
import menu from '../content/menu.json';

const HUB = menu.hub;

// 초밥(sushi)은 던지기 손맛이 끝내 안 맞아 로스터에서 제외(D-025) — 코드/엔진은 보관, 허브·대회에서만 뺌.
// 대체: 재료 받기(catch) · 주문 조립(serve).
// 김밥 말기(roll)도 손맛이 끝내 안 살아 로스터에서 제외(D-037) — 코드/엔진/세이브 보관, 허브·대회에서만 뺌.
// 면 뽑기(noodle)는 재미가 없어 로스터에서 제외(D-042) — 코드/엔진/세이브 보관, 허브·대회에서만 뺌.
const EVENTS = [
  { texture: 'medal_gold', name: HUB.tourneyName, desc: HUB.tourneyDesc, color: MENU_COLOR.brass, target: 'tournament', data: {} },
  { texture: 'hub_thumb_burger', name: HUB.burgerName, desc: HUB.burgerDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'burger' } },
  { texture: 'hub_thumb_pour', name: HUB.pourName, desc: HUB.pourDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'pour' } },
  { texture: 'hub_thumb_rhythm', name: HUB.rhythmName, desc: HUB.rhythmDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'rhythm' } },
  { texture: 'hub_thumb_slice', name: HUB.sliceName, desc: HUB.sliceDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'slice' } },
  { texture: 'hub_thumb_catch', name: HUB.catchName, desc: HUB.catchDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'catch' } },
  { texture: 'hub_thumb_serve', name: HUB.serveName, desc: HUB.serveDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'serve' } },
  { texture: 'hub_thumb_latte', name: HUB.latteName, desc: HUB.latteDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'latte' } },
  { texture: 'hub_thumb_grill', name: HUB.grillName, desc: HUB.grillDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'grill' } },
  { texture: 'hub_popcorn', name: HUB.popcornName, desc: HUB.popcornDesc, color: MENU_COLOR.brass, target: 'game', data: { event: 'popcorn' } },
] as const;
// 푸딩 나르기(pudding)는 시험판에서 채택하지 않음(D-045) — 코드/엔진/그림 보관.
// 시험 종목(D-044): 재미를 확인하는 동안 종목 선택에만 두고 대회에는 넣지 않는다.
const TRIALS = [
  { texture: 'hub_sort', name: HUB.sortName, desc: HUB.sortDesc, color: MENU_COLOR.courtTint, target: 'game', data: { event: 'sort' } },
] as const;
type Card = (typeof EVENTS)[number] | (typeof TRIALS)[number];

export class EventHubScene extends Phaser.Scene {
  constructor() {
    super('hub');
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    if (!this.textures.exists('hub_thumb_burger')) this.load.image('hub_thumb_burger', burgerTexture('hub_thumb_burger'));
    loadFestivalArt(this, ['hub_thumb_pour', 'hub_thumb_rhythm', 'hub_thumb_slice', 'hub_thumb_catch', 'hub_thumb_serve', 'hub_thumb_latte',
      'hub_thumb_grill']);
    if (!this.textures.exists('medal_gold')) this.load.image('medal_gold', TEX.medal_gold);
    if (!this.textures.exists('icon_back')) this.load.svg('icon_back', TEX.icon_back, { width: 56, height: 56 });
    loadCollectionArt(this, ['meta_card_frame']);
    preloadTrialArt(this, 'hub_');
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
    // 대회 카드는 별도로 두고 단일 종목은 아래 같은 폭 안에서 정렬한다.
    const fullW = 648;
    const top = 338;
    const trialH = 132;
    const bottom = 1252 - trialH - 20; // 아래 한 줄은 시험 종목 자리
    const rowGap = 20;
    const colGap = 20;

    const tourH = 160;
    this.buildWideCard(x, top + tourH / 2, EVENTS[0], fullW, tourH);

    const games = EVENTS.slice(1);
    const columns = games.length >= 7 ? 3 : 2;
    const colW = (fullW - colGap * (columns - 1)) / columns;
    const rows = Math.ceil(games.length / columns);
    const gridTop = top + tourH + rowGap + 8;
    const tileH = Math.min(214, (bottom - gridTop - rowGap * (rows - 1)) / rows);
    games.forEach((card, i) => {
      const row = Math.floor(i / columns);
      const col = i % columns;
      const countInRow = Math.min(columns, games.length - row * columns);
      const cx = x + (col - (countInRow - 1) / 2) * (colW + colGap);
      const cy = gridTop + tileH / 2 + row * (tileH + rowGap);
      this.buildTileCard(cx, cy, card, colW, tileH);
    });
    const trialW = (fullW - colGap) / 2;
    TRIALS.forEach((card, i) => {
      this.buildTrialCard(x + (i - (TRIALS.length - 1) / 2) * (trialW + colGap), bottom + 20 + trialH / 2, card, trialW, trialH);
    });
  }

  // 시험 종목 카드: 썸네일 왼쪽, 오른쪽에 시험판 표시와 이름·설명.
  private buildTrialCard(x: number, y: number, card: Card, w: number, h: number) {
    const [left, top] = [x - w / 2, y - h / 2];
    const g = this.add.graphics().setDepth(5);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.33).fillRoundedRect(left, top + 9, w, h, 28);
    g.fillStyle(toInt(MENU_COLOR.paper)).fillRoundedRect(left, top, w, h, 28);
    g.lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(left, top, w, h, 28);
    const r = 46;
    const thumbX = left + r + 16;
    g.fillStyle(toInt(card.color)).fillCircle(thumbX, y, r);
    g.lineStyle(3, toInt(MENU_COLOR.white)).strokeCircle(thumbX, y, r);
    const thumb = this.add.image(thumbX, y, card.texture).setDepth(6);
    thumb.setScale(Math.min(r * 1.86 / thumb.width, r * 1.73 / thumb.height));
    const textX = thumbX + r + 14;
    g.fillStyle(toInt(MENU_COLOR.primary)).fillRoundedRect(textX, top + 14, 74, 28, 14);
    this.add.text(textX + 37, top + 28, HUB.trial, { fontFamily: FONT, fontSize: '19px', color: MENU_COLOR.white }).setOrigin(0.5).setDepth(6);
    this.add.text(textX, top + 65, card.name, { fontFamily: FONT, fontSize: '29px', color: MENU_COLOR.ink }).setOrigin(0, 0.5).setDepth(6);
    this.add.text(textX, top + 99, card.desc, { fontFamily: FONT, fontSize: '20px', color: MENU_COLOR.secondary }).setOrigin(0, 0.5).setDepth(6);
    this.bindCard(x, y, w, h, card);
  }

  private bindCard(x: number, y: number, w: number, h: number, card: Card) {
    const zone = this.add.zone(x, y, w, h).setDepth(7).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, () => {
      burgerFeedback.refreshPreferences();
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      this.scene.start(card.target, card.data);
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
    this.bindCard(x, y, w, h, card);
  }

  // 썸네일, 이름, 설명을 세로로 읽는 카드.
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

    const nameSize = Math.round(Math.min(h * 0.135, w * 0.13));
    const descSize = Math.round(Math.min(h * 0.088, w * 0.088));
    this.add.text(x, top + h * 0.62, card.name, { fontFamily: FONT, fontSize: `${nameSize}px`, color: MENU_COLOR.ink })
      .setOrigin(0.5).setDepth(6);
    this.add.text(x, top + h * 0.80, card.desc, {
      fontFamily: FONT, fontSize: `${descSize}px`, color: MENU_COLOR.secondary,
      align: 'center', wordWrap: { width: w * 0.84 },
    }).setOrigin(0.5).setDepth(6);

    this.bindCard(x, y, w, h, card);
  }

}
