import Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, TEX, ART, toInt, originOf } from './art';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { burgerTexture } from './burgerArt';
import { validateCharacters, type Character } from '../engine/characters';
import rawChars from '../content/characters.json';
import menu from '../content/menu.json';
import { TOURNEY, startTournamentEvent, type TournamentCtx } from './tournamentFlow';
import { todayKey, readStreak } from './daily';

const T = menu.tournament;
const SEL = menu.selection;

// 종목 키 → 허브 썸네일 텍스처.
const EVENT_THUMB: Record<string, string> = {
  sushi: 'sushi',
  burger: 'hub_thumb_burger',
  pour: 'hub_thumb_pour',
  rhythm: 'hub_thumb_rhythm',
  slice: 'hub_thumb_slice',
  catch: 'hub_thumb_catch',
  serve: 'hub_thumb_serve',
};
// 썸네일 원화가 아직 없는 종목(받기·서빙 프로토)은 컬러 도트로 폴백.
const EVENT_DOT: Record<string, number> = {
  catch: 0x6fcf97,
  serve: 0xf2994a,
};
// 대회 로비: 선수 1회 선택 + 종목 순서 안내 + 대회 시작.
export class TournamentScene extends Phaser.Scene {
  private roster!: Character[];
  private selectedId = 'gimbap';
  private rings: Record<string, Phaser.GameObjects.Graphics> = {};
  private infoObjects: Phaser.GameObjects.GameObject[] = [];
  private modeObjects: Phaser.GameObjects.GameObject[] = [];
  private cx = 360;
  private mode: 'free' | 'daily' = 'free';
  private daySeed = 0;

  constructor() { super('tournament'); }

  init(data: { mode?: 'free' | 'daily'; seed?: number } = {}) {
    this.mode = data.mode ?? 'free';
    // 오늘의 대회: 로컬 날짜(YYYYMMDD) 시드 — 전 세계 동일 대진. 테스트용 seed 주입 허용.
    this.daySeed = (data.seed ?? Number(todayKey())) >>> 0;
    this.roster = validateCharacters(rawChars).roster;
    this.selectedId = this.roster[0].id;
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    if (!this.textures.exists('sushi')) this.load.image('sushi', TEX.sushi);
    loadFestivalArt(this, ['hub_thumb_pour', 'hub_thumb_rhythm', 'hub_thumb_slice', 'hub_thumb_catch', 'hub_thumb_serve']);
    if (!this.textures.exists('hub_thumb_burger')) this.load.image('hub_thumb_burger', burgerTexture('hub_thumb_burger'));
    for (const c of this.roster) {
      if (!this.textures.exists(`char_${c.id}`)) this.load.image(`char_${c.id}`, TEX[`char_${c.id}`]);
    }
    if (!this.textures.exists('icon_back')) this.load.svg('icon_back', TEX.icon_back, { width: 56, height: 56 });
  }

  create() {
    mountFestivalBackdrop(this, 'bg', true);
    const x = this.cx;

    this.text(x, 138, T.title, 64, MENU_COLOR.white).setShadow(0, 4, MENU_COLOR.shadow, 8, false, true);

    // 모드 전환(자유 / 오늘의 대회) + 안내 한 줄
    this.renderModeRow();

    // 선수 포트레이트 3열
    const portraitY = 420;
    this.roster.forEach((c, i) => {
      const px = x + (i - (this.roster.length - 1) / 2) * 196;
      const ring = this.add.graphics().setDepth(6);
      this.rings[c.id] = ring;
      this.add.circle(px, portraitY, 86, toInt(MENU_COLOR.courtTint)).setDepth(5);
      this.portrait(c.id, px, portraitY + 44, 150);
      const zone = this.add.zone(px, portraitY, 180, 196).setDepth(8).setInteractive({ useHandCursor: true });
      bindMenuPress(zone, () => { this.selectedId = c.id; this.redraw(); });
    });

    this.buildInfo();

    // 종목 순서
    this.text(x, 792, T.eventsLabel, 28, MENU_COLOR.secondary);
    const order = TOURNEY.order;
    const span = Math.min(128, 600 / Math.max(1, order.length - 1));
    const startX = x - (order.length - 1) * span / 2;
    order.forEach((ev, i) => {
      const ex = startX + i * span;
      this.add.circle(ex, 866, 44, toInt(MENU_COLOR.paper))
        .setStrokeStyle(3, toInt(MENU_COLOR.paperEdge)).setDepth(5);
      const thumb = EVENT_THUMB[ev];
      if (this.textures.exists(thumb)) {
        const img = this.add.image(ex, 866, thumb).setDepth(6);
        img.setScale(Math.min(74 / img.width, 74 / img.height));
      } else if (EVENT_DOT[ev] !== undefined) {
        this.add.circle(ex, 866, 30, EVENT_DOT[ev]).setStrokeStyle(3, toInt(MENU_COLOR.white)).setDepth(6);
      }
      if (i < order.length - 1) {
        this.text(ex + span / 2, 866, '›', 34, MENU_COLOR.secondary);
      }
    });

    // 대회 시작
    this.action(x, 1024, 456, 118, T.start, true, () => this.startTournament());
    // 메뉴로
    this.text(130, 1180, `‹ ${menu.hub.title}`, 30, MENU_COLOR.secondary);
    const back = this.add.zone(170, 1180, 240, 90).setDepth(8).setInteractive({ useHandCursor: true });
    bindMenuPress(back, () => this.scene.start('hub'));
  }

  private redraw() {
    this.buildInfo();
  }

  // 모드 칩 2개 + 안내 한 줄(모드에 따라 교체). 토글 시 재구성.
  private renderModeRow() {
    for (const o of this.modeObjects) o.destroy();
    this.modeObjects = [];
    const x = this.cx;
    const chips: ['free' | 'daily', string][] = [['free', T.modeFree], ['daily', T.modeDaily]];
    chips.forEach(([m, label], i) => {
      const cxp = x + (i - 0.5) * 230;
      this.modeChip(cxp, 210, 214, 62, label, this.mode === m, () => {
        if (this.mode === m) return;
        this.mode = m;
        this.renderModeRow();
      });
    });

    let info = T.pick;
    if (this.mode === 'daily') {
      const s = readStreak();
      info = s.count > 0
        ? `${T.streak} ${s.count}${T.streakUnit} · ${T.streakBest.replace('{n}', String(s.best))}`
        : T.dailyHint;
    }
    this.modeObjects.push(this.text(x, 268, info, 25, MENU_COLOR.white));
  }

  private modeChip(x: number, y: number, w: number, h: number, label: string, active: boolean, run: () => void) {
    const g = this.add.graphics().setDepth(7);
    g.fillStyle(toInt(active ? MENU_COLOR.primary : MENU_COLOR.paper)).fillRoundedRect(x - w / 2, y - h / 2, w, h, 22);
    if (!active) g.lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(x - w / 2, y - h / 2, w, h, 22);
    const t = this.add.text(x, y, label, { fontFamily: FONT, fontSize: '32px', color: active ? MENU_COLOR.white : MENU_COLOR.ink })
      .setOrigin(0.5).setDepth(8);
    const zone = this.add.zone(x, y, w, h).setDepth(9).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, run);
    this.modeObjects.push(g, t, zone);
  }

  private buildInfo() {
    for (const o of this.infoObjects) o.destroy();
    this.infoObjects = [];
    const x = this.cx;
    const c = this.roster.find((r) => r.id === this.selectedId) ?? this.roster[0];

    // 선택 링 갱신
    for (const id of Object.keys(this.rings)) {
      const g = this.rings[id];
      g.clear();
      if (id === this.selectedId) {
        const px = x + (this.roster.findIndex((r) => r.id === id) - (this.roster.length - 1) / 2) * 196;
        g.lineStyle(6, toInt(MENU_COLOR.primary)).strokeCircle(px, 420, 90);
      }
    }

    const trait = c.tagline ?? '';
    this.infoObjects.push(this.text(x, 540, `${c.name}  ·  ${c.kind}`, 36, MENU_COLOR.ink));
    this.infoObjects.push(this.text(x, 585, trait, 27, MENU_COLOR.secondary));

    // 스탯바 3종(수평 트레이드오프)
    const stats = [c.stats.power, c.stats.precision, c.stats.stability];
    const barW = 150;
    stats.forEach((v, i) => {
      const bx = x + (i - 1) * 190;
      const by = 660;
      const bg = this.add.graphics().setDepth(6);
      bg.fillStyle(toInt(MENU_COLOR.courtTint)).fillRoundedRect(bx - barW / 2, by, barW, 16, 8);
      bg.fillStyle(toInt(MENU_COLOR.primary)).fillRoundedRect(bx - barW / 2, by, Math.max(14, barW * v), 16, 8);
      this.infoObjects.push(bg);
      this.infoObjects.push(this.text(bx, by + 36, SEL.stats[i], 26, MENU_COLOR.secondary));
    });
  }

  private startTournament() {
    const seed = this.mode === 'daily' ? this.daySeed : (Date.now() >>> 0);
    const ctx: TournamentCtx = {
      seed, athleteId: this.selectedId, mode: this.mode, idx: 0, results: [],
    };
    startTournamentEvent(this, ctx);
  }

  // --- 헬퍼 ---
  private portrait(id: string, x: number, y: number, visibleHeight: number) {
    const art = ART[`char_${id}_idle`];
    const [left, top, right, bottom] = art.inkBoundsPx;
    const scale = visibleHeight / (bottom - top);
    const center = (left + right) / 2;
    const [ox, oy] = originOf(art);
    return this.add.image(0, 0, `char_${id}`)
      .setOrigin(ox, oy)
      .setDisplaySize(art.framePx[0] * scale, art.framePx[1] * scale)
      .setPosition(x + (art.pivotPx[0] - center) * scale, y)
      .setDepth(6);
  }

  private text(x: number, y: number, s: string, size: number, color: string) {
    return this.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color })
      .setOrigin(0.5).setDepth(7);
  }

  private action(x: number, y: number, w: number, h: number, label: string, primary: boolean, run: () => void) {
    const g = this.add.graphics().setDepth(7);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.3).fillRoundedRect(x - w / 2, y - h / 2 + 7, w, h, 28);
    g.fillStyle(toInt(primary ? MENU_COLOR.primary : MENU_COLOR.paper)).fillRoundedRect(x - w / 2, y - h / 2, w, h, 28);
    if (!primary) g.lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(x - w / 2, y - h / 2, w, h, 28);
    this.add.text(x, y, label, { fontFamily: FONT, fontSize: '40px', color: primary ? MENU_COLOR.white : MENU_COLOR.ink })
      .setOrigin(0.5).setDepth(8);
    const zone = this.add.zone(x, y, w, h).setDepth(9).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, run);
  }
}
