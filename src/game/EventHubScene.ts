import Phaser from 'phaser';
import { MENU_COLOR, PAL } from './palette';
import { FONT, TEX, toInt } from './art';
import menu from '../content/menu.json';

const HUB = menu.hub;

interface EventCard {
  key: 'sushi' | 'burger';
  scene: string;
  name: string;
  desc: string;
  ready: boolean;
}

/**
 * 종목 선택 허브 — 게임 진입점. 각 카드가 해당 종목 씬을 start.
 * 임시 도형 카드(초밥은 배경 텍스처 썸네일, 햄버거는 토큰 도형).
 * 확정 아트가 나오면 썸네일만 교체.
 */
export class EventHubScene extends Phaser.Scene {
  private cards: EventCard[] = [
    { key: 'sushi', scene: 'game', name: HUB.sushiName, desc: HUB.sushiDesc, ready: true },
    { key: 'burger', scene: 'burger', name: HUB.burgerName, desc: HUB.burgerDesc, ready: true },
  ];

  constructor() {
    super('hub');
  }

  preload() {
    if (TEX.bg) this.load.image('bg', TEX.bg);
  }

  create() {
    const w = this.scale.width;
    const h = this.scale.height;

    // 배경
    const bgTex = this.textures.exists('bg');
    if (bgTex) {
      const img = this.add.image(w / 2, h / 2, 'bg').setDepth(0);
      const scale = Math.max(w / img.width, h / img.height);
      img.setScale(scale);
      this.add.rectangle(w / 2, h / 2, w, h, toInt(MENU_COLOR.overlay), 0.55).setDepth(1);
    } else {
      this.add.rectangle(w / 2, h / 2, w, h, toInt(MENU_COLOR.overlay), 1).setDepth(0);
    }

    // 타이틀
    this.add
      .text(w / 2, 150, HUB.title, { fontFamily: FONT, fontSize: '64px', color: MENU_COLOR.white })
      .setOrigin(0.5)
      .setDepth(5);
    this.add
      .text(w / 2, 220, HUB.subtitle, { fontFamily: FONT, fontSize: '34px', color: PAL.textDim })
      .setOrigin(0.5)
      .setDepth(5);

    // 카드 2장(세로 배치)
    const cardW = 560;
    const cardH = 300;
    const gap = 60;
    const startY = 440;
    this.cards.forEach((card, i) => {
      this.buildCard(w / 2, startY + i * (cardH + gap), cardW, cardH, card);
    });
  }

  private buildCard(x: number, y: number, w: number, h: number, card: EventCard) {
    const left = x - w / 2;
    const top = y - h / 2;
    const radius = 36;
    const g = this.add.graphics().setDepth(5);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.3);
    g.fillRoundedRect(left, top + 10, w, h, radius);
    g.fillStyle(toInt(MENU_COLOR.paper), 1);
    g.fillRoundedRect(left, top, w, h, radius);
    g.lineStyle(4, toInt(MENU_COLOR.paperEdge), 1);
    g.strokeRoundedRect(left, top, w, h, radius);

    // 썸네일 영역(임시 도형)
    const thumbR = 86;
    const thumbX = left + 130;
    g.fillStyle(toInt(card.key === 'sushi' ? MENU_COLOR.courtTint : MENU_COLOR.brass), 1);
    g.fillCircle(thumbX, y, thumbR);
    g.lineStyle(4, toInt(MENU_COLOR.white), 0.9);
    g.strokeCircle(thumbX, y, thumbR);

    const textX = thumbX + thumbR + 40;
    this.add
      .text(textX, y - 44, card.name, { fontFamily: FONT, fontSize: '44px', color: MENU_COLOR.ink })
      .setOrigin(0, 0.5)
      .setDepth(6);
    this.add
      .text(textX, y + 10, card.desc, {
        fontFamily: FONT,
        fontSize: '28px',
        color: MENU_COLOR.secondary,
        wordWrap: { width: w - (textX - left) - 40 },
      })
      .setOrigin(0, 0.5)
      .setDepth(6);
    this.add
      .text(textX, y + 74, card.ready ? `● ${HUB.ready}` : `○ ${HUB.soon}`, {
        fontFamily: FONT,
        fontSize: '24px',
        color: card.ready ? MENU_COLOR.primary : PAL.textDim,
      })
      .setOrigin(0, 0.5)
      .setDepth(6);

    if (!card.ready) return;
    const zone = this.add
      .zone(x, y, w, h)
      .setDepth(7)
      .setInteractive({ useHandCursor: true });
    zone.on('pointerup', () => this.scene.start(card.scene));
  }
}
