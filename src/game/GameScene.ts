import Phaser from 'phaser';
import type { Content, RoundState, ThrowResult, Vec2 } from '../engine/types';
import { aimToVelocity, simulateThrow, validateContent } from '../engine/sim';
import { generateRound, obstaclePos, plateCenterX } from '../engine/level';
import {
  NEUTRAL_MODS, resolveMods, validateCharacters,
  type Character, type CharactersConfig, type CharacterMods,
} from '../engine/characters';
import { MENU_COLOR, PAL, plateColor } from './palette';
import { medalFor, pointsToNextMedal, type MedalTier } from '../engine/medal';
import { ART, AUDIO, AUDIO_MIX, COLOR, FONT, MOTION, TEX, WINDSOCK, originOf, plateScale, toInt } from './art';
import { FeedbackBus, type AudioConfig } from './audio';
import { burgerFeedback } from './burgerArt';
import { pourFeedback, rhythmFeedback, sliceFeedback } from './festivalEventArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import rawContent from '../content/sushi-toss.json';
import rawChars from '../content/characters.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { COMBO_MIX, JUICE, flawlessFinale } from './juice';

const BEST_KEY = 'foodolympic.sushitoss.best.v1';
const ONBOARD_KEY = 'foodolympic.onboarded.v1';
const DAILY_KEY = 'foodolympic.daily.v1'; // 날짜별 최고기록 { "YYYYMMDD": score }
const PLAY_HUD_BOTTOM = 245;
// The 1280-unit canvas needs 126 units for a 44px target at 450px viewport height.
const MIN_TOUCH_WORLD = 126;

type Phase = 'select' | 'aiming' | 'flying' | 'resolved' | 'paused' | 'done';
type Mode = 'normal' | 'daily';
// 선수 전신 교체 상태(포즈+표정). 전부 whole-body 교체, 기존 얼굴 위 오버레이 금지.
type AthletePose = 'idle' | 'aim' | 'release' | 'focus' | 'happy' | 'sad';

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
  private selectionEvent: 'sushi' | 'burger' | 'pour' | 'rhythm' | 'slice' = 'sushi';
  private tournament?: TournamentCtx;
  private featuredId?: string;
  private mods: CharacterMods = NEUTRAL_MODS;
  private selectObjects: Phaser.GameObjects.GameObject[] = [];

  private sushiImg!: Phaser.GameObjects.Image;
  private launcherImg!: Phaser.GameObjects.Image;
  private athleteImg?: Phaser.GameObjects.Image;
  private athleteGen = 0; // 포즈 전환 토큰 — idle 복귀 예약의 스테일 방지(전환마다 ++)

  private plateBack: Phaser.GameObjects.Image[] = [];
  private plateFront: Phaser.GameObjects.Image[] = [];
  private plateMask: Phaser.GameObjects.Image[] = [];
  private badgeText: Phaser.GameObjects.Text[] = [];

  private gfxShadow!: Phaser.GameObjects.Graphics;
  private gfxBand!: Phaser.GameObjects.Graphics;
  private gfxDynamic!: Phaser.GameObjects.Graphics; // 장애물 폴백(원화 미보유 시 도형)
  private obstacleImgs: Phaser.GameObjects.Image[] = []; // 장애물 스프라이트 풀(라운드별 재구성)

  // 관중 레이어(clean 배경 + 좌우 관중 + 난간 전경 마스크). 원화 미보유 시 미생성(폴백).
  private crowdSides: { img: Phaser.GameObjects.Image; anchor: Vec2; side: 'left' | 'right' }[] = [];
  private crowdGen = 0; // 관중 반응 토큰(스테일 복귀 방지)
  private crowdReturnTimer?: Phaser.Time.TimerEvent;
  private reduceMotion = false; // prefers-reduced-motion: 관중/FX 정적 처리
  private perfectFx?: Phaser.GameObjects.Image; // PERFECT 워드마크(동시 1개)
  private gfxBadge!: Phaser.GameObjects.Graphics;
  private gfxAim!: Phaser.GameObjects.Graphics;

  private gfxWind!: Phaser.GameObjects.Graphics; // 바람 라벨 크림 바탕(윈드삭 그림 옆)
  private windShadow!: Phaser.GameObjects.Image; // 바람자루 그림자(배경 분리)
  private windImage!: Phaser.GameObjects.Image;  // 바람자루(윈드삭) 스프라이트
  private windLabel!: Phaser.GameObjects.Text;
  private windSway?: Phaser.Tweens.Tween;        // 바람자루 미세 흔들림(렌더 전용)

  private playHud: (Phaser.GameObjects.Graphics | Phaser.GameObjects.Text)[] = [];
  private hudContext!: Phaser.GameObjects.Text;
  private hudContextPlate!: Phaser.GameObjects.Graphics;
  private hudIndicators!: Phaser.GameObjects.Graphics;
  private hudRound!: Phaser.GameObjects.Text;
  private hudScore!: Phaser.GameObjects.Text;
  private hudBest!: Phaser.GameObjects.Text;
  private hudSushi!: Phaser.GameObjects.Text;
  private popup?: Phaser.GameObjects.Container;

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
  private perfectCombo = 0;   // 손맛: 연속 퍼펙트(크레셴도)
  private judged = 0;         // 손맛: 판정한 던지기 수
  private flawed = false;     // 손맛: 퍼펙트가 아닌 판정이 하나라도 있었는가

  private mode: Mode = 'normal';     // 일반 / 오늘의 도전(날짜 시드)
  private dateKey = '';              // 오늘의 도전 날짜키(YYYYMMDD)
  private dailyBest = 0;             // 오늘의 도전 당일 최고기록

  private onboardHint?: Phaser.GameObjects.Text;
  private onboardPanel?: Phaser.GameObjects.Graphics;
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

  init(data: { event?: 'sushi' | 'burger' | 'pour' | 'rhythm' | 'slice'; seed?: number; tournament?: TournamentCtx } = {}) {
    this.selectionEvent = data.event ?? 'sushi';
    this.tournament = data.tournament;
    this.content = validateContent(rawContent);
    this.chars = validateCharacters(rawChars);
    this.best = this.readBest();
    this.seed = (Date.now() & 0xffffffff) >>> 0; // 세션 시드(렌더 입력 — 엔진 밖)
    if (data.seed !== undefined) this.seed = data.seed >>> 0; // 대회: 종목 고정 시드
    this.fb = this.selectionEvent === 'burger' ? burgerFeedback
      : new FeedbackBus(this.content.audio as AudioConfig | undefined, AUDIO, { ...AUDIO_MIX, ...COMBO_MIX });
    this.fb.refreshPreferences();
    this.athleteImg = undefined;
    this.crowdSides = [];
    this.crowdReturnTimer = undefined;
    this.selectObjects = [];
  }

  preload() {
    const selectionKeys = ['bg_clean', 'icon_sound_on', 'icon_sound_off', 'icon_haptic_on', 'icon_haptic_off'];
    for (const c of this.chars.roster) selectionKeys.push(`char_${c.id}`);
    for (const key of selectionKeys) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    if (this.selectionEvent === 'burger') return;
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    this.load.image('launcher', TEX.launcher);
    if (!this.textures.exists('sushi')) this.load.image('sushi', TEX.sushi);
    this.load.image('panel', TEX.panel);
    for (const c of this.chars.roster) {
      // 던지기 포즈(조준/발사) — 보유한 선수만(현재 김밥 샘플). 없으면 idle 유지.
      for (const pose of ['aim', 'release']) {
        const key = `char_${c.id}_${pose}`;
        if (TEX[key]) this.load.image(key, TEX[key]);
      }
    }
    // ---- FOOD-A002 전체본 PNG(보유분만 로드) ----
    const a2keys: string[] = [
      'medal_gold', 'medal_silver', 'medal_bronze',
      'obstacle_01', 'obstacle_02',
      'crowd_left_idle', 'crowd_left_cheer', 'crowd_left_boo',
      'crowd_right_idle', 'crowd_right_cheer', 'crowd_right_boo',
      'fx_perfect', 'fx_spark_01', 'fx_spark_02', 'fx_spark_03',
    ];
    for (const c of this.chars.roster) {
      for (const f of ['focus', 'happy', 'sad']) a2keys.push(`char_${c.id}_face_${f}`);
    }
    for (const k of a2keys) { if (TEX[k] && !this.textures.exists(k)) this.load.image(k, TEX[k]); }
    for (const m of [1, 2, 3]) {
      const a = ART[`plate_x${m}`];
      this.load.image(`plate_x${m}`, TEX[`plate_x${m}`]);
      this.load.svg(`plate_x${m}_mask`, TEX[`plate_x${m}_mask`], { width: a.framePx[0], height: a.framePx[1] });
    }
    this.load.svg('icon_pause', TEX.icon_pause, { width: 64, height: 64 });
    for (const k of Object.keys(WINDSOCK)) { if (TEX[k]) this.load.image(k, TEX[k]); } // 윈드삭 6컷
  }

  create() {
    if (this.selectionEvent === 'burger') {
      mountFestivalBackdrop(this, 'bg_clean');
      this.showCharacterSelect();
      return;
    }
    this.buildBackground();

    this.gfxShadow = this.add.graphics().setDepth(D.shadow);
    this.gfxBand = this.add.graphics().setDepth(D.band);
    this.gfxDynamic = this.add.graphics().setDepth(D.obstacle);
    this.gfxBadge = this.add.graphics().setDepth(D.badge);
    this.gfxAim = this.add.graphics().setDepth(D.aim);

    // 발사대
    this.launcherImg = this.placeArt(this.add.image(0, 0, 'launcher'), 'launcher_body',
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
      this.badgeText[i] = this.menuText(0, 0, '', 35, D.badge + 1);
    });

    // 초밥(투사체) — 표시 크기는 content.render.sushiWorld(물리와 무관)
    const sw = this.sushiWorld();
    this.sushiImg = this.add.image(0, 0, 'sushi').setOrigin(0.5, 0.5)
      .setDisplaySize(sw, sw)
      .setDepth(D.sushi);

    // 바람 표시 — FOOD-A003 바람자루(윈드삭). 방향=자루 끝(초밥 밀리는 쪽), 세기=자루 각도(약 처짐/강 수평).
    // 라벨은 그림 왼쪽아래 작은 크림 바탕 위 Jua 라이브텍스트(아트에 글자 없음).
    this.windShadow = this.add.image(0, 0, 'windsock_weak_right')
      .setDepth(D.wind - 1).setTint(0x1a1a1a).setAlpha(0.22).setVisible(false); // 그림자: 배경과 분리
    this.windImage = this.add.image(0, 0, 'windsock_weak_right').setDepth(D.wind).setVisible(false);
    this.gfxWind = this.add.graphics().setDepth(D.wind); // 라벨 바탕칩(그림 위)
    this.windLabel = this.add.text(0, 0, '바람', {
      fontFamily: FONT, fontSize: '24px', color: COLOR.text,
    }).setOrigin(0.5, 0.5).setDepth(D.hud).setVisible(false);

    this.buildHud();

    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('pointerupoutside', this.onPointerUp, this);

    if (this.tournament) {
      const c = this.chars.roster.find((r) => r.id === this.tournament!.athleteId) ?? this.chars.roster[0];
      this.startSushiRun(c); // 대회: 선수 선택 생략, 바로 초밥 경기
    } else {
      this.showCharacterSelect();
    }
  }

  // 배경 레이어 구성. 관중 원화 보유 시 clean 배경+관중+난간 전경, 미보유 시 기존 배경(관중 없음).
  // 절대 '기존 배경 + 신규 관중 얼굴' 혼합 금지(oldBackgroundFallback 규칙).
  private buildBackground() {
    const { width, height } = this.content.world;
    this.reduceMotion = typeof window !== 'undefined' && !!window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hasCrowd = this.textures.exists('bg_clean')
      && this.textures.exists('crowd_left_idle') && this.textures.exists('crowd_right_idle');
    if (!hasCrowd) {
      this.add.image(0, 0, 'bg').setOrigin(0, 0).setDisplaySize(width, height).setDepth(D.bg);
      return;
    }
    // clean 배경(관중 레이어 베이스)
    this.add.image(0, 0, 'bg_clean').setOrigin(0, 0).setDisplaySize(width, height).setDepth(D.bg);
    // 좌우 관중(선수/접시 뒤, depth2)
    for (const side of ['left', 'right'] as const) {
      const [ax, ay] = MOTION.crowd.sides[side].anchorWorld;
      const img = this.add.image(0, 0, `crowd_${side}_idle`).setDepth(MOTION.crowd.depth);
      this.placeArt(img, `crowd_${side}_idle`, ax, ay);
      this.crowdSides.push({ img, anchor: { x: ax, y: ay }, side });
    }
    // 난간 전경: 같은 clean 배경 복제를 railClipPolygons(월드 폴리곤)로 잘라 관중 위(depth3) → 관중이 난간 뒤로.
    const rail = this.add.image(0, 0, 'bg_clean').setOrigin(0, 0)
      .setDisplaySize(width, height).setDepth(MOTION.crowd.railForegroundDepth);
    const gm = this.make.graphics({}, false);
    gm.fillStyle(0xffffff, 1);
    for (const poly of MOTION.crowd.railClipPolygons) {
      gm.beginPath();
      gm.moveTo(poly[0][0], poly[0][1]);
      for (let i = 1; i < poly.length; i++) gm.lineTo(poly[i][0], poly[i][1]);
      gm.closePath();
      gm.fillPath();
    }
    rail.setMask(gm.createGeometryMask());
    this.crowdIdle(); // idle 텍스처 + 바브(리듀스모션이면 정지)
  }

  // 관중 idle 복귀: 반응 트윈/타이머 종료, 정확한 등록 앵커 복원, idle 텍스처 + 미세 바브.
  private crowdIdle() {
    if (this.crowdReturnTimer) { this.crowdReturnTimer.remove(); this.crowdReturnTimer = undefined; }
    for (const c of this.crowdSides) {
      this.tweens.killTweensOf(c.img);
      c.img.setPosition(c.anchor.x, c.anchor.y);
      c.img.setTexture(`crowd_${c.side}_idle`);
      if (!this.reduceMotion) {
        this.tweens.add({
          targets: c.img, y: c.anchor.y - MOTION.crowd.idleMotion.translateYWorld,
          duration: MOTION.crowd.idleMotion.periodMs / 2, yoyo: true, repeat: -1, ease: 'Sine.easeInOut',
        });
      }
    }
  }

  // 관중 반응: 명중/퍼펙트→cheer, 빗나감/장애물→boo. returnIdleMs 뒤 idle 복귀(최대 1반응·토큰 보호).
  private crowdReact(kind: 'cheer' | 'boo') {
    this.fb.fireCrowd(`crowd_${kind}`); // 관중 함성(쿨다운·동시1). 관중 레이어 미보유여도 음향은 재생.
    if (this.crowdSides.length === 0) return;
    this.crowdGen++;
    const gen = this.crowdGen;
    if (this.crowdReturnTimer) { this.crowdReturnTimer.remove(); this.crowdReturnTimer = undefined; }
    for (const c of this.crowdSides) {
      this.tweens.killTweensOf(c.img);
      c.img.setPosition(c.anchor.x, c.anchor.y); // 교체 전 등록 앵커 복원
      c.img.setTexture(`crowd_${c.side}_${kind}`);
      if (!this.reduceMotion) {
        if (kind === 'cheer') {
          this.tweens.add({
            targets: c.img, y: c.anchor.y - MOTION.crowd.cheerMotion.translateYWorld,
            duration: MOTION.crowd.cheerMotion.durationMs, yoyo: true,
            repeat: MOTION.crowd.cheerMotion.repeat, ease: 'Sine.easeInOut',
          });
        } else {
          this.tweens.add({
            targets: c.img, x: c.anchor.x + MOTION.crowd.booMotion.translateXWorld,
            duration: MOTION.crowd.booMotion.durationMs, yoyo: true,
            repeat: MOTION.crowd.booMotion.repeat, ease: 'Sine.easeInOut',
          });
        }
      }
    }
    this.crowdReturnTimer = this.time.delayedCall(MOTION.crowd.returnIdleMs, () => {
      if (this.crowdGen === gen) this.crowdIdle();
    });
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
    const burger = this.selectionEvent === 'burger';
    if (!burger) {
      this.setBackdropDim(false);
      this.clearOnboard();
      this.sushiImg.setVisible(false);
      this.athleteImg?.setVisible(false);
      this.setPlayVisuals(false);
    }

    for (const object of this.selectObjects) object.destroy();
    this.selectObjects = [];
    const items = this.selectObjects;
    const copy = menu.selection;
    const roster = this.chars.roster;
    const active = Math.max(0, roster.findIndex((character) => character.id === this.featuredId));
    const featured = roster[active];
    const center = this.content.world.width / 2;

    const headerY = burger ? 104 : 95;
    items.push(this.menuPlate(360, headerY, 656, burger ? 152 : 128, D.hudPanel));
    items.push(this.menuText(58, burger ? 81 : headerY, copy.title, 49).setOrigin(0, 0.5));
    if (burger) items.push(this.menuText(60, 132, menu.burger.title, 32, D.hud, MENU_COLOR.secondary).setOrigin(0, 0.5));
    this.addToggleChip(burger ? 482 : 500, headerY, copy.haptics, 'icon_haptic', () => this.fb.isHapticsOn(), () => this.fb.toggleHaptics(), items, D.hudPanel + 1);
    this.addToggleChip(burger ? 612 : 630, headerY, copy.sound, 'icon_sound', () => this.fb.isSoundOn(), () => this.fb.toggleSound(), items, D.hudPanel + 1);

    const modes: Mode[] = burger ? [] : ['normal', 'daily'];
    modes.forEach((mode, index) => {
      this.addMenuAction(items, 194 + index * 332, 229, 324, 110, copy[mode], () => {
        if (mode === this.mode) return;
        this.mode = mode;
        this.fb.fire('select');
        this.showCharacterSelect();
      }, D.hudPanel, this.mode === mode);
    });

    const portraitLift = burger ? 64 : 0;
    items.push(this.menuPlate(center, burger ? 447 : 565, 656, burger ? 464 : 534, D.hudPanel));
    const podium = this.add.graphics().setDepth(D.hudPanel + 1);
    podium.fillStyle(toInt(MENU_COLOR.courtTint));
    podium.fillEllipse(center, 472 - portraitLift, 382, 305);
    podium.fillStyle(toInt(MENU_COLOR.inactive));
    podium.fillEllipse(center, 588 - portraitLift, 294, 49);
    podium.fillStyle(toInt(MENU_COLOR.brass));
    podium.fillEllipse(center, 582 - portraitLift, 294, 41);
    podium.fillStyle(toInt(MENU_COLOR.paper));
    podium.fillEllipse(center, 577 - portraitLift, 274, 32);
    items.push(podium, this.lineupPortrait(featured, center, 571 - portraitLift, 264));
    items.push(this.menuText(center, burger ? 606 : 643, featured.name, 55));
    const description = featured.tagline ?? featured.kind;
    if (!burger) items.push(this.menuText(center, 700, description, 30, D.hud, MENU_COLOR.secondary));

    const stats = [featured.stats.power, featured.stats.precision, featured.stats.stability];
    if (!burger) stats.forEach((value, index) => {
      const x = 158 + index * 202;
      const color = [COLOR.power, COLOR.precision, COLOR.stability][index];
      const track = this.add.graphics().setDepth(D.hud);
      track.fillStyle(toInt(MENU_COLOR.inactive));
      track.fillRoundedRect(x - 66, 786, 132, 12, 6);
      if (value > 0) {
        track.fillStyle(toInt(color));
        track.fillRoundedRect(x - 66, 786, 132 * value, 12, 6);
      }
      items.push(this.menuText(x, 759, copy.stats[index], 29), track);
    });

    const first = Phaser.Math.Clamp(active - 1, 0, Math.max(0, roster.length - 3));
    const visible = roster.slice(first, first + 3);
    const lineupY = burger ? 835 : 935;
    visible.forEach((character, index) => {
      const x = center + (index - (visible.length - 1) / 2) * 222;
      const current = character === featured;
      items.push(this.menuPlate(x, lineupY, 208, 166, D.hudPanel, current));
      items.push(this.lineupPortrait(character, x, lineupY + (burger ? 27 : 18), 90));
      items.push(this.menuText(x, lineupY + (burger ? 57 : 53), character.name, 31, D.hud, current ? MENU_COLOR.white : MENU_COLOR.ink));
      items.push(this.menuZone(x, lineupY, 208, 166, D.hud, () => {
        if (character === featured) return;
        this.featuredId = character.id;
        this.fb.fire('select');
        this.showCharacterSelect();
      }));
    });
    const openHub = () => { this.fb.fire('select'); this.scene.start('hub'); };
    if (burger) {
      this.addMenuAction(items, 154, 1050, 244, 126, menu.hub.title, openHub, D.hudPanel);
      this.addMenuAction(items, 491, 1050, 394, 126, copy.start, () => this.pickCharacter(featured), D.hudPanel, true);
    } else {
      this.addMenuAction(items, center, 1125, 656, 116, copy.start, () => this.pickCharacter(featured), D.hudPanel, true);
      items.push(this.menuText(130, 1228, `‹ ${menu.hub.title}`, 30, D.hud, MENU_COLOR.secondary));
      items.push(this.menuZone(130, 1228, 220, 90, D.hud, openHub));
    }
    if (!burger && this.mode === 'daily') {
      const best = this.readDailyBest(this.todayKey());
      items.push(this.menuText(center, 1228, `${menu.result.dailyBest}  ${this.formatScore(best)}`, 31));
    }
  }

  private lineupPortrait(character: Character, x: number, y: number, visibleHeight: number) {
    const { tex, art } = this.poseKeys(character.id, 'idle');
    const spec = ART[art];
    const [left, top, right, bottom] = spec.inkBoundsPx;
    const scale = visibleHeight / (bottom - top);
    const center = (left + right) / 2;
    return this.placeArt(this.add.image(0, 0, tex), art,
      x + (spec.pivotPx[0] - center) * scale, y,
      [spec.framePx[0] * scale, spec.framePx[1] * scale]).setDepth(D.hud);
  }

  private menuPlate(x: number, y: number, w: number, h: number, depth: number, active = false) {
    const g = this.add.graphics().setDepth(depth);
    const left = x - w / 2;
    const top = y - h / 2;
    const radius = Math.min(34, h / 3);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.22);
    g.fillRoundedRect(left, top + 7, w, h, radius);
    g.fillStyle(toInt(active ? MENU_COLOR.primary : MENU_COLOR.paper));
    g.fillRoundedRect(left, top, w, h, radius);
    g.lineStyle(3, toInt(active ? MENU_COLOR.primaryEdge : MENU_COLOR.paperEdge));
    g.strokeRoundedRect(left, top, w, h, radius);
    g.lineStyle(2, toInt(MENU_COLOR.white), active ? 0.24 : 0.8);
    g.strokeRoundedRect(left + 5, top + 5, w - 10, h - 10, radius - 4);
    return g;
  }

  private menuText(x: number, y: number, text: string, size: number, depth: number = D.hud, color: string = MENU_COLOR.ink) {
    return this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color })
      .setOrigin(0.5).setDepth(depth);
  }

  private menuZone(x: number, y: number, w: number, h: number, depth: number, action: () => void) {
    const zone = this.add.zone(x, y, Math.max(w, MIN_TOUCH_WORLD), Math.max(h, MIN_TOUCH_WORLD))
      .setDepth(depth).setInteractive({ useHandCursor: true });
    zone.setData('ui', true);
    bindMenuPress(zone, () => {
      this.fb.unlock();
      action();
    });
    return zone;
  }

  private addMenuAction(items: Phaser.GameObjects.GameObject[], x: number, y: number,
    w: number, h: number, label: string, action: () => void, depth: number, primary = false) {
    const text = this.menuText(x, y, label, primary ? 41 : 37, depth + 1, primary ? MENU_COLOR.white : MENU_COLOR.ink);
    this.fitText(text, w - 36, primary ? 41 : 37);
    items.push(this.menuPlate(x, y, w, h, depth, primary), text, this.menuZone(x, y, w, h, depth + 2, action));
  }

  private addToggleChip(cx: number, cy: number, name: string, iconBase: string,
    stateOn: () => boolean, toggle: () => void,
    items: Phaser.GameObjects.GameObject[], depth: number) {
    const size = 112;
    const bg = this.menuPlate(cx, cy, size, size, depth);
    const hasIcon = this.textures.exists(`${iconBase}_on`);
    const icon = hasIcon
      ? this.add.image(cx, cy - 16, `${iconBase}_on`).setDisplaySize(46, 46).setDepth(depth + 1)
      : undefined;
    const text = this.menuText(cx, cy + (icon ? 30 : 0), name, 27, depth + 1);
    const paint = () => {
      const on = stateOn();
      icon?.setTexture(`${iconBase}_${on ? 'on' : 'off'}`);
      text.setText(icon ? name : `${name} ${on ? menu.selection.on : menu.selection.off}`);
      text.setColor(on ? MENU_COLOR.ink : MENU_COLOR.secondary);
    };
    paint();
    items.push(bg, text, this.menuZone(cx, cy, size, size, depth + 2, () => { toggle(); paint(); }));
    if (icon) items.push(icon);
  }

  private pickCharacter(c: Character) {
    this.fb.unlock();
    this.fb.fire('select');
    this.featuredId = c.id;
    if (this.selectionEvent === 'burger') {
      this.scene.start('burger', { athleteId: c.id });
      return;
    }
    if (this.selectionEvent === 'pour') {
      pourFeedback.refreshPreferences();
      if (pourFeedback.isSoundOn()) pourFeedback.unlock();
      this.scene.start('pour', { athleteId: c.id });
      return;
    }
    if (this.selectionEvent === 'rhythm') {
      rhythmFeedback.refreshPreferences();
      if (rhythmFeedback.isSoundOn()) rhythmFeedback.unlock();
      this.scene.start('rhythm', { athleteId: c.id });
      return;
    }
    if (this.selectionEvent === 'slice') {
      sliceFeedback.refreshPreferences();
      if (sliceFeedback.isSoundOn()) sliceFeedback.unlock();
      this.scene.start('slice', { athleteId: c.id });
      return;
    }
    this.startSushiRun(c);
  }

  private startSushiRun(c: Character) {
    this.selected = c;
    // 시드: 대회=주입 고정, 오늘의 도전=날짜 고정, 일반=매판 랜덤(렌더 입력 — 엔진 밖).
    if (this.tournament) {
      // this.seed는 init에서 대회 고정 시드로 주입됨 — 그대로 둔다.
    } else if (this.mode === 'daily') {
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
    this.launcherImg.setVisible(v);
    this.gfxShadow.setVisible(v);
    this.gfxBand.setVisible(v);
    this.gfxDynamic.setVisible(v);
    this.gfxBadge.setVisible(v);
    for (const o of this.playHud) o.setVisible(v);
    this.setPauseButtonVisible(v);
    if (!v) { this.gfxAim.clear(); this.hideWindsock(); }
    for (let i = 0; i < this.plateBack.length; i++) {
      this.plateBack[i].setVisible(v);
      this.plateFront[i].setVisible(v);
      this.badgeText[i].setVisible(v);
    }
  }

  // ---- 세트/라운드 ----
  private startSet() {
    this.setBackdropDim(false);
    this.totalScore = 0;
    this.perfectCombo = 0;
    this.judged = 0;
    this.flawed = false;
    this.worldClock = 0;
    this.currentRound = 0;
    this.startRound(0);
  }

  private startRound(index: number) {
    this.currentRound = index;
    this.round = generateRound(this.content, this.seed, index);
    this.round.plates.forEach((plate, i) => {
      this.badgeText[i].setText(`×${plate.multiplier}`);
    });
    this.sushiLeftInRound = this.content.rounds.sushiPerRound;
    this.rebuildObstacles();
    this.applyWindDisplay(); // 바람 세기 표시(라운드당 1회)
    this.crowdIdle(); // 라운드 전환 시 관중 반응 리셋
    this.placeSushiAtLauncher();
    this.phase = 'aiming';
    this.refreshHud();
    if (index === 0) this.maybeShowOnboard();
  }

  // 장애물 스프라이트 풀을 라운드 장애물 수에 맞춘다. 변형(01/02)은 위치로 결정(엔진 RNG 불소비).
  private rebuildObstacles() {
    const have = this.textures.exists('obstacle_01');
    for (const img of this.obstacleImgs) img.destroy();
    this.obstacleImgs = [];
    if (!have) return; // 원화 미보유 → drawDynamic 폴백 도형 사용
    this.round.obstacles.forEach((o, i) => {
      // 결정론적 변형 선택: 초기 좌표+인덱스 기반(렌더 전용, 엔진 난수 미사용).
      const variant = (Math.round(o.x + o.y) + i) % 2 === 0 ? 'obstacle_01' : 'obstacle_02';
      const img = this.add.image(0, 0, variant).setDepth(D.obstacle);
      img.setData('variant', variant);
      this.obstacleImgs[i] = img;
    });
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
      // Use the plate's rendered rim, and keep the same side throughout its travel.
      const right = (a.inkBoundsPx[2] - a.pivotPx[0]) * sc;
      const left = (a.pivotPx[0] - a.inkBoundsPx[0]) * sc;
      const w = 80, h = 50, inset = 12;
      const rightFits = plate.cx + (plate.motion?.amp ?? 0) + right + w / 2 < this.content.world.width - inset;
      const tagX = Phaser.Math.Clamp(
        rightFits ? cx + right : cx - left, w / 2 + inset, this.content.world.width - w / 2 - inset,
      );
      const tagY = plate.cy + 36;
      this.gfxBadge.fillStyle(toInt(MENU_COLOR.shadow), 0.24);
      this.gfxBadge.fillRoundedRect(tagX - w / 2, tagY - h / 2 + 4, w, h, 20);
      this.gfxBadge.fillStyle(toInt(MENU_COLOR.paper));
      this.gfxBadge.fillRoundedRect(tagX - w / 2, tagY - h / 2, w, h, 20);
      this.gfxBadge.lineStyle(4, plateColor(plate.multiplier));
      this.gfxBadge.strokeRoundedRect(tagX - w / 2, tagY - h / 2, w, h, 20);
      this.badgeText[i].setPosition(tagX, tagY + 1);
    });

    // 접시에 담긴 초밥: 이동 접시를 따라 X 동반 + 접촉 그림자
    if (this.seatedSushi) {
      const sp = this.round.plates.find((p) => p.id === this.seatedSushi!.plateId);
      const sx = sp ? plateCenterX(sp, t) + this.seatedSushi.offsetX : this.sushiImg.x;
      this.sushiImg.x = sx;
      this.softShadow(sx, this.seatedSushi.y, this.seatedSushi.w);
    }

    // 장애물: 원화 스프라이트(바디센터 피벗=obstaclePos, 충돌 반지름 o.r 불변). 미보유 시 도형 폴백.
    this.round.obstacles.forEach((o, i) => {
      const p = obstaclePos(o, t);
      const img = this.obstacleImgs[i];
      if (img) {
        const key = (img.getData('variant') as string) ?? 'obstacle_01';
        const a = ART[key];
        const body = a.visibleDiameterWorld ?? 56; // 바디 지름(월드)
        const s = (2 * o.r) / body; // 엔진 반지름에 맞춰 바디 지름 = 2·o.r
        this.placeArt(img, key, p.x, p.y, [a.frameWorld[0] * s, a.frameWorld[1] * s]);
        this.softShadow(p.x, p.y + o.r * 0.8, o.r * 1.6);
      } else {
        this.gfxDynamic.fillStyle(PAL.obstacle, 1);
        this.gfxDynamic.fillCircle(p.x, p.y, o.r);
        this.gfxDynamic.lineStyle(3, PAL.obstacleRim, 0.9);
        this.gfxDynamic.strokeCircle(p.x, p.y, o.r);
      }
    });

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

  }

  // 바람 표시(FOOD-A003 윈드삭): 라운드당 1회. 바람자루 그림(방향=자루 끝, 세기=자루 각도) +
  // 왼쪽아래 작은 크림 바탕 위 Jua 라이브 라벨. 정지 컷 — 트윈/타이머/RNG 없음. 엔진/판정 불변.
  private applyWindDisplay() {
    const g = this.gfxWind;
    g.clear();
    const wind = this.round.wind;
    const tiers = this.content.render?.windDisplay?.tiers;
    // 무풍 또는 티어 미정 → 그림·라벨·바탕·그림자 모두 숨김(직전 강풍 그림 잔존 방지)
    if (wind === 0 || !tiers || tiers.length !== 3) {
      this.hideWindsock();
      return;
    }
    // 세기 선택: host tiers를 그대로 읽음(밸런스 불변). 방향: 음수=left, 양수=right.
    let idx = tiers.findIndex((t) => Math.abs(wind) <= t.maxAbs);
    if (idx < 0) idx = 2;
    const strength = (['weak', 'mid', 'strong'] as const)[idx];
    const direction = wind < 0 ? 'left' : 'right';
    const a = WINDSOCK[`windsock_${strength}_${direction}`];

    // 바람자루 배치: 방향별 피벗 origin + 128world + 밑동 앵커. 앵커는 content SSOT 우선(없으면 에셋 기본).
    // tier.scale 미적용·flipX 금지(좌향은 이미 반전본).
    const id = `windsock_${strength}_${direction}`;
    const ox = a.pivotPx[0] / a.framePx[0];
    const oy = a.pivotPx[1] / a.framePx[1];
    const cfgAnchor = this.content.render?.windDisplay?.anchor;
    const ax = cfgAnchor ? cfgAnchor[0] : a.anchorWorld[0];
    const ay = cfgAnchor ? cfgAnchor[1] : a.anchorWorld[1];
    // 그림자: 같은 그림을 밑동 피벗 기준 겹치고 살짝 오프셋 → 밝은 배경에서 실루엣 분리
    this.windShadow.setTexture(id).setFlipX(false)
      .setOrigin(ox, oy)
      .setDisplaySize(a.frameWorld[0], a.frameWorld[1])
      .setPosition(ax + 5, ay + 6)
      .setVisible(true);
    this.windImage.setTexture(id).setFlipX(false)
      .setOrigin(ox, oy)
      .setDisplaySize(a.frameWorld[0], a.frameWorld[1])
      .setPosition(ax, ay)
      .setVisible(true);

    // 미세 흔들림: 밑동 피벗 기준 ±~2.3° 사인 왕복(렌더 전용, 세기는 그림 각도로 이미 표현). Reduce Motion 제외.
    this.windSway?.stop();
    this.windShadow.setRotation(0);
    this.windImage.setRotation(0);
    if (!this.reduceMotion) {
      this.windSway = this.tweens.add({
        targets: [this.windImage, this.windShadow],
        rotation: { from: -0.04, to: 0.04 },
        duration: 1500, yoyo: true, repeat: -1, ease: 'Sine.InOut',
      });
    }

    // 라벨 + 작은 크림 바탕(깃대 밑동 바로 아래, 화면 안쪽으로 클램프). ×N 배지와 동일 언어.
    this.windLabel.setText(tiers[idx].label);
    const chipW = Math.ceil(this.windLabel.width) + 28;
    const chipH = 32;
    let cx = ax;
    const cy = ay + 30 + chipH / 2;
    const half = chipW / 2;
    cx = Math.max(24 + half, Math.min(this.content.world.width - 24 - half, cx)); // 화면 밖/겹침 방지
    g.fillStyle(toInt(COLOR.cream), 1);
    g.fillRoundedRect(cx - half, cy - chipH / 2, chipW, chipH, 16);
    g.lineStyle(2, toInt(COLOR.outline), 0.9);
    g.strokeRoundedRect(cx - half, cy - chipH / 2, chipW, chipH, 16);
    this.windLabel.setPosition(cx, cy).setVisible(true);
  }

  // 바람자루 전체 숨김 + 흔들림 정지/회전 초기화(무풍·연출 중·메뉴 복귀 공통)
  private hideWindsock() {
    this.windSway?.stop();
    this.windSway = undefined;
    this.windShadow.setRotation(0).setVisible(false);
    this.windImage.setRotation(0).setVisible(false);
    this.windLabel.setVisible(false);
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

  // 포즈/표정별 (텍스처 키, ART 키) 해석. 포즈=throw_*, 표정=face_*, idle=기본.
  private poseKeys(id: string, pose: AthletePose): { tex: string; art: string } {
    if (pose === 'idle') return { tex: `char_${id}`, art: `char_${id}_idle` };
    if (pose === 'aim' || pose === 'release') return { tex: `char_${id}_${pose}`, art: `char_${id}_throw_${pose}` };
    return { tex: `char_${id}_face_${pose}`, art: `char_${id}_face_${pose}` }; // focus/happy/sad
  }

  // 선수 전신 교체(렌더 전용 — 엔진/결정론 무관). 미보유 상태는 idle 폴백.
  // 발 피벗·등록 배율·feet(260,1195)·frame override는 전 상태 동일(납품 assets.json 기준).
  // 전환마다 athleteGen++ → 이전 전환이 예약한 idle 복귀 콜백을 무효화(스테일 타이머 방지).
  private setAthletePose(pose: AthletePose): void {
    if (!this.athleteImg || !this.selected) return;
    this.athleteGen++;
    const id = this.selected.id;
    let use = pose;
    let k = this.poseKeys(id, use);
    if (use !== 'idle' && (!this.textures.exists(k.tex) || !ART[k.art])) { use = 'idle'; k = this.poseKeys(id, 'idle'); }
    const aw = this.athleteWorld();
    this.athleteImg.setTexture(k.tex);
    this.placeArt(this.athleteImg, k.art, 260, 1195, [aw, aw]);
  }

  // 착지 반응 표정: 명중→happy(800ms)/빗나감→sad(650ms) 뒤 idle 복귀. Reduce Motion도 상태 교체만(동일).
  private reactAthlete(expr: 'happy' | 'sad'): void {
    this.setAthletePose(expr); // gen++ (release→idle 예약을 무효화)
    const gen = this.athleteGen;
    const ms = expr === 'happy' ? MOTION.athlete.happyMs : MOTION.athlete.sadMs;
    this.time.delayedCall(ms, () => { if (this.athleteGen === gen) this.setAthletePose('idle'); });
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
    const depth = D.hudPanel;
    const frame = this.menuPlate(360, 104, 668, 154, depth);
    const dividers = this.add.graphics().setDepth(depth + 1);
    dividers.lineStyle(2, toInt(MENU_COLOR.paperEdge), 0.45);
    dividers.lineBetween(211, 54, 211, 154);
    dividers.lineBetween(423, 54, 423, 154);
    const copy = menu.play;
    this.hudRound = this.menuText(118, 108, '', 43);
    this.hudScore = this.menuText(317, 108, '', 51);
    this.hudSushi = this.menuText(502, 108, '', 48);
    this.hudBest = this.menuText(317, 149, '', 25, D.hud, MENU_COLOR.secondary);
    this.hudIndicators = this.add.graphics().setDepth(D.hud);
    this.hudContext = this.menuText(360, 222, '', 28);
    this.hudContextPlate = this.add.graphics().setDepth(depth);
    this.playHud = [
      frame, dividers, this.hudRound, this.hudScore, this.hudSushi, this.hudBest, this.hudIndicators,
      this.hudContext, this.hudContextPlate,
      this.menuText(118, 65, copy.round, 28, D.hud, MENU_COLOR.secondary),
      this.menuText(317, 65, copy.score, 28, D.hud, MENU_COLOR.secondary),
      this.menuText(502, 65, copy.remaining, 27, D.hud, MENU_COLOR.secondary),
    ];
    this.buildPauseButton();
    this.refreshHud();
  }

  private buildPauseButton() {
    const x = 629, y = 104, size = 112;
    const plate = this.menuPlate(x, y, size, size, D.hudPanel + 1, true);
    const icon = this.add.image(x, y, 'icon_pause').setDisplaySize(45, 45).setDepth(D.hud);
    const zone = this.add.zone(x, y, MIN_TOUCH_WORLD, MIN_TOUCH_WORLD).setInteractive();
    zone.setData('ui', true);
    zone.on('pointerdown', () => { this.fb.unlock(); this.openPause(); });
    this.pauseBtn = [plate, icon, zone];
  }

  private setPauseButtonVisible(v: boolean) {
    for (const o of this.pauseBtn) {
      const vis = o as unknown as Phaser.GameObjects.Components.Visible;
      if (typeof vis.setVisible === 'function') vis.setVisible(v);
      if (o.input) o.input.enabled = v;
    }
  }

  private refreshHud() {
    const rounds = this.content.rounds.count;
    const round = this.currentRound + 1;
    const throws = this.content.rounds.sushiPerRound;
    this.hudRound.setText(`${round} / ${rounds}`);
    this.hudScore.setText(this.formatScore(this.totalScore));
    const daily = this.mode === 'daily';
    const bestLabel = daily ? menu.result.dailyBest : menu.result.best;
    this.hudBest.setText(`${bestLabel} ${this.formatScore(daily ? this.dailyBest : this.best)}`);
    this.hudSushi.setText(String(this.sushiLeftInRound));
    this.fitText(this.hudRound, 150, 43);
    this.fitText(this.hudScore, 188, 51);
    this.fitText(this.hudBest, 186, 25);
    this.fitText(this.hudSushi, 110, 48);

    this.hudIndicators.clear();
    if (rounds <= 8) this.drawHudPips(118, rounds, round, MENU_COLOR.secondary);
    if (throws <= 8) this.drawHudPips(502, throws, this.sushiLeftInRound, MENU_COLOR.primary);

    const mode = menu.selection[this.mode];
    this.hudContext.setText(this.selected ? `${this.selected.name}  ·  ${mode}` : mode);
    this.fitText(this.hudContext, 480, 28);
    const w = Math.ceil(this.hudContext.width + 44);
    const x = (this.content.world.width - w) / 2;
    this.hudContextPlate.clear();
    this.hudContextPlate.fillStyle(toInt(MENU_COLOR.primary), 0.98).fillRoundedRect(x, 199, w, 46, 23);
    this.hudContext.setColor(MENU_COLOR.white);
  }

  private drawHudPips(x: number, count: number, filled: number, color: string) {
    const pitch = Math.min(19, 120 / count);
    const diameter = Math.min(11, pitch - 3);
    for (let i = 0; i < count; i++) {
      this.hudIndicators.fillStyle(toInt(i < filled ? color : MENU_COLOR.inactive));
      this.hudIndicators.fillCircle(x + (i - (count - 1) / 2) * pitch, 150, diameter / 2);
    }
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
    if (this.phase !== 'aiming') return;
    this.dragging = true;
    this.setOnboardVisible(false);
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
    if (velocity.x === 0 && velocity.y === 0) {
      this.setAthletePose('idle');
      this.setOnboardVisible(true);
      return;
    }
    this.commitThrow(velocity);
  }

  private drawAimPreview(drag: Vec2, t0: number) {
    const { velocity, power01 } = aimToVelocity(this.content, drag, this.mods);
    const g = this.gfxAim;
    g.clear();
    if (velocity.x === 0 && velocity.y === 0) return;
    const res = simulateThrow(this.content, this.round, velocity, t0, this.mods);
    // 궤적선: 착지까지 전체를 '살짝 투명한 선'으로(점선 아님). 어두운 외곽선 + 밝은 코어 2겹(고대비).
    // 약한 파워는 코어를 코랄로 경고.
    const outline = toInt(COLOR.outline);
    const core = power01 > 0.2 ? toInt(COLOR.cream) : toInt(COLOR.coral);
    const pts = res.points;
    if (pts.length >= 2) {
      const stroke = (w: number, col: number, alpha: number) => {
        g.lineStyle(w, col, alpha);
        g.beginPath();
        g.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
        g.strokePath();
      };
      stroke(9, outline, 0.3);  // 외곽(어두움, 반투명)
      stroke(4.5, core, 0.62);  // 코어(밝음, 반투명)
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
    // 발사 후속 포즈(release) → releaseMs 뒤 대기 복귀(연출 제안, 엔진 tick 불변). Reduce Motion도 상태 교체만.
    this.setAthletePose('release');
    const relGen = this.athleteGen;
    this.time.delayedCall(MOTION.athlete.releaseMs, () => { if (this.athleteGen === relGen) this.setAthletePose('idle'); });
    // 비행 중에는 매 프레임 원근 scale을 적용하므로 발사 스쿼시 트윈은 생략(충돌 방지). 카메라 흔들림만.
    if (!this.reduceMotion) this.cameras.main.shake(70, 0.0035);
    this.fb.fire('launch');
  }

  // ---- 루프 (렌더 전용) ----
  update(_time: number, deltaMs: number) {
    if (this.phase === 'select' || this.phase === 'paused' || this.phase === 'done' || !this.round) return;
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
    // 손맛: 퍼펙트 명중만 콤보를 잇는다. 그 외(일반 명중/빗나감)는 콤보 끊김 + 무결점 해제.
    this.judged += 1;
    const perfectHit = res.landing.kind === 'hit' && res.landing.perfect;
    if (perfectHit) this.perfectCombo += 1;
    else { this.perfectCombo = 0; this.flawed = true; }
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
    const { landing } = res;
    const miss = landing.kind === 'miss';
    const label = miss
      ? menu.play[landing.reason === 'obstacle' ? 'obstacle' : 'miss']
      : `+${this.formatScore(landing.score)}`;
    const text = this.menuText(0, 0, label, 42, D.popup, miss ? MENU_COLOR.ink : MENU_COLOR.white);
    const w = Math.max(128, text.width + 56);
    const pad = 24 + w / 2;
    const x = Phaser.Math.Clamp(landing.point.x, pad, this.content.world.width - pad);
    // Perfect has a wordmark above the plate and a multiplier chip at its lower rim.
    const offsetY = landing.perfect ? 140 : -78;
    const y = Phaser.Math.Clamp(landing.point.y + offsetY, PLAY_HUD_BOTTOM + 40, this.content.world.height - 230);
    const panel = this.menuPlate(0, 0, w, 68, D.popup, !miss);
    const popup = this.add.container(x, y, [panel, text]).setDepth(D.popup + 1);
    this.popup = popup;
    if (!this.reduceMotion) {
      this.time.delayedCall(470, () => {
        if (this.popup !== popup) return;
        this.tweens.add({ targets: popup, y: y - 14, alpha: 0, duration: 330, ease: 'Quad.easeInOut' });
      });
    }
  }

  private clearPopup() {
    if (!this.popup) return;
    this.tweens.killTweensOf(this.popup);
    this.popup.destroy();
    this.popup = undefined;
  }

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
      if (!this.reduceMotion) this.cameras.main.shake(130, 0.003 + 0.0016 * mult);
      this.spawnBurst(lp.x, lp.y, plateColor(mult), 12);
      if (res.landing.perfect) { this.spawnPerfectFx(lp.x, lp.y); this.spawnSparkle(lp.x, lp.y); this.fb.firePitched('perfect', this.perfectCombo); }
      else this.fb.fire('land');
      this.reactAthlete('happy');
      this.crowdReact('cheer');
    } else if (res.landing.reason === 'obstacle') {
      if (!this.reduceMotion) this.cameras.main.shake(150, 0.006);
      this.spawnBurst(lp.x, lp.y, PAL.obstacleRim, 8);
      this.fb.fire('obstacle');
      this.reactAthlete('sad');
      this.crowdReact('boo');
    } else {
      this.fb.fire('miss');
      this.reactAthlete('sad');
      this.crowdReact('boo');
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

  // 스파크: 납품 fx_spark 3종(원화) 흩뿌림. 미보유 시 별 도형 폴백. Reduce Motion=정적 ≤3개.
  private spawnSparkle(x: number, y: number) {
    if (!this.textures.exists('fx_spark_01')) {
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI * 2 * i) / 6;
        const s = this.add.star(x, y, 4, 4, 11, 0xffe08a).setDepth(D.popup);
        this.tweens.add({
          targets: s, x: x + Math.cos(a) * 46, y: y + Math.sin(a) * 46,
          alpha: 0, angle: 140, duration: 460, ease: 'Cubic.easeOut', onComplete: () => s.destroy(),
        });
      }
      return;
    }
    const sp = MOTION.spark;
    const n = this.reduceMotion ? Math.min(3, sp.count) : sp.count;
    for (let i = 0; i < n; i++) {
      const key = sp.ids[i % sp.ids.length];
      const img = this.add.image(x, y, key).setDepth(D.popup);
      this.placeArt(img, key, x, y);
      const a = (Math.PI * 2 * i) / n + (this.reduceMotion ? 0 : Math.random() * 0.5);
      if (this.reduceMotion) {
        img.setPosition(x + Math.cos(a) * sp.spreadWorld * 0.4, y + Math.sin(a) * sp.spreadWorld * 0.4);
        this.tweens.add({ targets: img, alpha: 0, duration: 180, onComplete: () => img.destroy() });
      } else {
        const dist = sp.spreadWorld * (0.5 + Math.random() * 0.5);
        this.tweens.add({
          targets: img, x: x + Math.cos(a) * dist, y: y + Math.sin(a) * dist,
          alpha: 0, scale: img.scaleX * 0.3, angle: 120, duration: sp.durationMs,
          ease: 'Cubic.easeOut', onComplete: () => img.destroy(),
        });
      }
    }
  }

  // PERFECT 워드마크 FX(동시 1개). 앵커=착지점+화면쪽 Y, 월드 안전영역 클램프. 동적 점수 비래스터.
  private spawnPerfectFx(x: number, y: number) {
    if (!this.textures.exists('fx_perfect')) return;
    const m = MOTION.perfect;
    const a = ART.fx_perfect;
    if (this.perfectFx) { this.tweens.killTweensOf(this.perfectFx); this.perfectFx.destroy(); this.perfectFx = undefined; }
    // Keep the whole wordmark below the HUD, including its pop-in overshoot.
    const fxX = Math.min(520, Math.max(200, x));
    const minY = PLAY_HUD_BOTTOM + a.frameWorld[1] * 0.55;
    const fxY = Math.min(1040, Math.max(minY, y - 120));
    const fx = this.add.image(fxX, fxY, 'fx_perfect')
      .setDisplaySize(a.frameWorld[0], a.frameWorld[1]).setDepth(D.popup);
    this.perfectFx = fx;
    const clear = () => { if (this.perfectFx === fx) this.perfectFx = undefined; fx.destroy(); };
    const base = fx.scaleX; // frameWorld 기준 스케일(=최종 1.0 기준)
    if (this.reduceMotion) {
      // 바운스 없음: 정적 엠블럼 + 150ms 페이드
      this.time.delayedCall(150, () => this.tweens.add({ targets: fx, alpha: 0, duration: 150, onComplete: clear }));
      return;
    }
    // 팝 인: scaleKeyframes [[0,0.78],[100,1.06],[180,1]] → base 배수
    const kf = m.scaleKeyframes;
    fx.setScale(base * kf[0][1]);
    this.tweens.add({
      targets: fx, scaleX: base * kf[1][1], scaleY: base * kf[1][1],
      duration: kf[1][0] - kf[0][0], ease: 'Back.easeOut',
      onComplete: () => this.tweens.add({
        targets: fx, scaleX: base * kf[2][1], scaleY: base * kf[2][1],
        duration: kf[2][0] - kf[1][0], ease: 'Quad.easeInOut',
      }),
    });
    // 주의: alpha 트윈에 delay 옵션을 주면(지연 중) 오브젝트가 렌더되지 않는 Phaser 이슈가 있어,
    // delayedCall로 fadeStart 시점에 지연 없는 페이드를 시작한다.
    this.time.delayedCall(m.fadeStartMs, () => this.tweens.add({
      targets: fx, alpha: 0, duration: Math.max(60, m.durationMs - m.fadeStartMs), onComplete: clear,
    }));
  }

  // ---- 온보딩(첫 조작 안내) ----
  private maybeShowOnboard() {
    if (this.onboardHint) return;
    let done = false;
    try { done = localStorage.getItem(ONBOARD_KEY) === '1'; } catch { /* 무시 */ }
    if (done) return;
    this.onboardPanel = this.menuPlate(360, 977, 476, 72, D.onboard);
    this.onboardHint = this.menuText(360, 977, menu.play.onboard, 32, D.onboard + 1);
  }

  private setOnboardVisible(visible: boolean) {
    this.onboardPanel?.setVisible(visible);
    this.onboardHint?.setVisible(visible);
  }

  // 온보딩 힌트 정리(키 기록 없음) — 화면 전환 시 잔상 제거용.
  private clearOnboard() {
    if (!this.onboardHint) return;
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
    if (this.dragging) {
      this.setAthletePose('idle');
      this.setOnboardVisible(true);
    }
    this.dragging = false;
    this.gfxAim.clear();
    this.prePausePhase = this.phase;
    this.phase = 'paused';
    this.setBackdropDim(true);
    this.fb.fire('select');
    this.setPauseButtonVisible(false);
    // 실제 프리즈: 타이머(딜레이콜)·트윈을 멈춰 연출/진행이 얼지 않게 한다(렌더 전용).
    this.time.paused = true;
    this.tweens.pauseAll();

    const { width, height } = this.content.world;
    const cx = width / 2;
    const dim = this.add.graphics().setDepth(D.done);
    dim.fillStyle(toInt(MENU_COLOR.overlay), 0.62).fillRect(0, 0, width, height);
    const panel = this.menuPlate(cx, 635, 570, 738, D.done + 1);
    const title = this.menuText(cx, 363, menu.pause.title, 52, D.done + 2);
    this.pauseObjects = [dim, panel, title];

    this.addMenuAction(this.pauseObjects, cx, 486, 472, 112, menu.pause.resume, () => this.closePause(), D.done + 2, true);
    this.addMenuAction(this.pauseObjects, cx, 614, 472, 112, menu.pause.restart, () => this.pauseRestartRun(), D.done + 2);
    this.addMenuAction(this.pauseObjects, cx, 742, 472, 112, menu.pause.back, () => this.pauseBackToSelect(), D.done + 2);
    this.addToggleChip(cx - 70, 901, menu.selection.sound, 'icon_sound',
      () => this.fb.isSoundOn(), () => this.fb.toggleSound(), this.pauseObjects, D.done + 2);
    this.addToggleChip(cx + 70, 901, menu.selection.haptics, 'icon_haptic',
      () => this.fb.isHapticsOn(), () => this.fb.toggleHaptics(), this.pauseObjects, D.done + 2);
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
    this.setBackdropDim(false);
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

  private setBackdropDim(dim: boolean) {
    document.body.classList.toggle('game-overlay', dim);
  }

  private showDone() {
    this.phase = 'done';
    this.setBackdropDim(true);
    this.setPlayVisuals(false);
    this.sushiImg.setVisible(false);
    this.athleteImg?.setVisible(false);
    this.fb.fire('finish');
    const { width, height } = this.content.world;
    const cx = width / 2;
    const tier = medalFor(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, tier); return; }
    const copy = menu.result;
    const depth = D.done;
    const items = this.doneObjects;

    const dim = this.add.graphics().setDepth(depth);
    dim.fillStyle(toInt(MENU_COLOR.overlay), 0.62);
    dim.fillRect(0, 0, width, height);
    items.push(dim, this.menuPlate(cx, 660, 632, 930, depth + 1));

    items.push(this.menuText(cx, 278, copy.title, 54, depth + 2));
    const mode = menu.selection[this.mode];
    const subtitle = this.selected ? `${this.selected.name}  ·  ${mode}` : mode;
    items.push(this.menuText(cx, 338, subtitle, 31, depth + 2, MENU_COLOR.secondary));
    this.drawMedalBadge(cx, 446, tier);

    items.push(this.menuText(cx, 588, copy.score, 30, depth + 2, MENU_COLOR.secondary));
    const score = this.menuText(cx, 665, this.formatScore(this.totalScore), 98, depth + 2);
    this.fitText(score, 500, 98);
    items.push(score);

    const records: [string, number][] = [[copy.best, this.best]];
    if (this.mode === 'daily') records.push([copy.dailyBest, this.dailyBest]);
    const recordWidth = 544 / records.length - 8;
    records.forEach(([label, value], index) => {
      const x = cx + (index - (records.length - 1) / 2) * (recordWidth + 16);
      const fill = this.add.graphics().setDepth(depth + 2);
      fill.fillStyle(toInt(MENU_COLOR.courtTint));
      fill.fillRoundedRect(x - recordWidth / 2, 739, recordWidth, 108, 24);
      const number = this.menuText(x, 815, this.formatScore(value), 44, depth + 3);
      this.fitText(number, recordWidth - 32, 44);
      items.push(fill, this.menuText(x, 768, label, 29, depth + 3, MENU_COLOR.secondary), number);
    });

    this.addMenuAction(items, cx, 925, 540, 116, copy.retry, () => this.retryResult(), depth + 2, true);
    this.addMenuAction(items, cx, 1053, 540, 112, copy.back, () => this.restart(), depth + 2);

    // 손맛: 무결점 완주(모든 던지기 퍼펙트)면 결과 위에 축하 피날레를 올린다.
    if (!this.flawed && this.judged >= JUICE.finale.minJudgments) {
      flawlessFinale(this, { x: cx, y: 500, depth: depth + 20, label: menu.juice.flawless, fb: this.fb, cue: 'perfect' });
    }
  }

  private formatScore(value: number): string { return value.toLocaleString('ko-KR'); }

  private medalName(tier: MedalTier): string {
    return tier === 'gold' ? '금메달' : tier === 'silver' ? '은메달' : tier === 'bronze' ? '동메달' : '메달 없음';
  }

  private drawMedalBadge(x: number, y: number, tier: MedalTier) {
    const depth = D.done + 2;
    if (tier === 'none') {
      const next = pointsToNextMedal(this.content, this.totalScore);
      const message = next.remaining > 0
        ? `${this.medalName(next.tier)}까지 ${this.formatScore(next.remaining)}점`
        : this.medalName(tier);
      const strip = this.add.graphics().setDepth(depth);
      strip.fillStyle(toInt(MENU_COLOR.inactive));
      strip.fillRoundedRect(x - 232, y - 32, 464, 94, 28);
      this.doneObjects.push(strip, this.menuText(x, y + 15, message, 38, depth + 1));
      return;
    }

    const key = `medal_${tier}`;
    if (this.textures.exists(key)) {
      this.doneObjects.push(this.add.image(x, y, key).setDisplaySize(152, 152).setDepth(depth));
    } else {
      const color = tier === 'gold' ? PAL.medalGold : tier === 'silver' ? PAL.medalSilver : PAL.medalBronze;
      const medal = this.add.graphics().setDepth(depth);
      medal.fillStyle(PAL.medalRim).fillCircle(x, y, 65);
      medal.fillStyle(color).fillCircle(x, y, 57);
      const rank = tier === 'gold' ? '1' : tier === 'silver' ? '2' : '3';
      this.doneObjects.push(medal, this.menuText(x, y, rank, 54, depth + 1));
    }
    this.doneObjects.push(this.menuText(x, y + 91, this.medalName(tier), 33, depth + 1));
  }

  private clearResult() {
    for (const object of this.doneObjects) object.destroy();
    this.doneObjects = [];
  }

  private retryResult() {
    const character = this.selected;
    this.clearResult();
    if (character) this.pickCharacter(character);
    else this.restart();
  }

  private restart() {
    this.clearResult();
    this.selected = undefined;
    this.mods = NEUTRAL_MODS;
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
