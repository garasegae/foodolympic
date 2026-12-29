import Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import { createAthleteBadge, preloadAthleteBadge } from './athleteBadge';
import { bindMenuPress } from './menuPress';
import { collectionFrame, loadCollectionArt } from './collectionArt';
import { equippedTitle, getAthleteProgress } from '../meta/economy';
import { eventPlaySeed, type TournamentCtx } from './tournamentFlow';
import menu from '../content/menu.json';

// 1280-단위 캔버스에서 450px 뷰포트 44px 터치타깃 = 126단위.
const MIN_TOUCH_WORLD = 126;
const PAUSE_OVERLAY_KEY = 'pauseOverlay';

export const EVENT_HEADER = { y: 79, width: 656, height: 100 } as const;
const PAUSE_RIGHT_INSET = 100;
const ATHLETE_BADGE_RIGHT_INSET = 215;

export function preloadEventHeader(scene: Phaser.Scene, athleteId: string) {
  preloadAthleteBadge(scene, athleteId);
  if (equippedTitle(getAthleteProgress(athleteId))) loadCollectionArt(scene, ['meta_title_ribbon']);
  if (!scene.textures.exists('icon_pause')) {
    scene.load.svg('icon_pause', TEX.icon_pause, { width: 64, height: 64 });
  }
}

// 일시정지가 건드리는 피드백 버스 인터페이스(종목별 버스 공용).
export interface PauseBus {
  unlock(): void;
  fire(name: string): void;
  isSoundOn(): boolean;
  isHapticsOn(): boolean;
  toggleSound(): boolean;
  toggleHaptics(): boolean;
}

interface PauseOverlayData {
  fb: PauseBus;
  resume: () => void;
  restart: () => void;
  back: () => void;
}

/** 공용 일시정지 오버레이. 부모 씬을 scene.pause()로 얼리고 위에 띄운다(렌더 전용 — 엔진/상태 불변). */
export class PauseOverlayScene extends Phaser.Scene {
  constructor() { super(PAUSE_OVERLAY_KEY); }

  preload() {
    const icons = ['icon_sound_on', 'icon_sound_off', 'icon_haptic_on', 'icon_haptic_off'];
    for (const key of icons) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
  }

  create(data: PauseOverlayData) {
    const width = this.scale.width;
    const height = this.scale.height;
    const cx = width / 2;
    let handled = false; // 더블탭 방지: 첫 선택만 반영.
    const once = (run: () => void) => () => { if (handled) return; handled = true; run(); };

    const dim = this.add.graphics().setDepth(0);
    dim.fillStyle(toInt(MENU_COLOR.overlay), 0.62).fillRect(0, 0, width, height);
    // 뒤 씬으로 입력이 새지 않도록 전면 캐처(부모는 pause라 입력이 꺼지지만 안전장치).
    this.add.zone(cx, height / 2, width, height).setInteractive();

    this.plate(cx, 635, 570, 738, 1);
    this.text(cx, 363, menu.pause.title, 52, 2);

    this.menuAction(cx, 486, 472, 112, menu.pause.resume, data.fb, once(data.resume), true);
    this.menuAction(cx, 614, 472, 112, menu.pause.restart, data.fb, once(data.restart), false);
    this.menuAction(cx, 742, 472, 112, menu.pause.back, data.fb, once(data.back), false);

    this.toggleChip(cx - 70, 901, menu.selection.sound, 'icon_sound',
      () => data.fb.isSoundOn(), () => data.fb.toggleSound());
    this.toggleChip(cx + 70, 901, menu.selection.haptics, 'icon_haptic',
      () => data.fb.isHapticsOn(), () => data.fb.toggleHaptics());
  }

  private plate(x: number, y: number, w: number, h: number, depth: number, active = false) {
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

  private text(x: number, y: number, label: string, size: number, depth: number, color: string = MENU_COLOR.ink) {
    return this.add.text(x, y, label, { fontFamily: FONT, fontSize: `${size}px`, color })
      .setOrigin(0.5).setDepth(depth);
  }

  private zone(x: number, y: number, w: number, h: number, depth: number, action: () => void) {
    const zone = this.add.zone(x, y, Math.max(w, MIN_TOUCH_WORLD), Math.max(h, MIN_TOUCH_WORLD))
      .setDepth(depth).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, action);
    return zone;
  }

  private menuAction(x: number, y: number, w: number, h: number, label: string,
    fb: PauseBus, run: () => void, primary: boolean) {
    this.plate(x, y, w, h, 2, primary);
    this.text(x, y, label, primary ? 41 : 37, 3, primary ? MENU_COLOR.white : MENU_COLOR.ink);
    this.zone(x, y, w, h, 4, () => { fb.unlock(); fb.fire('select'); run(); });
  }

  private toggleChip(cx: number, cy: number, name: string, iconBase: string,
    stateOn: () => boolean, toggle: () => void) {
    const size = 112;
    this.plate(cx, cy, size, size, 2);
    const hasIcon = this.textures.exists(`${iconBase}_on`);
    const icon = hasIcon
      ? this.add.image(cx, cy - 16, `${iconBase}_on`).setDisplaySize(46, 46).setDepth(3)
      : undefined;
    const text = this.text(cx, cy + (icon ? 30 : 0), name, 27, 3);
    const paint = () => {
      const on = stateOn();
      icon?.setTexture(`${iconBase}_${on ? 'on' : 'off'}`);
      text.setText(icon ? name : `${name} ${on ? menu.selection.on : menu.selection.off}`);
      text.setColor(on ? MENU_COLOR.ink : MENU_COLOR.secondary);
    };
    paint();
    this.zone(cx, cy, size, size, 4, () => { toggle(); paint(); });
  }
}

interface EventHeaderOpts {
  event: 'burger' | 'pour' | 'rhythm' | 'slice' | 'catch' | 'serve' | 'latte' | 'roll' | 'grill' | 'noodle' | 'pudding' | 'popcorn' | 'sort';
  fb: PauseBus;
  athleteId: () => string;
  canPause: () => boolean;
  tournament?: TournamentCtx;
  badge?: boolean; // 선수가 화면에 직접 나오는 종목은 끈다(기본 켜짐)
}

/** Keep the visible plate inset while preserving a larger touch target. */
export function createPauseButton(scene: Phaser.Scene, y: number, depth: number, onPause: () => void) {
  const x = scene.scale.width - PAUSE_RIGHT_INSET;
  const size = 76;
  const left = x - size / 2;
  const top = y - size / 2;
  const radius = 24;

  const plate = scene.add.graphics().setDepth(depth);
  plate.fillStyle(toInt(MENU_COLOR.shadow), 0.25).fillRoundedRect(left, top + 4, size, size, radius);
  plate.fillStyle(toInt(MENU_COLOR.primary)).fillRoundedRect(left, top, size, size, radius);
  plate.lineStyle(3, toInt(MENU_COLOR.primaryEdge)).strokeRoundedRect(left, top, size, size, radius);

  const icon = scene.textures.exists('icon_pause')
    ? scene.add.image(x, y, 'icon_pause').setDisplaySize(42, 42).setDepth(depth + 1)
    : scene.add.text(x, y, menu.pause.title, { fontFamily: FONT, fontSize: '17px', color: MENU_COLOR.white })
      .setOrigin(0.5).setDepth(depth + 1);

  const zone = scene.add.zone(x, y, MIN_TOUCH_WORLD, MIN_TOUCH_WORLD)
    .setDepth(depth + 2).setInteractive({ useHandCursor: true });
  zone.setData('ui', true);
  zone.on('pointerdown', onPause);
  return [plate, icon, zone];
}

/** The title row shares its mascot badge and pause control across the six events. */
export function createEventHeaderControls(scene: Phaser.Scene, opts: EventHeaderOpts) {
  const badge = opts.badge === false ? [] : [createAthleteBadge(scene, opts.athleteId(),
    scene.scale.width - ATHLETE_BADGE_RIGHT_INSET, EVENT_HEADER.y)];
  const title = equippedTitle(getAthleteProgress(opts.athleteId()));
  const ribbon = title && scene.textures.exists('meta_title_ribbon') ? [
    collectionFrame(scene, 'meta_title_ribbon', 391, EVENT_HEADER.y, 138, 35, 99),
    scene.add.text(391, EVENT_HEADER.y - 1, title.name, { fontFamily: FONT, fontSize: '23px', color: MENU_COLOR.ink })
      .setOrigin(0.5).setDepth(100),
  ] : [];
  const pause = createPauseButton(scene, EVENT_HEADER.y, 100, () => {
    if (!opts.canPause()) return;
    opts.fb.unlock();
    opts.fb.fire('select');
    scene.sound.pauseAll();
    scene.scene.pause();
    scene.scene.launch(PAUSE_OVERLAY_KEY, {
      fb: opts.fb,
      resume: () => {
        scene.scene.stop(PAUSE_OVERLAY_KEY);
        scene.sound.resumeAll();
        scene.scene.resume();
      },
      restart: () => {
        scene.scene.stop(PAUSE_OVERLAY_KEY);
        scene.sound.stopAll();
        scene.scene.resume();
        const ctx = opts.tournament;
        scene.scene.restart({ athleteId: opts.athleteId(), tournament: ctx, seed: ctx ? eventPlaySeed(ctx, ctx.idx) : undefined });
      },
      back: () => {
        scene.scene.stop(PAUSE_OVERLAY_KEY);
        scene.sound.stopAll();
        scene.scene.start('game', { event: opts.event });
      },
    } satisfies PauseOverlayData);
  });
  return [...ribbon, ...badge, ...pause];
}
