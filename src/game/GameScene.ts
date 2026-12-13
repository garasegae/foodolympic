import Phaser from 'phaser';
import type { Content, RoundState, ThrowResult, Vec2 } from '../engine/types';
import { aimToVelocity, simulateThrow, validateContent } from '../engine/sim';
import { generateRound, obstaclePos, plateCenterX } from '../engine/level';
import {
  NEUTRAL_MODS, resolveMods, validateCharacters,
  type Character, type CharactersConfig, type CharacterMods,
} from '../engine/characters';
import { PAL, plateColor } from './palette';
import { medalFor, pointsToNextMedal, type MedalTier } from '../engine/medal';
import { ART, AUDIO, COLOR, FONT, TEX, originOf, plateScale, toInt } from './art';
import { FeedbackBus, type AudioConfig } from './audio';
import rawContent from '../content/sushi-toss.json';
import rawChars from '../content/characters.json';

const BEST_KEY = 'foodolympic.sushitoss.best.v1';
const ONBOARD_KEY = 'foodolympic.onboarded.v1';
const DAILY_KEY = 'foodolympic.daily.v1'; // 날짜별 최고기록 { "YYYYMMDD": score }

type Phase = 'select' | 'aiming' | 'flying' | 'resolved' | 'paused' | 'done';
type Mode = 'normal' | 'daily';

// depth 순서(납품 가이드 기준): 배경0 · 그림자10 · 접시20 · 발사대25 · 고무줄26
// 선수30 · 장애물35 · 초밥40 · 접시앞테두리42 · 조준45 · 배지60 · 바람70 · HUD90/100
const D = {
  bg: 0, shadow: 10, plateBack: 20, launcher: 25, band: 26, athlete: 30,
  obstacle: 35, sushi: 40, plateFront: 42, aim: 45, badge: 60, wind: 70,
  hudPanel: 90, hud: 100, onboard: 105, popup: 110, done: 200,
} as const;

export class GameScene extends Phaser.Scene {
  private content!: Content;
  private chars!: CharactersConfig;
  private selected?: Character;
  private mods: CharacterMods = NEUTRAL_MODS;
  private selectObjects: Phaser.GameObjects.GameObject[] = [];

  private sushiImg!: Phaser.GameObjects.Image;
  private athleteImg?: Phaser.GameObjects.Image;
  private athletePose: 'idle' | 'aim' | 'release' = 'idle';

  private plateBack: Phaser.GameObjects.Image[] = [];
  private plateFront: Phaser.GameObjects.Image[] = [];
  private plateMask: Phaser.GameObjects.Image[] = [];
  private badgeText: Phaser.GameObjects.Text[] = [];

  private gfxShadow!: Phaser.GameObjects.Graphics;
  private gfxBand!: Phaser.GameObjects.Graphics;
  private gfxDynamic!: Phaser.GameObjects.Graphics; // 장애물(임시 도형)
  private gfxBadge!: Phaser.GameObjects.Graphics;
  private gfxAim!: Phaser.GameObjects.Graphics;

  private windIcon!: Phaser.GameObjects.Image;
  private windLabel!: Phaser.GameObjects.Text;

  private hudPanel!: Phaser.GameObjects.NineSlice;
  private hudRound!: Phaser.GameObjects.Text;
  private hudTitle!: Phaser.GameObjects.Text;
  private hudScore!: Phaser.GameObjects.Text;
  private hudBest!: Phaser.GameObjects.Text;
  private hudSushi!: Phaser.GameObjects.Text;
  private popup?: Phaser.GameObjects.Text;

  private cupAnchors: Vec2[] = [];

  private phase: Phase = 'aiming';
  private dragging = false;
  private dragStart: Vec2 = { x: 0, y: 0 };
  private curDrag: Vec2 = { x: 0, y: 0 };

  private seed = 1;
  private round!: RoundState;
  private currentRound = 0;
  private sushiLeftInRound = 0;
  private totalScore = 0;
  private best = 0;

  private mode: Mode = 'normal';     // 일반 / 오늘의 도전(날짜 시드)
  private dateKey = '';              // 오늘의 도전 날짜키(YYYYMMDD)
  private dailyBest = 0;             // 오늘의 도전 당일 최고기록

  private onboardHint?: Phaser.GameObjects.Text;
  private onboardPanel?: Phaser.GameObjects.GameObject;
  private trailAccum = 0;

  private worldClock = 0;
  private flightT0 = 0;
  private flightPoints: Vec2[] = [];
  private flightIndex = 0;
  private flightAccum = 0;
  private flightResult?: ThrowResult;
  private readonly playbackStepHz = 1 / 160;

  private doneObjects: Phaser.GameObjects.GameObject[] = [];
  // 접시에 담긴 초밥: 접시 중심 기준 상대 오프셋으로 저장 → 이동 접시를 따라 같이 움직인다.
  private seatedSushi?: { plateId: string; offsetX: number; y: number; w: number };

  private fb!: FeedbackBus; // 사운드/햅틱(렌더 전용)

  // 일시정지/설정
  private pauseBtn: Phaser.GameObjects.GameObject[] = [];
  private pauseObjects: Phaser.GameObjects.GameObject[] = [];
  private prePausePhase: Phase = 'aiming';

  constructor() { super('game'); }

  init() {
    this.content = validateContent(rawContent);
    this.chars = validateCharacters(rawChars);
    this.best = this.readBest();
    this.seed = (Date.now() & 0xffffffff) >>> 0; // 세션 시드(렌더 입력 — 엔진 밖)
    this.fb = new FeedbackBus(this.content.audio as AudioConfig | undefined, AUDIO);
  }

  preload() {
    this.load.image('bg', TEX.bg);
    this.load.image('launcher', TEX.launcher);
    this.load.image('sushi', TEX.sushi);
    this.load.image('panel', TEX.panel);
    for (const c of this.chars.roster) {
      this.load.image(`char_${c.id}`, TEX[`char_${c.id}`]);
      // 던지기 포즈(조준/발사) — 보유한 선수만(현재 김밥 샘플). 없으면 idle 유지.
      for (const pose of ['aim', 'release']) {
        const key = `char_${c.id}_${pose}`;
        if (TEX[key]) this.load.image(key, TEX[key]);
      }
    }
    if (TEX.medal_gold) this.load.image('medal_gold', TEX.medal_gold);
    for (const m of [1, 2, 3]) {
      const a = ART[`plate_x${m}`];
      this.load.image(`plate_x${m}`, TEX[`plate_x${m}`]);
      this.load.svg(`plate_x${m}_mask`, TEX[`plate_x${m}_mask`], { width: a.framePx[0], height: a.framePx[1] });
    }
    this.load.svg('wind', TEX.wind, { width: 64, height: 64 });
    for (const k of ['icon_pause', 'icon_back', 'icon_retry']) {
      this.load.svg(k, TEX[k], { width: 64, height: 64 });
    }
  }

  create() {
    const { width, height } = this.content.world;

    this.add.image(0, 0, 'bg').setOrigin(0, 0).setDisplaySize(width, height).setDepth(D.bg);

    this.gfxShadow = this.add.graphics().setDepth(D.shadow);
    this.gfxBand = this.add.graphics().setDepth(D.band);
    this.gfxDynamic = this.add.graphics().setDepth(D.obstacle);
    this.gfxBadge = this.add.graphics().setDepth(D.badge);
    this.gfxAim = this.add.graphics().setDepth(D.aim);

    // 발사대
    this.placeArt(this.add.image(0, 0, 'launcher'), 'launcher_body',
      this.content.launch.x, this.content.launch.y + 65).setDepth(D.launcher);
    this.computeCupAnchors();

    // 접시 3개(뒤 원화 + 앞 테두리 가림 + 배지)
    this.content.plates.layout.forEach((p, i) => {
      const key = `plate_x${p.multiplier}`;
      this.plateBack[i] = this.add.image(0, 0, key).setDepth(D.plateBack);
      this.plateFront[i] = this.add.image(0, 0, key).setDepth(D.plateFront);
      const mask = this.make.image({ x: 0, y: 0, key: `${key}_mask`, add: false });
      this.plateMask[i] = mask;
      this.plateFront[i].setMask(mask.createBitmapMask());
      this.badgeText[i] = this.add.text(0, 0, '', {
        fontFamily: FONT, fontSize: '30px', color: COLOR.text,
      }).setOrigin(0.5).setDepth(D.badge);
    });

    // 초밥(투사체) — 표시 크기는 content.render.sushiWorld(물리와 무관)
    const sw = this.sushiWorld();
    this.sushiImg = this.add.image(0, 0, 'sushi').setOrigin(0.5, 0.5)
      .setDisplaySize(sw, sw)
      .setDepth(D.sushi);

    // 바람 표시 — HUD 패널(y 24~172) 아래에 배치해 가림 방지
    this.windLabel = this.add.text(width - 150, 208, '바람', {
      fontFamily: FONT, fontSize: '26px', color: COLOR.outline,
    }).setOrigin(0.5).setDepth(D.wind).setVisible(false);
    this.windIcon = this.add.image(width - 98, 208, 'wind').setDepth(D.wind).setVisible(false);

    this.buildHud();

    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('pointerupoutside', this.onPointerUp, this);

    this.showCharacterSelect();
  }

  // 아트 등록: origin = pivot/frame, 표시크기 = frameWorld(균등 스케일).
  private placeArt(img: Phaser.GameObjects.Image, key: string, x: number, y: number,
    frameWorld?: [number, number]): Phaser.GameObjects.Image {
    const a = ART[key];
    const [ox, oy] = originOf(a);
    const fw = frameWorld ?? a.frameWorld;
    return img.setOrigin(ox, oy).setDisplaySize(fw[0], fw[1]).setPosition(x, y);
  }

  private computeCupAnchors() {
    const l = ART.launcher_body;
    const s = l.scaleWorldPerPixel ?? 0;
    const gx = this.content.launch.x, gy = this.content.launch.y + 65;
    this.cupAnchors = (l.cupAnchorsPx ?? []).map(([px, py]) => ({
      x: gx + (px - l.pivotPx[0]) * s,
      y: gy + (py - l.pivotPx[1]) * s,
    }));
  }

  // ---- 캐릭터 선택 ----
  private showCharacterSelect() {
    this.phase = 'select';
    this.clearOnboard(); // 플레이 중 떠 있던 온보딩 힌트 잔상 제거
    const { width } = this.content.world;
    this.sushiImg.setVisible(false);
    this.athleteImg?.setVisible(false);
    this.setPlayVisuals(false);

    const title = this.add.text(width / 2, 120, '선수 선택', {
      fontFamily: FONT, fontSize: '48px', color: COLOR.text,
    }).setOrigin(0.5).setDepth(D.hud);
    this.selectObjects = [title];

    // 설정 토글(소리/진동) — 임시 텍스트 칩. 전용 아이콘은 워홀 2차 발주 대상.
    this.addToggleChip(width - 116, 72, '소리', () => this.fb.isSoundOn(), () => this.fb.toggleSound());
    this.addToggleChip(width - 116 - 176, 72, '진동', () => this.fb.isHapticsOn(), () => this.fb.toggleHaptics());

    // 모드 전환(일반 / 오늘의 도전). 오늘의 도전은 날짜 시드 고정 + 당일 최고기록.
    this.addModeChip();

    const roster = this.chars.roster;
    const px = 36, cardW = width - 72, cardH = 246, gap = 26, startY = 200;
    roster.forEach((c, i) => {
      const y = startY + i * (cardH + gap);
      const panel = this.add.nineslice(px + cardW / 2, y + cardH / 2, 'panel', undefined,
        cardW, cardH, 64, 64, 64, 64).setDepth(D.hudPanel);
      this.selectObjects.push(panel);

      if (this.selected?.id === c.id) {
        const bar = this.add.graphics().setDepth(D.hud);
        bar.fillStyle(toInt(COLOR.jade), 1);
        bar.fillRoundedRect(px + 15, y + 65, 8, 116, 4);
        this.selectObjects.push(bar);
      }

      const img = this.placeArt(this.add.image(0, 0, `char_${c.id}`), `char_${c.id}_idle`,
        px + 122, y + 206, [192, 192]).setDepth(D.hud);
      const name = this.add.text(px + 249, y + 54, c.name, {
        fontFamily: FONT, fontSize: '40px', color: COLOR.text,
      }).setOrigin(0, 0.5).setDepth(D.hud);
      const kind = this.add.text(px + 249, y + 95, c.kind, {
        fontFamily: FONT, fontSize: '28px', color: COLOR.outline,
      }).setOrigin(0, 0.5).setDepth(D.hud);
      this.selectObjects.push(img, name, kind);

      const stats: Array<[string, number, string]> = [
        ['파워', c.stats.power, COLOR.power],
        ['정밀', c.stats.precision, COLOR.precision],
        ['안정', c.stats.stability, COLOR.stability],
      ];
      stats.forEach(([label, val, col], si) => {
        const yy = y + 137 + si * 36;
        const lab = this.add.text(px + 249, yy, label, {
          fontFamily: FONT, fontSize: '24px', color: COLOR.text,
        }).setOrigin(0, 0.5).setDepth(D.hud);
        const bar = this.add.graphics().setDepth(D.hud);
        bar.fillStyle(toInt('#dbd4ad'), 1);
        bar.fillRoundedRect(px + 336, yy - 8, 264, 16, 8);
        bar.fillStyle(toInt(col), 1);
        bar.fillRoundedRect(px + 336, yy - 8, 264 * val, 16, 8);
        this.selectObjects.push(lab, bar);
      });

      const zone = this.add.zone(px + cardW / 2, y + cardH / 2, cardW, cardH).setInteractive();
      zone.on('pointerdown', () => this.pickCharacter(c));
      this.selectObjects.push(zone);
    });
  }

  // 설정 칩(소리/진동). ON=진하게, OFF=흐리게. bucket으로 수명 관리.
  private addToggleChip(cx: number, cy: number, name: string, stateOn: () => boolean, toggle: () => void,
    bucket: Phaser.GameObjects.GameObject[] = this.selectObjects, depthBase: number = D.hudPanel) {
    const w = 160, h = 58;
    const bg = this.add.nineslice(cx, cy, 'panel', undefined, w, h, 48, 48, 48, 48).setDepth(depthBase);
    const txt = this.add.text(cx, cy, '', { fontFamily: FONT, fontSize: '25px', color: COLOR.text })
      .setOrigin(0.5).setDepth(depthBase + 1);
    const paint = () => {
      const on = stateOn();
      txt.setText(`${name} ${on ? '켬' : '끔'}`);
      txt.setColor(on ? COLOR.text : COLOR.outline);
      bg.setAlpha(on ? 1 : 0.55);
    };
    paint();
    const zone = this.add.zone(cx, cy, w, h).setInteractive();
    zone.setData('ui', true);
    zone.on('pointerdown', () => { this.fb.unlock(); toggle(); paint(); });
    bucket.push(bg, txt, zone);
  }

  // 모드 전환 칩(일반 ↔ 오늘의 도전). 오늘의 도전이면 당일 최고기록을 함께 표시.
  private addModeChip() {
    const { width } = this.content.world;
    const cx = width / 2, cy = 168, w = 440, h = 60;
    const bg = this.add.nineslice(cx, cy, 'panel', undefined, w, h, 48, 48, 48, 48).setDepth(D.hudPanel);
    const txt = this.add.text(cx, cy, '', { fontFamily: FONT, fontSize: '26px', color: COLOR.text })
      .setOrigin(0.5).setDepth(D.hud);
    const paint = () => {
      if (this.mode === 'daily') {
        const b = this.readDailyBest(this.todayKey());
        txt.setText(b > 0 ? `오늘의 도전 · 최고 ${b}` : '오늘의 도전');
      } else {
        txt.setText('일반 모드');
      }
    };
    paint();
    const zone = this.add.zone(cx, cy, w, h).setInteractive();
    zone.setData('ui', true);
    zone.on('pointerdown', () => {
      this.fb.unlock();
      this.mode = this.mode === 'normal' ? 'daily' : 'normal';
      this.fb.fire('select');
      paint();
    });
    this.selectObjects.push(bg, txt, zone);
  }

  private pickCharacter(c: Character) {
    this.fb.unlock();
    this.fb.fire('select');
    this.selected = c;
    // 시드: 오늘의 도전=날짜 고정, 일반=매판 랜덤(렌더 입력 — 엔진 밖).
    if (this.mode === 'daily') {
      this.dateKey = this.todayKey();
      this.seed = Number(this.dateKey) >>> 0;
      this.dailyBest = this.readDailyBest(this.dateKey);
    } else {
      this.seed = (Date.now() & 0xffffffff) >>> 0;
    }
    this.mods = resolveMods(this.chars, c);
    for (const o of this.selectObjects) o.destroy();
    this.selectObjects = [];
    // 발사대 옆 선수(대기 포즈)
    if (!this.athleteImg) this.athleteImg = this.add.image(0, 0, `char_${c.id}`).setDepth(D.athlete);
    this.setAthletePose('idle');
    this.athleteImg.setVisible(true);
    this.sushiImg.setVisible(true);
    this.setPlayVisuals(true);
    this.startSet();
  }

  // 게임 플레이용 시각요소(HUD·접시 원화) 표시/숨김 — 선택 화면에서 겹침 방지.
  private setPlayVisuals(v: boolean) {
    this.hudPanel.setVisible(v);
    for (const o of [this.hudTitle, this.hudRound, this.hudScore, this.hudBest, this.hudSushi]) o.setVisible(v);
    this.setPauseButtonVisible(v);
    if (!v) { this.windIcon.setVisible(false); this.windLabel.setVisible(false); }
    for (let i = 0; i < this.plateBack.length; i++) {
      this.plateBack[i].setVisible(v);
      this.plateFront[i].setVisible(v);
      this.badgeText[i].setVisible(v);
    }
  }

  // ---- 세트/라운드 ----
  private startSet() {
    this.totalScore = 0;
    this.currentRound = 0;
    this.startRound(0);
  }

  private startRound(index: number) {
    this.currentRound = index;
    this.round = generateRound(this.content, this.seed, index);
    this.sushiLeftInRound = this.content.rounds.sushiPerRound;
    this.placeSushiAtLauncher();
    this.phase = 'aiming';
    this.refreshHud();
    if (index === 0) this.maybeShowOnboard();
  }

  // 매 프레임: 접시(이동)·장애물·바람·그림자·고무줄·배지
  private drawDynamic(t: number) {
    this.gfxShadow.clear();
    this.gfxDynamic.clear();
    this.gfxBadge.clear();
    this.gfxBand.clear();

    // 선수 발밑 그림자
    this.softShadow(260, 1197, 42);

    // 접시
    this.round.plates.forEach((plate, i) => {
      const cx = plateCenterX(plate, t);
      const key = `plate_x${plate.multiplier}`;
      const a = ART[key];
      const sc = plateScale(a, plate.halfWidth);
      const dw = a.framePx[0] * sc, dh = a.framePx[1] * sc;
      const [ox, oy] = originOf(a);
      for (const img of [this.plateBack[i], this.plateFront[i], this.plateMask[i]]) {
        img.setOrigin(ox, oy).setDisplaySize(dw, dh).setPosition(cx, plate.cy);
      }
      this.softShadow(cx, plate.cy + 40, (a.visibleWidthWorld ?? plate.halfWidth * 2) * 0.9);
      // 배지
      this.gfxBadge.fillStyle(toInt(COLOR.cream), 1);
      this.gfxBadge.fillRoundedRect(cx - 40, plate.cy + 64, 80, 48, 20);
      this.gfxBadge.lineStyle(3, toInt(COLOR.outline), 1);
      this.gfxBadge.strokeRoundedRect(cx - 40, plate.cy + 64, 80, 48, 20);
      this.badgeText[i].setText(`×${plate.multiplier}`).setPosition(cx, plate.cy + 88);
    });

    // 접시에 담긴 초밥: 이동 접시를 따라 X 동반 + 접촉 그림자
    if (this.seatedSushi) {
      const sp = this.round.plates.find((p) => p.id === this.seatedSushi!.plateId);
      const sx = sp ? plateCenterX(sp, t) + this.seatedSushi.offsetX : this.sushiImg.x;
      this.sushiImg.x = sx;
      this.softShadow(sx, this.seatedSushi.y, this.seatedSushi.w);
    }

    // 장애물(임시 도형 — 후속 발주 대상)
    for (const o of this.round.obstacles) {
      const p = obstaclePos(o, t);
      this.gfxDynamic.fillStyle(PAL.obstacle, 1);
      this.gfxDynamic.fillCircle(p.x, p.y, o.r);
      this.gfxDynamic.lineStyle(3, PAL.obstacleRim, 0.9);
      this.gfxDynamic.strokeCircle(p.x, p.y, o.r);
    }

    // 고무줄(발사대 컵 → 초밥)
    if (this.phase === 'aiming' && this.athleteImg) {
      this.gfxBand.lineStyle(8, toInt(COLOR.text), 1);
      for (const c of this.cupAnchors) {
        this.gfxBand.beginPath();
        this.gfxBand.moveTo(c.x, c.y);
        this.gfxBand.lineTo(this.sushiImg.x, this.sushiImg.y);
        this.gfxBand.strokePath();
      }
    }

    // 바람 화살표
    const windOn = this.round.wind !== 0;
    this.windIcon.setVisible(windOn);
    this.windLabel.setVisible(windOn);
    if (windOn) this.windIcon.setFlipX(this.round.wind < 0);
  }

  private softShadow(x: number, y: number, w: number) {
    this.gfxShadow.fillStyle(toInt(COLOR.outline), 0.2);
    this.gfxShadow.fillEllipse(x, y, w, w / 4);
  }

  private placeSushiAtLauncher() {
    this.tweens.killTweensOf(this.sushiImg);
    this.setAthletePose('idle'); // 다음 초밥 장전 — 대기 포즈로 복귀
    this.seatedSushi = undefined; // 다음 초밥 장전 — 이전 접촉 그림자 제거
    // 시뮬 시작점(content.launch)과 표시 시작점을 일치 — 발사 순간 점프 없음.
    this.sushiImg.setPosition(this.content.launch.x, this.content.launch.y);
    this.sushiImg.setRotation(0);
    this.sushiImg.setScale(this.sushiScaleAt(this.content.launch.y));
    this.sushiImg.setVisible(true);
  }

  private sushiWorld(): number {
    return this.content.render?.sushiWorld ?? ART.sushi_projectile.frameWorld[0];
  }

  private athleteWorld(): number {
    return this.content.render?.athleteWorld ?? ART.char_gimbap_idle.frameWorld[0];
  }

  // 선수 포즈 교체(렌더 전용 — 엔진/결정론 무관). 포즈 미보유 선수는 idle 유지.
  // 발 피벗·등록 배율·feet(260,1195)·frame override는 idle과 동일(납품 assets.json 기준).
  private setAthletePose(pose: 'idle' | 'aim' | 'release'): void {
    if (!this.athleteImg || !this.selected) return;
    const id = this.selected.id;
    let use = pose;
    if (pose !== 'idle') {
      const texKey = `char_${id}_${pose}`;
      const artKey = `char_${id}_throw_${pose}`;
      if (!this.textures.exists(texKey) || !ART[artKey]) use = 'idle';
    }
    this.athletePose = use;
    const texKey = use === 'idle' ? `char_${id}` : `char_${id}_${use}`;
    const artKey = use === 'idle' ? `char_${id}_idle` : `char_${id}_throw_${use}`;
    const aw = this.athleteWorld();
    this.athleteImg.setTexture(texKey);
    this.placeArt(this.athleteImg, artKey, 260, 1195, [aw, aw]);
  }

  private sushiBaseScale(): number {
    return this.sushiWorld() / ART.sushi_projectile.framePx[0];
  }

  // 원근: y가 발사대쪽(nearY)이면 1배, 먼 쪽(farY)이면 farScale배. 초밥이 날아가며 커지고 작아진다.
  private perspectiveScale(y: number): number {
    const p = this.content.render?.perspective;
    const nearY = p?.nearY ?? this.content.launch.y;
    const farY = p?.farY ?? 360;
    const farScale = p?.farScale ?? 0.5;
    const t = (y - farY) / (nearY - farY); // far=0, near=1
    const s = farScale + (1 - farScale) * t;
    return Math.min(1, Math.max(farScale, s));
  }

  // 특정 y에서 초밥에 적용할 실제 scale(기본 표시배율 × 원근).
  private sushiScaleAt(y: number): number {
    return this.sushiBaseScale() * this.perspectiveScale(y);
  }

  private buildHud() {
    this.hudPanel = this.add.nineslice(24 + 672 / 2, 24 + 148 / 2, 'panel', undefined, 672, 148, 64, 64, 64, 64)
      .setDepth(D.hudPanel);
    this.hudTitle = this.add.text(72, 72, '초밥 던지기', {
      fontFamily: FONT, fontSize: '36px', color: COLOR.text,
    }).setOrigin(0, 0.5).setDepth(D.hud);
    this.hudRound = this.add.text(72, 120, '', {
      fontFamily: FONT, fontSize: '26px', color: COLOR.outline,
    }).setOrigin(0, 0.5).setDepth(D.hud);
    this.hudScore = this.add.text(560, 72, '', {
      fontFamily: FONT, fontSize: '34px', color: COLOR.text,
    }).setOrigin(1, 0.5).setDepth(D.hud);
    this.hudBest = this.add.text(560, 120, '', {
      fontFamily: FONT, fontSize: '24px', color: COLOR.outline,
    }).setOrigin(1, 0.5).setDepth(D.hud);
    this.hudSushi = this.add.text(this.content.world.width / 2, this.content.world.height - 38, '', {
      fontFamily: FONT, fontSize: '26px', color: COLOR.text,
    }).setOrigin(0.5).setDepth(D.hud);
    this.buildPauseButton();
    this.refreshHud();
  }

  // HUD 우상단 일시정지 버튼(아이콘=icon_pause). 플레이 중에만 표시/반응.
  private buildPauseButton() {
    const cx = 648, cy = 98, r = 40;
    const g = this.add.graphics().setDepth(D.hud);
    g.fillStyle(toInt(COLOR.cream), 1); g.fillCircle(cx, cy, r);
    g.lineStyle(3, toInt(COLOR.outline), 0.9); g.strokeCircle(cx, cy, r);
    const icon = this.add.image(cx, cy, 'icon_pause').setDisplaySize(40, 40).setDepth(D.hud);
    const zone = this.add.zone(cx, cy, 88, 88).setInteractive(); // 터치타깃 ≥44pt
    zone.setData('ui', true);
    zone.on('pointerdown', () => { this.fb.unlock(); this.openPause(); });
    this.pauseBtn = [g, icon, zone];
  }

  private setPauseButtonVisible(v: boolean) {
    for (const o of this.pauseBtn) {
      const vis = o as unknown as Phaser.GameObjects.Components.Visible;
      if (typeof vis.setVisible === 'function') vis.setVisible(v);
      if (o.input) o.input.enabled = v;
    }
  }

  private refreshHud() {
    this.hudRound.setText(
      `라운드 ${this.currentRound + 1} / ${this.content.rounds.count}` +
      (this.selected ? `  ·  ${this.selected.name}` : '') +
      (this.mode === 'daily' ? '  ·  오늘의 도전' : ''),
    );
    this.hudScore.setText(`${this.totalScore}`);
    this.hudBest.setText(`BEST ${this.best}`);
    this.hudSushi.setText(this.selected ? `남은 초밥 ${this.sushiLeftInRound}개` : '');
    this.hudTitle.setVisible(this.phase !== 'select');
    // 패널 밖·서로 겹침 방지: 내용/점수/모드가 길어도 폭 예산 안에 들도록 자동 축소.
    // 상단줄 x72~560(제목 좌 / 점수 우), 하단줄 x72~560(라운드 좌 / BEST 우), 우측 일시정지 x608~.
    this.fitText(this.hudTitle, 240, 36);
    this.fitText(this.hudScore, 200, 34);
    this.fitText(this.hudRound, 320, 26);
    this.fitText(this.hudBest, 150, 24);
  }

  // 텍스트가 maxWidth(월드px)를 넘으면 기준 폰트에서 1px씩 줄여 맞춘다(최소 16px). 렌더 전용.
  private fitText(obj: Phaser.GameObjects.Text, maxWidth: number, basePx: number): void {
    let size = basePx;
    obj.setFontSize(size);
    while (obj.width > maxWidth && size > 16) {
      size -= 1;
      obj.setFontSize(size);
    }
  }

  // ---- 입력 ----
  private onPointerDown(p: Phaser.Input.Pointer, currentlyOver: Phaser.GameObjects.GameObject[]) {
    this.fb.unlock(); // 첫 제스처에 오디오 컨텍스트 활성화
    // UI 요소(일시정지 버튼·메뉴·토글) 위 탭은 게임 입력으로 처리하지 않음.
    if (currentlyOver && currentlyOver.some((o) => o.getData?.('ui'))) return;
    if (this.phase === 'done') { this.restart(); return; }
    if (this.phase !== 'aiming') return;
    this.dragging = true;
    this.dragStart = { x: p.worldX, y: p.worldY };
    this.curDrag = { x: 0, y: 0 };
    this.setAthletePose('aim'); // 조준/힘모음 포즈
    this.fb.fire('stretch'); // 고무줄 당김 시작
  }

  private onPointerMove(p: Phaser.Input.Pointer) {
    if (!this.dragging || this.phase !== 'aiming') return;
    this.curDrag = { x: p.worldX - this.dragStart.x, y: p.worldY - this.dragStart.y };
  }

  private onPointerUp(p: Phaser.Input.Pointer) {
    if (!this.dragging || this.phase !== 'aiming') return;
    this.dragging = false;
    this.gfxAim.clear();
    const drag = { x: p.worldX - this.dragStart.x, y: p.worldY - this.dragStart.y };
    const { velocity } = aimToVelocity(this.content, drag, this.mods);
    if (velocity.x === 0 && velocity.y === 0) { this.setAthletePose('idle'); return; } // 취소 → 대기
    this.commitThrow(velocity);
  }

  private drawAimPreview(drag: Vec2, t0: number) {
    const { velocity, power01 } = aimToVelocity(this.content, drag, this.mods);
    const g = this.gfxAim;
    g.clear();
    if (velocity.x === 0 && velocity.y === 0) return;
    const res = simulateThrow(this.content, this.round, velocity, t0, this.mods);
    // 궤적 점: 초록 필드에 묻히지 않도록 어두운 외곽선 + 밝은 크림 코어(고대비).
    // 약한 파워는 코어를 코랄로 경고. alpha는 먼 쪽(착지부)도 읽히게 0.55 이상 유지.
    const outline = toInt(COLOR.outline);
    const core = power01 > 0.2 ? toInt(COLOR.cream) : toInt(COLOR.coral);
    const n = res.points.length;
    for (let i = 0; i < n; i += 5) {
      const pt = res.points[i];
      const a = 0.55 + 0.4 * (1 - i / n); // 발사대 쪽 진하고 착지 쪽도 또렷
      g.fillStyle(outline, Math.min(1, a + 0.1));
      g.fillCircle(pt.x, pt.y, 7);
      g.fillStyle(core, a);
      g.fillCircle(pt.x, pt.y, 4.2);
    }
    // 예측 착지 마커: 명중=옥색 / 퍼펙트=노랑 / 빗나감=코랄. 크림 링으로 배경과 분리.
    const lp = res.landing.point;
    const hit = res.landing.kind === 'hit';
    const mkCol = hit ? (res.landing.perfect ? toInt(COLOR.yellow) : toInt(COLOR.jade)) : toInt(COLOR.coral);
    g.lineStyle(5, toInt(COLOR.cream), 0.95);
    g.strokeCircle(lp.x, lp.y, 17);
    g.lineStyle(3, mkCol, 1);
    g.strokeCircle(lp.x, lp.y, 17);
    g.fillStyle(mkCol, 0.9);
    g.fillCircle(lp.x, lp.y, 5);
  }

  private commitThrow(velocity: Vec2) {
    this.hideOnboard();
    this.flightT0 = this.worldClock;
    this.flightResult = simulateThrow(this.content, this.round, velocity, this.flightT0, this.mods);
    this.flightPoints = this.flightResult.points;
    this.flightIndex = 0;
    this.flightAccum = 0;
    this.trailAccum = 0;
    this.phase = 'flying';
    // 발사 후속 포즈 → 약150ms 뒤 대기 복귀(연출 제안, 엔진 tick 불변). Reduce Motion에서도 상태 교체만.
    this.setAthletePose('release');
    this.time.delayedCall(150, () => { if (this.athletePose === 'release') this.setAthletePose('idle'); });
    // 비행 중에는 매 프레임 원근 scale을 적용하므로 발사 스쿼시 트윈은 생략(충돌 방지). 카메라 흔들림만.
    this.cameras.main.shake(70, 0.0035);
    this.fb.fire('launch');
  }

  // ---- 루프 (렌더 전용) ----
  update(_time: number, deltaMs: number) {
    if (this.phase === 'select' || this.phase === 'paused' || !this.round) return;
    const ds = deltaMs / 1000;

    if (this.phase === 'flying' && this.flightResult) {
      this.flightAccum += ds;
      while (this.flightAccum >= this.playbackStepHz && this.flightIndex < this.flightPoints.length - 1) {
        this.flightIndex++;
        this.flightAccum -= this.playbackStepHz;
      }
      this.worldClock = this.flightT0 + this.flightIndex * this.content.sim.dt;
      const pt = this.flightPoints[this.flightIndex];
      this.sushiImg.setPosition(pt.x, pt.y);
      this.sushiImg.setScale(this.sushiScaleAt(pt.y)); // 원근: 멀어지면 작게, 가까우면 크게
      this.sushiImg.rotation += ds * 10;
      this.trailAccum += ds;
      if (this.trailAccum >= 0.018) { this.trailAccum = 0; this.addTrailDot(pt.x, pt.y); }
      if (this.flightIndex >= this.flightPoints.length - 1) this.resolveThrow();
    } else {
      this.worldClock += ds;
    }

    this.drawDynamic(this.worldClock);
    if (this.dragging && this.phase === 'aiming') this.drawAimPreview(this.curDrag, this.worldClock);
  }

  private resolveThrow() {
    const res = this.flightResult!;
    this.phase = 'resolved';
    this.totalScore += res.landing.score;
    this.sushiLeftInRound -= 1;
    if (this.totalScore > this.best) { this.best = this.totalScore; this.writeBest(this.best); }
    if (this.mode === 'daily' && this.totalScore > this.dailyBest) {
      this.dailyBest = this.totalScore;
      this.writeDailyBest(this.dateKey, this.dailyBest);
    }
    this.refreshHud();
    // 착지: 각도 0 정착. 명중이면 '담기듯' — 접시폭에 맞게 줄이며 접시 안에 안착.
    this.sushiImg.setRotation(0);
    this.seatedSushi = undefined;
    if (res.landing.kind === 'hit') this.seatSushiInPlate(res);
    this.showLandingPopup(res);
    this.playLandingJuice(res);

    this.time.delayedCall(850, () => {
      this.clearPopup();
      if (this.sushiLeftInRound > 0) {
        this.placeSushiAtLauncher();
        this.phase = 'aiming';
      } else if (this.currentRound + 1 < this.content.rounds.count) {
        this.startRound(this.currentRound + 1);
      } else {
        this.showDone();
      }
    });
  }

  private showLandingPopup(res: ThrowResult) {
    const landing = res.landing;
    const point = landing.point;
    let msg: string;
    let color: string;
    if (landing.kind === 'miss') {
      msg = landing.reason === 'obstacle' ? '쿵!' : 'MISS';
      color = COLOR.outline;
    } else if (landing.perfect) {
      msg = `PERFECT  +${landing.score}`; color = COLOR.coral;
    } else {
      msg = `+${landing.score}`; color = COLOR.text;
    }
    this.popup = this.add.text(point.x, point.y - 50, msg, {
      fontFamily: FONT, fontSize: '36px', color,
    }).setOrigin(0.5).setDepth(D.popup);
    this.tweens.add({ targets: this.popup, y: point.y - 110, alpha: 0, duration: 820, ease: 'Cubic.easeOut' });
  }

  private clearPopup() { this.popup?.destroy(); this.popup = undefined; }

  // 명중 시 '담기듯 안착': 비행 끝 크기 → 접시폭에 맞는 안착 크기로 짧게 정착(작게만).
  // 바닥이 접시에 닿도록 restScale 기준으로 Y오프셋. 물리/점수는 불변(렌더 전용).
  private seatSushiInPlate(res: ThrowResult) {
    const lp = res.landing.point;
    const a = ART.sushi_projectile;
    const framePxW = a.framePx[0];
    const plate = this.round.plates.find((p) => p.id === res.landing.plateId);
    const halfW = plate?.halfWidth ?? this.content.sim.sushiRadius;
    const fitRatio = this.content.render?.landedFitRatio ?? 0.72;
    const fitScale = (fitRatio * 2 * halfW) / framePxW;
    const flightScale = this.sushiScaleAt(lp.y);
    const rest = Math.min(flightScale, fitScale); // 접시보다 크면 줄이고, 이미 작으면 그대로
    // 착지 Y: 그림 '잉크 바닥'을 접시 표면에 정확히 접촉(스케일 정확). 표시 배율이 바뀌어도 접시마다 일관.
    // inkBottomPx = 피벗에서 잉크 하단까지 프레임px, rest로 스케일 → 화면상 피벗 아래 거리.
    const surfaceY = lp.y + this.content.sim.sushiRadius;
    const inkBottomPx = a.inkBoundsPx[3] - a.pivotPx[1];
    const restY = surfaceY - inkBottomPx * rest;

    this.tweens.killTweensOf(this.sushiImg);
    this.tweens.chain({
      targets: this.sushiImg,
      tweens: [
        { scaleX: flightScale * 1.16, scaleY: flightScale * 0.84, duration: 60, ease: 'Quad.easeOut' },
        { scaleX: rest, scaleY: rest, y: restY, duration: 165, ease: 'Back.easeOut' },
      ],
    });
    // 접시 중심 기준 상대 오프셋 저장 → drawDynamic이 매 프레임 접시를 따라 X 이동.
    // X만 추적(접시는 X로만 움직이고 cy 고정). 그림자 y도 접시 표면 고정.
    const offsetX = plate ? lp.x - plateCenterX(plate, this.worldClock) : 0;
    this.seatedSushi = {
      plateId: res.landing.plateId!,
      offsetX,
      y: lp.y + this.content.sim.sushiRadius,
      w: framePxW * rest * 0.72,
    };
  }

  // ---- 타격감(juice) — 렌더 전용, 엔진 무관 ----
  private playLandingJuice(res: ThrowResult) {
    const lp = res.landing.point;
    if (res.landing.kind === 'hit') {
      const mult = res.landing.multiplier ?? 1;
      this.cameras.main.shake(130, 0.003 + 0.0016 * mult);
      this.spawnBurst(lp.x, lp.y, plateColor(mult), 12);
      if (res.landing.perfect) { this.spawnSparkle(lp.x, lp.y); this.fb.fire('perfect'); }
      else this.fb.fire('land');
    } else if (res.landing.reason === 'obstacle') {
      this.cameras.main.shake(150, 0.006);
      this.spawnBurst(lp.x, lp.y, PAL.obstacleRim, 8);
      this.fb.fire('obstacle');
    } else {
      this.fb.fire('miss');
    }
  }

  private addTrailDot(x: number, y: number) {
    const r = this.content.sim.sushiRadius * 0.5 * this.perspectiveScale(y);
    const d = this.add.circle(x, y, r, 0xffffff, 0.3).setDepth(D.sushi - 1);
    this.tweens.add({ targets: d, alpha: 0, scale: 0.3, duration: 240, onComplete: () => d.destroy() });
  }

  private spawnBurst(x: number, y: number, color: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * 0.6;
      const dist = 26 + Math.random() * 34;
      const p = this.add.circle(x, y, 5, color, 1).setDepth(D.popup);
      this.tweens.add({
        targets: p, x: x + Math.cos(a) * dist, y: y + Math.sin(a) * dist,
        alpha: 0, scale: 0.2, duration: 340, ease: 'Cubic.easeOut', onComplete: () => p.destroy(),
      });
    }
  }

  private spawnSparkle(x: number, y: number) {
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6;
      const s = this.add.star(x, y, 4, 4, 11, 0xffe08a).setDepth(D.popup);
      this.tweens.add({
        targets: s, x: x + Math.cos(a) * 46, y: y + Math.sin(a) * 46,
        alpha: 0, angle: 140, duration: 460, ease: 'Cubic.easeOut', onComplete: () => s.destroy(),
      });
    }
  }

  // ---- 온보딩(첫 조작 안내) ----
  private maybeShowOnboard() {
    if (this.onboardHint) return;
    let done = false;
    try { done = localStorage.getItem(ONBOARD_KEY) === '1'; } catch { /* 무시 */ }
    if (done) return;
    this.onboardPanel = this.add.nineslice(360, 953, 'panel', undefined, 480, 78, 64, 64, 64, 64)
      .setDepth(D.hudPanel);
    this.onboardHint = this.add.text(360, 953, '당겼다 놓아 접시를 노려요', {
      fontFamily: FONT, fontSize: '28px', color: COLOR.text,
    }).setOrigin(0.5).setDepth(D.onboard);
    this.tweens.add({ targets: [this.onboardHint, this.onboardPanel], y: 940, yoyo: true, repeat: -1, duration: 700, ease: 'Sine.easeInOut' });
  }

  // 온보딩 힌트 정리(키 기록 없음) — 화면 전환 시 잔상 제거용.
  private clearOnboard() {
    if (!this.onboardHint) return;
    this.tweens.killTweensOf(this.onboardHint);
    if (this.onboardPanel) this.tweens.killTweensOf(this.onboardPanel);
    this.onboardHint.destroy();
    this.onboardPanel?.destroy();
    this.onboardHint = undefined;
    this.onboardPanel = undefined;
  }

  // 첫 투척 시: 온보딩 완료 기록 후 제거(다음부터 안 보임).
  private hideOnboard() {
    if (!this.onboardHint) return;
    try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 무시 */ }
    this.clearOnboard();
  }

  // ---- 일시정지 / 설정 ----
  private openPause() {
    if (this.phase === 'paused' || this.phase === 'select' || this.phase === 'done') return;
    this.dragging = false;
    this.gfxAim.clear();
    this.prePausePhase = this.phase;
    this.phase = 'paused';
    this.fb.fire('select');
    this.setPauseButtonVisible(false);
    // 실제 프리즈: 타이머(딜레이콜)·트윈을 멈춰 연출/진행이 얼지 않게 한다(렌더 전용).
    this.time.paused = true;
    this.tweens.pauseAll();

    const { width, height } = this.content.world;
    const cx = width / 2;
    const dim = this.add.graphics().setDepth(D.done);
    dim.fillStyle(toInt(COLOR.text), 0.72); dim.fillRect(0, 0, width, height);
    const panel = this.add.nineslice(cx, height / 2, 'panel', undefined, 540, 760, 64, 64, 64, 64).setDepth(D.done);
    const title = this.add.text(cx, height / 2 - 300, '일시정지', {
      fontFamily: FONT, fontSize: '46px', color: COLOR.text,
    }).setOrigin(0.5).setDepth(D.done + 1);
    this.pauseObjects = [dim, panel, title];

    this.addMenuButton(cx, height / 2 - 170, 420, 104, '이어하기', () => this.closePause(), 'resume');
    this.addMenuButton(cx, height / 2 - 40, 420, 96, '다시하기', () => this.pauseRestartRun(), 'icon_retry');
    this.addMenuButton(cx, height / 2 + 74, 420, 96, '선수 선택', () => this.pauseBackToSelect(), 'icon_back');

    const sub = this.add.text(cx, height / 2 + 176, '설정', {
      fontFamily: FONT, fontSize: '28px', color: COLOR.outline,
    }).setOrigin(0.5).setDepth(D.done + 1);
    this.pauseObjects.push(sub);
    this.addToggleChip(cx - 92, height / 2 + 240, '소리', () => this.fb.isSoundOn(), () => this.fb.toggleSound(), this.pauseObjects, D.done + 1);
    this.addToggleChip(cx + 92, height / 2 + 240, '진동', () => this.fb.isHapticsOn(), () => this.fb.toggleHaptics(), this.pauseObjects, D.done + 1);
  }

  // 일시정지 메뉴 버튼(크림 패널 + 아이콘 + 라벨). resume은 아이콘 대신 재생 삼각형(도형).
  private addMenuButton(cx: number, cy: number, w: number, h: number, label: string,
    onTap: () => void, icon: string) {
    const bg = this.add.nineslice(cx, cy, 'panel', undefined, w, h, 64, 64, 64, 64).setDepth(D.done + 1);
    const ix = cx - w / 2 + 58;
    if (icon === 'resume') {
      const tri = this.add.graphics().setDepth(D.done + 2);
      tri.fillStyle(toInt(COLOR.jade), 1);
      tri.fillTriangle(ix - 16, cy - 18, ix - 16, cy + 18, ix + 20, cy);
      this.pauseObjects.push(tri);
    } else {
      const img = this.add.image(ix, cy, icon).setDisplaySize(42, 42).setDepth(D.done + 2);
      this.pauseObjects.push(img);
    }
    const txt = this.add.text(cx + 28, cy, label, {
      fontFamily: FONT, fontSize: '34px', color: COLOR.text,
    }).setOrigin(0.5).setDepth(D.done + 2);
    const zone = this.add.zone(cx, cy, w, h).setInteractive();
    zone.setData('ui', true);
    zone.on('pointerdown', () => { this.fb.unlock(); onTap(); });
    this.pauseObjects.push(bg, txt, zone);
  }

  private destroyPauseOverlay() {
    for (const o of this.pauseObjects) o.destroy();
    this.pauseObjects = [];
  }

  private closePause() {
    this.destroyPauseOverlay();
    this.time.paused = false;
    this.tweens.resumeAll();
    this.phase = this.prePausePhase;
    this.setPauseButtonVisible(true);
  }

  // 현재 판을 같은 선수·시드로 처음부터 다시(대기중 타이머/트윈 정리).
  private pauseRestartRun() {
    this.destroyPauseOverlay();
    this.time.paused = false;
    this.tweens.resumeAll();
    this.time.removeAllEvents();
    this.tweens.killTweensOf(this.sushiImg);
    this.clearPopup();
    this.setPauseButtonVisible(true);
    this.startSet();
  }

  // 선수 선택 화면으로(대기중 타이머/트윈 정리 후 기존 restart 재사용).
  private pauseBackToSelect() {
    this.destroyPauseOverlay();
    this.time.paused = false;
    this.tweens.resumeAll();
    this.time.removeAllEvents();
    this.tweens.killTweensOf(this.sushiImg);
    this.clearPopup();
    this.restart();
  }

  private showDone() {
    this.phase = 'done';
    this.setPauseButtonVisible(false);
    this.fb.fire('finish');
    const { width, height } = this.content.world;
    const cx = width / 2;
    const tier = medalFor(this.content, this.totalScore);
    const bestTier = medalFor(this.content, this.best);

    const panel = this.add.graphics().setDepth(D.done);
    panel.fillStyle(toInt(COLOR.text), 0.78);
    panel.fillRect(0, 0, width, height);
    const t1 = this.add.text(cx, height / 2 - 230, '대회 종료', {
      fontFamily: FONT, fontSize: '44px', color: COLOR.cream,
    }).setOrigin(0.5).setDepth(D.done);
    this.doneObjects = [panel, t1];

    // 메달(임시 도형 — 입고 시 medal_gold/silver/bronze 스프라이트로 교체)
    this.drawMedalBadge(cx, height / 2 - 120, tier);

    const t2 = this.add.text(cx, height / 2 + 10, `${this.totalScore}`, {
      fontFamily: FONT, fontSize: '68px', color: COLOR.yellow,
    }).setOrigin(0.5).setDepth(D.done);
    const bestLabel = (bestTier !== 'none'
      ? `BEST ${this.best}  ·  최고 ${this.medalName(bestTier)}`
      : `BEST ${this.best}`)
      + (this.mode === 'daily' ? `\n오늘의 도전 최고 ${this.dailyBest}` : '');
    const t3 = this.add.text(cx, height / 2 + 86, bestLabel, {
      fontFamily: FONT, fontSize: '28px', color: COLOR.cream, align: 'center',
    }).setOrigin(0.5).setDepth(D.done);
    const t4 = this.add.text(cx, height / 2 + 164, '탭하여 선수 다시 선택', {
      fontFamily: FONT, fontSize: '30px', color: COLOR.cream,
    }).setOrigin(0.5).setDepth(D.done);
    this.doneObjects.push(t2, t3, t4);

    if (tier === 'gold') this.spawnSparkle(cx, height / 2 - 120);
  }

  private medalName(tier: MedalTier): string {
    return tier === 'gold' ? '금메달' : tier === 'silver' ? '은메달' : tier === 'bronze' ? '동메달' : '메달 없음';
  }

  // 임시 메달 배지(원형 도형 + 라벨). 미수여면 다음 메달까지 남은 점수 안내.
  private drawMedalBadge(x: number, y: number, tier: MedalTier) {
    if (tier === 'none') {
      const next = pointsToNextMedal(this.content, this.totalScore);
      const msg = next.remaining > 0
        ? `${this.medalName(next.tier)}까지 ${next.remaining}점`
        : '메달 없음';
      const t = this.add.text(x, y, msg, {
        fontFamily: FONT, fontSize: '30px', color: COLOR.cream,
      }).setOrigin(0.5).setDepth(D.done);
      this.doneObjects.push(t);
      return;
    }
    // 금메달: 납품 원화(별·옥색 포인트·리본 포함)로 표시. 은/동은 원화 입고 전까지 임시 도형.
    if (tier === 'gold' && this.textures.exists('medal_gold')) {
      const medal = this.add.image(x, y, 'medal_gold').setDisplaySize(128, 128).setDepth(D.done);
      const name = this.add.text(x, y + 92, this.medalName(tier), {
        fontFamily: FONT, fontSize: '32px', color: COLOR.cream,
      }).setOrigin(0.5).setDepth(D.done);
      this.doneObjects.push(medal, name);
      return;
    }
    const col = tier === 'gold' ? PAL.medalGold : tier === 'silver' ? PAL.medalSilver : PAL.medalBronze;
    const g = this.add.graphics().setDepth(D.done);
    g.fillStyle(PAL.medalRim, 1); g.fillCircle(x, y, 58);
    g.fillStyle(col, 1); g.fillCircle(x, y, 48);
    g.lineStyle(4, PAL.medalRim, 0.9); g.strokeCircle(x, y, 48);
    const mark = this.add.text(x, y - 2, tier === 'gold' ? '1' : tier === 'silver' ? '2' : '3', {
      fontFamily: FONT, fontSize: '46px', color: COLOR.text,
    }).setOrigin(0.5).setDepth(D.done);
    const name = this.add.text(x, y + 92, this.medalName(tier), {
      fontFamily: FONT, fontSize: '32px', color: COLOR.cream,
    }).setOrigin(0.5).setDepth(D.done);
    this.doneObjects.push(g, mark, name);
  }

  private restart() {
    for (const o of this.doneObjects) o.destroy();
    this.doneObjects = [];
    this.seed = (Date.now() & 0xffffffff) >>> 0;
    this.selected = undefined;
    this.mods = NEUTRAL_MODS;
    this.refreshHud();
    this.showCharacterSelect();
  }

  // ---- 세이브 (로컬, 서버 0) ----
  private readBest(): number {
    try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
  }
  private writeBest(v: number) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch { /* 무시 */ }
  }

  // 오늘의 도전: 로컬 날짜(YYYYMMDD). Date는 렌더 레이어라 허용(엔진 시드로만 전달).
  private todayKey(): string {
    const d = new Date();
    const mm = `${d.getMonth() + 1}`.padStart(2, '0');
    const dd = `${d.getDate()}`.padStart(2, '0');
    return `${d.getFullYear()}${mm}${dd}`;
  }
  private readDailyBest(key: string): number {
    try {
      const raw = localStorage.getItem(DAILY_KEY);
      if (!raw) return 0;
      const map = JSON.parse(raw) as Record<string, number>;
      return Number(map[key]) || 0;
    } catch { return 0; }
  }
  private writeDailyBest(key: string, v: number) {
    try {
      const raw = localStorage.getItem(DAILY_KEY);
      const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      map[key] = v;
      localStorage.setItem(DAILY_KEY, JSON.stringify(map));
    } catch { /* 무시 */ }
  }
}
