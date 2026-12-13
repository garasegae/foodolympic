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
import { ART, AUDIO, AUDIO_MIX, COLOR, FONT, MOTION, TEX, WINDSOCK, originOf, plateScale, toInt } from './art';
import { FeedbackBus, type AudioConfig } from './audio';
import rawContent from '../content/sushi-toss.json';
import rawChars from '../content/characters.json';

const BEST_KEY = 'foodolympic.sushitoss.best.v1';
const ONBOARD_KEY = 'foodolympic.onboarded.v1';
const DAILY_KEY = 'foodolympic.daily.v1'; // 날짜별 최고기록 { "YYYYMMDD": score }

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
  private mods: CharacterMods = NEUTRAL_MODS;
  private selectObjects: Phaser.GameObjects.GameObject[] = [];

  private sushiImg!: Phaser.GameObjects.Image;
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
    this.fb = new FeedbackBus(this.content.audio as AudioConfig | undefined, AUDIO, AUDIO_MIX);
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
    // ---- FOOD-A002 전체본 PNG(보유분만 로드) ----
    const a2keys: string[] = [
      'medal_gold', 'medal_silver', 'medal_bronze',
      'obstacle_01', 'obstacle_02', 'bg_clean',
      'crowd_left_idle', 'crowd_left_cheer', 'crowd_left_boo',
      'crowd_right_idle', 'crowd_right_cheer', 'crowd_right_boo',
      'fx_perfect', 'fx_spark_01', 'fx_spark_02', 'fx_spark_03',
      'icon_sound_on', 'icon_sound_off', 'icon_haptic_on', 'icon_haptic_off',
    ];
    for (const c of this.chars.roster) {
      for (const f of ['focus', 'happy', 'sad']) a2keys.push(`char_${c.id}_face_${f}`);
    }
    for (const k of a2keys) { if (TEX[k]) this.load.image(k, TEX[k]); }
    for (const m of [1, 2, 3]) {
      const a = ART[`plate_x${m}`];
      this.load.image(`plate_x${m}`, TEX[`plate_x${m}`]);
      this.load.svg(`plate_x${m}_mask`, TEX[`plate_x${m}_mask`], { width: a.framePx[0], height: a.framePx[1] });
    }
    for (const k of ['icon_pause', 'icon_back', 'icon_retry']) {
      this.load.svg(k, TEX[k], { width: 64, height: 64 });
    }
    for (const k of Object.keys(WINDSOCK)) { if (TEX[k]) this.load.image(k, TEX[k]); } // 윈드삭 6컷
  }

  create() {
    this.buildBackground();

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

    this.showCharacterSelect();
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
    this.addToggleChip(width - 116, 72, '소리', 'icon_sound', () => this.fb.isSoundOn(), () => this.fb.toggleSound());
    this.addToggleChip(width - 116 - 176, 72, '진동', 'icon_haptic', () => this.fb.isHapticsOn(), () => this.fb.toggleHaptics());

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
  // 토글 칩. iconBase(sound/haptic) 아이콘 보유 시 아이콘으로 상태 표시(켬/끔=대각선, 색 의존 금지).
  // 아이콘은 히트 타깃이 아니다 — zone(≥44px)이 입력을 받고, 라벨은 접근성 유지로 항상 표시.
  private addToggleChip(cx: number, cy: number, name: string, iconBase: string,
    stateOn: () => boolean, toggle: () => void,
    bucket: Phaser.GameObjects.GameObject[] = this.selectObjects, depthBase: number = D.hudPanel) {
    const w = 160, h = 58;
    const bg = this.add.nineslice(cx, cy, 'panel', undefined, w, h, 48, 48, 48, 48).setDepth(depthBase);
    const hasIcon = !!TEX[`${iconBase}_on`] && this.textures.exists(`${iconBase}_on`);
    const iv = MOTION.toggles.worldIconViewport; // [48,48]
    const icon = hasIcon
      ? this.add.image(cx - 46, cy, `${iconBase}_on`).setDisplaySize(iv[0] * 0.9, iv[1] * 0.9).setDepth(depthBase + 1)
      : undefined;
    const txt = this.add.text(icon ? cx - 16 : cx, cy, '', { fontFamily: FONT, fontSize: '25px', color: COLOR.text })
      .setOrigin(icon ? 0 : 0.5, 0.5).setDepth(depthBase + 1);
    const paint = () => {
      const on = stateOn();
      // 아이콘이 상태(켬/끔)를 전달하므로 라벨은 이름만. 아이콘이 없으면 텍스트로 상태 표기(폴백).
      txt.setText(icon ? name : `${name} ${on ? '켬' : '끔'}`);
      txt.setColor(on ? COLOR.text : COLOR.outline);
      if (icon) icon.setTexture(`${iconBase}_${on ? 'on' : 'off'}`);
      bg.setAlpha(on ? 1 : 0.7);
    };
    paint();
    const zone = this.add.zone(cx, cy, w, h).setInteractive(); // 히트 타깃(≥44 CSS px)
    zone.setData('ui', true);
    zone.on('pointerdown', () => { this.fb.unlock(); toggle(); paint(); });
    bucket.push(bg, zone);
    if (icon) bucket.push(icon);
    bucket.push(txt);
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
    if (!v) { this.gfxWind.clear(); this.hideWindsock(); }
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
    this.hudPanel = this.add.nineslice(24 + 672 / 2, 24 + 148 / 2, 'panel', undefined, 672, 148, 64, 64, 64, 64)
      .setDepth(D.hudPanel);
    // 텍스트 여백 — 패널 둥근 테두리에 붙지 않게 좌우 안쪽으로(좌 x92 / 우 x540) + 상하 중앙 쏠림.
    this.hudTitle = this.add.text(92, 78, '초밥 던지기', {
      fontFamily: FONT, fontSize: '32px', color: COLOR.text,
    }).setOrigin(0, 0.5).setDepth(D.hud);
    this.hudRound = this.add.text(92, 120, '', {
      fontFamily: FONT, fontSize: '24px', color: COLOR.outline,
    }).setOrigin(0, 0.5).setDepth(D.hud);
    this.hudScore = this.add.text(540, 78, '', {
      fontFamily: FONT, fontSize: '32px', color: COLOR.text,
    }).setOrigin(1, 0.5).setDepth(D.hud);
    this.hudBest = this.add.text(540, 120, '', {
      fontFamily: FONT, fontSize: '22px', color: COLOR.outline,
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
      if (res.landing.perfect) { this.spawnPerfectFx(lp.x, lp.y); this.spawnSparkle(lp.x, lp.y); this.fb.fire('perfect'); }
      else this.fb.fire('land');
      this.reactAthlete('happy');
      this.crowdReact('cheer');
    } else if (res.landing.reason === 'obstacle') {
      this.cameras.main.shake(150, 0.006);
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
    // 안전영역 [200,210,520,1040] 안으로 클램프(HUD 예산 고려), 착지점 위로 띄움.
    const fxX = Math.min(520, Math.max(200, x));
    const fxY = Math.min(1040, Math.max(210, y - 120));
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
    this.addToggleChip(cx - 92, height / 2 + 240, '소리', 'icon_sound', () => this.fb.isSoundOn(), () => this.fb.toggleSound(), this.pauseObjects, D.done + 1);
    this.addToggleChip(cx + 92, height / 2 + 240, '진동', 'icon_haptic', () => this.fb.isHapticsOn(), () => this.fb.toggleHaptics(), this.pauseObjects, D.done + 1);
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
    // 메달 원화(금·은·동, 별·포인트·리본 포함)로 표시. 원화 미보유 시 임시 도형 폴백.
    const medalKey = `medal_${tier}`;
    if (this.textures.exists(medalKey)) {
      const medal = this.add.image(x, y, medalKey).setDisplaySize(128, 128).setDepth(D.done);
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
