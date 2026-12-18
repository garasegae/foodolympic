import Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import { collectionFrame, displayCostume, loadCollectionArt, portrait } from './collectionArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { burgerTexture } from './burgerArt';
import { validateCharacters } from '../engine/characters';
import rawChars from '../content/characters.json';
import menu from '../content/menu.json';
import { startTournamentEvent, tournamentEvents, type TournamentCtx } from './tournamentFlow';
import { todayKey, readStreak } from './daily';
import { equippedCostume, equippedTitle, getActiveAthlete, getAthleteProgress, getCoins } from '../meta/economy';

const T = menu.tournament;
const COL = menu.collection;

// 종목 키 → 허브 썸네일 텍스처.
const EVENT_THUMB: Record<string, string> = {
  sushi: 'sushi',
  burger: 'hub_thumb_burger',
  pour: 'hub_thumb_pour',
  rhythm: 'hub_thumb_rhythm',
  slice: 'hub_thumb_slice',
  catch: 'hub_thumb_catch',
  serve: 'hub_thumb_serve',
  latte: 'hub_thumb_latte',
  roll: 'hub_thumb_roll',
  grill: 'hub_thumb_grill',
  noodle: 'hub_thumb_noodle',
};
// 썸네일 로드 실패 시 컬러 도트 폴백(현재 전 종목 원화 보유).
const EVENT_DOT: Record<string, number> = {
  catch: 0x6fcf97,
  serve: 0xf2994a,
};
// 대회 로비: 선수 1회 선택 + 종목 순서 안내 + 대회 시작.
export class TournamentScene extends Phaser.Scene {
  private selectedId = 'gimbap';
  private modeObjects: Phaser.GameObjects.GameObject[] = [];
  private eventObjects: Phaser.GameObjects.GameObject[] = [];
  private cx = 360;
  private mode: 'free' | 'daily' = 'free';
  private daySeed = 0;
  private runSeed = 0; // 이 로비에서 시작할 대회 시드(미리보기·진행 동일 세트)

  constructor() { super('tournament'); }

  init(data: { mode?: 'free' | 'daily'; seed?: number } = {}) {
    this.mode = data.mode ?? 'free';
    // 오늘의 대회: 로컬 날짜(YYYYMMDD) 시드 — 전 세계 동일 대진. 테스트용 seed 주입 허용.
    this.daySeed = (data.seed ?? Number(todayKey())) >>> 0;
    // 자유 대회는 로비 진입 시 시드 고정 → 미리보기 종목 == 실제 치를 종목.
    this.runSeed = this.mode === 'daily' ? this.daySeed : (Date.now() >>> 0);
    this.selectedId = getActiveAthlete();
    this.modeObjects = [];
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    if (!this.textures.exists('sushi')) this.load.image('sushi', TEX.sushi);
    loadFestivalArt(this, ['hub_thumb_pour', 'hub_thumb_rhythm', 'hub_thumb_slice', 'hub_thumb_catch', 'hub_thumb_serve',
      'hub_thumb_latte', 'hub_thumb_roll', 'hub_thumb_grill', 'hub_thumb_noodle']);
    if (!this.textures.exists('hub_thumb_burger')) this.load.image('hub_thumb_burger', burgerTexture('hub_thumb_burger'));
    if (!this.textures.exists(`char_${this.selectedId}`)) this.load.image(`char_${this.selectedId}`, TEX[`char_${this.selectedId}`]);
    const costume = equippedCostume(this.selectedId);
    const assets = ['icon_coin', 'meta_card_frame', 'meta_title_ribbon'];
    if (costume) assets.push(`costume_${costume.id}`);
    loadCollectionArt(this, assets);
    if (!this.textures.exists('icon_back')) this.load.svg('icon_back', TEX.icon_back, { width: 56, height: 56 });
  }

  create() {
    mountFestivalBackdrop(this, 'bg', true);
    const x = this.cx;

    this.text(x, 138, T.title, 64, MENU_COLOR.white).setShadow(0, 4, MENU_COLOR.shadow, 8, false, true);

    // 모드 전환(자유 / 오늘의 대회) + 안내 한 줄
    this.renderModeRow();

    // 코인 잔액(우상단)
    this.renderCoins();

    this.showActiveAthlete();

    // 종목 순서(시드 발췌 — 풀 10종 중 count개)
    this.text(x, 742, T.eventsLabel, 30, MENU_COLOR.white);
    this.renderEventPreview();

    // 대회 시작
    this.action(x, 1024, 456, 118, T.start, true, () => this.startTournament());
    // 메뉴로
    this.action(x, 1174, 456, 96, menu.hub.title, false, () => this.scene.start('hub'));
  }

  private renderCoins() {
    const t = this.add.text(651, 75, getCoins().toLocaleString('ko-KR'), {
      fontFamily: FONT, fontSize: '30px', color: MENU_COLOR.ink,
    }).setOrigin(1, 0.5).setDepth(9);
    const width = Math.max(140, t.width + 62);
    collectionFrame(this, 'meta_card_frame', 667 - width / 2, 75, width, 56, 7);
    this.add.image(667 - width + 27, 75, 'icon_coin').setDisplaySize(34, 34).setDepth(9);
  }

  private showActiveAthlete() {
    const c = validateCharacters(rawChars).roster.find((char) => char.id === this.selectedId);
    if (!c) return;
    const progress = getAthleteProgress(c.id);
    const costume = equippedCostume(c.id, progress);
    const title = equippedTitle(progress);
    collectionFrame(this, 'meta_card_frame', 360, 485, 632, 310, 4);
    this.add.ellipse(188, 476, 224, 211, toInt(MENU_COLOR.courtTint)).setDepth(5);
    this.add.ellipse(188, 574, 164, 23, toInt(MENU_COLOR.primary), 0.19).setDepth(5);
    const model = portrait(this, c.id, 188, 581, 190, 6);
    if (costume) displayCostume(this, model, costume.id);
    this.text(323, 392, COL.active, 28, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.text(323, 444, c.name, 52, MENU_COLOR.ink).setOrigin(0, 0.5);
    if (title) {
      collectionFrame(this, 'meta_title_ribbon', 401, 492, 163, 37, 7);
      this.text(401, 490, title.name, 23, MENU_COLOR.ink).setDepth(8);
    } else {
      this.text(323, 489, c.kind, 27, MENU_COLOR.secondary).setOrigin(0, 0.5);
    }
    this.action(473, 566, 309, 90, COL.change, false,
      () => this.scene.start('collection', { route: { target: 'tournament', mode: this.mode } }));
  }

  // 종목 순서 미리보기(runSeed 발췌). 모드 토글 시 재구성.
  private renderEventPreview() {
    for (const o of this.eventObjects) o.destroy();
    this.eventObjects = [];
    const x = this.cx;
    const events = tournamentEvents(this.runSeed);
    const span = Math.min(118, 600 / Math.max(1, events.length - 1));
    const startX = x - (events.length - 1) * span / 2;
    events.forEach((ev, i) => {
      const ex = startX + i * span;
      const ring = this.add.circle(ex, 820, 44, toInt(MENU_COLOR.paper))
        .setStrokeStyle(3, toInt(MENU_COLOR.paperEdge)).setDepth(5);
      this.eventObjects.push(ring);
      const thumb = EVENT_THUMB[ev];
      if (thumb && this.textures.exists(thumb)) {
        const img = this.add.image(ex, 820, thumb).setDepth(6);
        img.setScale(Math.min(74 / img.width, 74 / img.height));
        this.eventObjects.push(img);
      } else if (EVENT_DOT[ev] !== undefined) {
        this.eventObjects.push(
          this.add.circle(ex, 820, 30, EVENT_DOT[ev]).setStrokeStyle(3, toInt(MENU_COLOR.white)).setDepth(6),
        );
      }
      if (i < events.length - 1) {
        // 종목 연결 화살표(특수문자 대신 벡터 삼각형)
        const sx = ex + span / 2;
        this.eventObjects.push(
          this.add.triangle(sx, 820, 0, -8, 0, 8, 9, 0, toInt(MENU_COLOR.white))
            .setDepth(6).setAlpha(0.82),
        );
      }
    });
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
        this.runSeed = this.mode === 'daily' ? this.daySeed : (Date.now() >>> 0);
        this.renderModeRow();
        this.renderEventPreview();
      });
    });

    let info = T.intro;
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

  private startTournament() {
    const seed = this.runSeed;
    const ctx: TournamentCtx = {
      seed, athleteId: this.selectedId, mode: this.mode, idx: 0,
      events: tournamentEvents(seed), results: [],
    };
    startTournamentEvent(this, ctx);
  }

  // --- 헬퍼 ---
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
