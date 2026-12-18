import Phaser from 'phaser';
import menu from '../content/menu.json';
import rawChars from '../content/characters.json';
import { validateCharacters, type Character } from '../engine/characters';
import {
  ATHLETE_TITLES, COSTUMES, athleteLevel, buyAthlete, equipCostume, equippedCostume, equippedTitle,
  equipTitle, getActiveAthlete, getAthleteProgress, getCoins, isAthleteUnlocked, setActiveAthlete,
  shopItem, titleUnlocked, type AthleteProgress,
} from '../meta/economy';
import { FONT, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { bindMenuPress } from './menuPress';
import { MENU_COLOR as C, LATTE_MENU_COLOR as LC } from './palette';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { COLLECTION_ART, displayCostume, loadCollectionArt, loadPortrait, portrait } from './collectionArt';
import { validateLatteContent } from '../engine/latte';
import rawLatte from '../content/latte-art.json';
import { getLatteMenu, latteMenuSummary } from '../meta/latteMenu';
import { shareLatteMenuCard } from './latteMenuCard';

const COPY = menu.collection;
const ROSTER = validateCharacters(rawChars).roster;
const EVENT_NAMES: Record<string, string> = menu.hub;
const MEDALS = ['gold', 'silver', 'bronze'] as const;
const CENTER = 360;
const CONTENT_WIDTH = 640;
const CONTENT_LEFT = CENTER - CONTENT_WIDTH / 2;
const INNER_LEFT = CONTENT_LEFT + 24;
const INNER_RIGHT = CENTER + CONTENT_WIDTH / 2 - 24;
const MIN_TOUCH = 104;
const format = (n: number) => n.toLocaleString('ko-KR');
const levelLabel = (xp: number) => COPY.level.replace('{n}', format(athleteLevel(xp).level));

export type LockerRoute = { target: 'hub' } | { target: 'tournament'; mode: 'free' | 'daily' };
type CollectionData = { route?: LockerRoute; athleteId?: string };

abstract class CollectionMenu extends Phaser.Scene {
  protected route: LockerRoute = { target: 'hub' };
  private modal: Phaser.GameObjects.GameObject[] = [];
  private leaving = false;

  init(data: CollectionData = {}) {
    this.route = data.route ?? { target: 'hub' };
    this.modal = [];
    this.leaving = false;
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    if (!this.textures.exists('icon_back')) this.load.svg('icon_back', TEX.icon_back, { width: 56, height: 56 });
    for (const char of ROSTER) loadPortrait(this, char.id);
    for (const t of MEDALS) {
      if (!this.textures.exists(`medal_${t}`)) this.load.image(`medal_${t}`, TEX[`medal_${t}`]);
    }
    loadCollectionArt(this);
  }

  protected navigate(target: string, data?: object) {
    if (this.leaving) return;
    this.leaving = true;
    this.scene.start(target, data);
  }

  protected leave() {
    this.navigate(this.route.target, this.route.target === 'tournament' ? { mode: this.route.mode } : {});
  }

  protected header(title: string, back: () => void) {
    mountFestivalBackdrop(this, 'bg', true);
    this.frame(CENTER, 98, CONTENT_WIDTH, 96);
    this.add.image(87, 98, 'icon_back').setDisplaySize(34, 34).setDepth(8);
    this.zone(87, 98, MIN_TOUCH, MIN_TOUCH, back);
    this.label(133, 98, title, 42, C.ink, 8, 0);
    const balance = this.label(INNER_RIGHT - 12, 98, format(getCoins()), 28, C.primaryEdge, 9, 1);
    this.fit(balance, 136);
    const width = Math.max(116, balance.displayWidth + 58);
    this.plate(INNER_RIGHT - width / 2, 98, width, 50, 8, C.courtTint, { radius: 25, border: C.courtTint });
    this.add.image(INNER_RIGHT - width + 25, 98, 'icon_coin').setDisplaySize(32, 32).setDepth(9);
  }

  protected label(x: number, y: number, text: string, size: number, color: string = C.ink, depth = 8, origin = 0.5) {
    return this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color, resolution: 2 })
      .setOrigin(origin, 0.5).setDepth(depth);
  }

  protected fit(label: Phaser.GameObjects.Text, width: number) {
    if (label.width > width) label.setScale(width / label.width);
    return label;
  }

  protected frame(x: number, y: number, w: number, h: number, depth = 4, active = false) {
    return this.plate(x, y, w, h, depth, active ? C.white : C.paper,
      { border: active ? C.primary : C.paperEdge, shadow: true });
  }

  protected plate(x: number, y: number, w: number, h: number, depth: number, color: string,
    { radius = 26, border = C.paperEdge, shadow = false }: { radius?: number; border?: string; shadow?: boolean } = {}) {
    const g = this.add.graphics().setDepth(depth);
    const r = Math.min(radius, h / 2);
    const [left, top] = [x - w / 2, y - h / 2];
    if (shadow) g.fillStyle(toInt(C.shadow), 0.26).fillRoundedRect(left, top + 5, w, h, r);
    g.fillStyle(toInt(color)).fillRoundedRect(left, top, w, h, r);
    g.lineStyle(2, toInt(border), 0.74).strokeRoundedRect(left + 1, top + 1, w - 2, h - 2, r - 1);
    return g;
  }

  protected zone(x: number, y: number, w: number, h: number, run: () => void, depth = 12) {
    const zone = this.add.zone(x, y, w, h).setDepth(depth).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, () => {
      if (this.leaving) return;
      burgerFeedback.refreshPreferences();
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      run();
    });
    return zone;
  }

  protected button(x: number, y: number, w: number, h: number, label: string, run: () => void,
    primary = true, depth = 10) {
    return [
      this.plate(x, y, w, h, depth, primary ? C.primary : C.paper,
        { border: primary ? C.primaryEdge : C.paperEdge, shadow: true }),
      this.fit(this.label(x, y, label, h >= 90 ? 36 : 31, primary ? C.white : C.ink, depth + 1), w - 28),
      this.zone(x, y, w, Math.max(h, MIN_TOUCH), run, depth + 2),
    ];
  }

  protected gauge(x: number, y: number, w: number, fraction: number, h = 20) {
    const gauge = this.add.graphics().setDepth(8);
    const left = x - w / 2;
    gauge.fillStyle(toInt(C.courtTint)).fillRoundedRect(left, y - h / 2, w, h, h / 2);
    const fill = Math.max(0, Math.min(1, fraction)) * w;
    if (fill > 0) {
      gauge.fillStyle(toInt(C.primary)).fillRoundedRect(left, y - h / 2, fill, h, Math.min(fill, h) / 2);
    }
  }

  protected badge(x: number, y: number, label: string, active: boolean) {
    const text = this.fit(this.label(x, y, label, 22, active ? C.white : C.ink, 9), 130);
    const color = active ? C.primary : C.brass;
    this.plate(x, y, text.displayWidth + 32, 34, 8, color, { radius: 17, border: color });
  }

  protected purchase(title: string, price: number, icon: string, submit: () => void) {
    if (this.modal.length) return;
    const balance = getCoins();
    const canBuy = balance >= price;
    const close = () => {
      for (const object of this.modal) object.destroy();
      this.modal = [];
    };
    const backdrop = this.add.rectangle(360, 640, 720, 1280, toInt(C.overlay), 0.66).setDepth(30).setInteractive();
    const card = this.frame(360, 625, 586, 466, 31);
    const { framePx: [w, h] } = COLLECTION_ART[icon];
    const scale = 98 / Math.max(w, h);
    this.modal.push(backdrop, card,
      this.fit(this.label(360, 460, title, 40, C.ink, 33), 506),
      this.add.image(360, 571, icon).setDisplaySize(w * scale, h * scale).setDepth(33),
      this.label(360, 672, COPY.wallet.replace('{n}', format(balance)), 32, C.secondary, 33),
      this.label(360, 722, (canBuy ? COPY.buyPrice : COPY.insufficient).replace('{n}', format(canBuy ? price : price - balance)), 29, canBuy ? C.primaryEdge : C.ink, 33));
    if (canBuy) {
      this.modal.push(...this.button(223, 790, 231, 93, COPY.cancel, close, false, 34),
        ...this.button(497, 790, 231, 93, COPY.buy, () => { close(); submit(); }, true, 34));
    } else {
      this.modal.push(...this.button(360, 790, 484, 93, COPY.cancel, close, false, 34));
    }
  }
}

export class CollectionScene extends CollectionMenu {
  constructor() { super('collection'); }

  create() {
    this.header(COPY.title, () => this.leave());
    const unlocked = ROSTER.filter((char) => isAthleteUnlocked(char.id));
    const active = ROSTER.find((char) => char.id === getActiveAthlete()) ?? unlocked[0];
    const completeness = unlocked.length / ROSTER.length;
    this.frame(CENTER, 239, CONTENT_WIDTH, 128);
    this.label(INNER_LEFT, 216, COPY.completion, 32, C.ink, 8, 0);
    const collected = COPY.owned.replace('{have}', String(unlocked.length)).replace('{total}', String(ROSTER.length));
    this.label(INNER_RIGHT, 216, `${collected} · ${Math.round(completeness * 100)}%`, 28, C.primaryEdge, 8, 1);
    this.gauge(CENTER, 267, INNER_RIGHT - INNER_LEFT, completeness, 18);

    this.label(CONTENT_LEFT, 350, COPY.roster, 35, C.white, 8, 0).setShadow(0, 2, C.overlay, 4, false, true);
    const gap = 16;
    const width = (CONTENT_WIDTH - gap * 2) / 3;
    ROSTER.forEach((char, i) => this.rosterCard(char, CONTENT_LEFT + width / 2 + i * (width + gap), width, char.id === active.id));

    const progress = getAthleteProgress(active.id);
    this.frame(CENTER, 880, CONTENT_WIDTH, 286);
    this.add.ellipse(180, 874, 225, 210, toInt(C.courtTint)).setDepth(5);
    this.add.ellipse(180, 965, 160, 22, toInt(C.primary), 0.16).setDepth(5);
    const model = portrait(this, active.id, 180, 968, 185, 6);
    const costume = equippedCostume(active.id, progress);
    if (costume) displayCostume(this, model, costume.id);
    this.label(320, 785, COPY.active, 26, C.primary, 8, 0);
    this.label(320, 828, active.name, 47, C.ink, 8, 0);
    this.fit(this.label(320, 870, `${levelLabel(progress.xp)} · ${COPY.playsValue.replace('{n}', format(progress.plays))}`, 27, C.secondary, 8, 0), 328);
    this.button(488, 953, 336, 82, COPY.detail, () => this.openAthlete(active.id));
    this.button(CENTER, 1135, CONTENT_WIDTH, 94, this.route.target === 'hub' ? COPY.home : menu.hub.tourneyName, () => this.leave(), false);
  }

  private rosterCard(char: Character, x: number, width: number, active: boolean) {
    const owned = isAthleteUnlocked(char.id);
    const progress = getAthleteProgress(char.id);
    this.frame(x, 544, width, 310, 4, active);
    this.add.ellipse(x, 518, 164, 159, toInt(owned ? C.courtTint : C.inactive)).setDepth(5);
    const model = portrait(this, char.id, x, 582, 130, 6, owned ? undefined : C.overlay);
    if (owned) {
      const costume = equippedCostume(char.id, progress);
      const title = equippedTitle(progress);
      if (costume) displayCostume(this, model, costume.id);
      if (active) this.badge(x, 420, COPY.active, true);
      else if (title) this.badge(x, 420, title.name, false);
    } else {
      this.add.image(x, 528, 'icon_lock').setDisplaySize(42, 42).setDepth(7);
    }
    this.label(x, 621, char.name, 34);
    this.label(x, 660, owned ? levelLabel(progress.xp) : COPY.price.replace('{n}', format(shopItem(char.id)?.price ?? 0)), 26, C.primaryEdge);
    this.zone(x, 544, width, 310, () => {
      if (isAthleteUnlocked(char.id)) { this.openAthlete(char.id); return; }
      const item = shopItem(char.id);
      if (item) this.purchase(COPY.confirmRecruit.replace('{name}', char.name), item.price, 'icon_lock', () => {
        if (buyAthlete(char.id).ok || isAthleteUnlocked(char.id)) this.openAthlete(char.id);
      });
    });
  }

  private openAthlete(athleteId: string) {
    this.navigate('athleteDetail', { athleteId, route: this.route });
  }
}

export class AthleteDetailScene extends CollectionMenu {
  private athleteId = '';
  constructor() { super('athleteDetail'); }

  init(data: CollectionData = {}) {
    super.init(data);
    this.athleteId = data.athleteId ?? getActiveAthlete();
  }

  create() {
    const char = ROSTER.find((entry) => entry.id === this.athleteId);
    if (!char || !isAthleteUnlocked(char.id)) {
      this.navigate('collection', { route: this.route });
      return;
    }
    const progress = getAthleteProgress(char.id);
    const active = getActiveAthlete() === char.id;
    this.header(COPY.detail, () => this.navigate('collection', { route: this.route }));
    this.showStage(char, progress, active);
    this.showRecords(progress);
    this.showStyle(char, progress);
    this.button(CENTER, 1186, CONTENT_WIDTH, 96, COPY.use, () => {
      if (setActiveAthlete(char.id)) this.leave();
    });
  }

  private showStage(char: Character, progress: AthleteProgress, active: boolean) {
    const stage = { x: CONTENT_LEFT, y: 168, width: CONTENT_WIDTH, height: 405 };
    const map = COLLECTION_ART.meta_detail_bg;
    const [px, py] = map.podiumAnchorPx!;
    const bg = this.add.image(stage.x, stage.y, 'meta_detail_bg').setOrigin(0).setDisplaySize(stage.width, stage.height).setDepth(4);
    const clip = this.make.graphics({}, false);
    clip.fillStyle(0xffffff).fillRoundedRect(stage.x, stage.y, stage.width, stage.height, 26);
    bg.setMask(clip.createGeometryMask());
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { bg.clearMask(true); clip.destroy(); });
    const edge = this.add.graphics().setDepth(7);
    edge.lineStyle(2, toInt(C.paper)).strokeRoundedRect(stage.x + 1, stage.y + 1, stage.width - 2, stage.height - 2, 25);
    const x = stage.x + stage.width * px / map.framePx[0];
    const y = stage.y + stage.height * py / map.framePx[1];
    this.add.ellipse(x, y + 4, 174, 21, toInt(C.shadow), 0.23).setDepth(5);
    const model = portrait(this, char.id, x, y, 285, 6);
    const costume = equippedCostume(char.id, progress);
    if (costume) displayCostume(this, model, costume.id);
    if (active) this.badge(126, 204, COPY.active, true);
    const title = equippedTitle(progress);
    if (title) this.badge(594, 204, title.name, false);
    this.frame(CENTER, 647, CONTENT_WIDTH, 104);
    this.label(INNER_LEFT, 628, char.name, 42, C.ink, 8, 0);
    this.label(INNER_RIGHT, 628, char.kind, 25, C.secondary, 8, 1);
    this.fit(this.label(INNER_LEFT, 671, char.tagline ?? char.kind, 26, C.primaryEdge, 8, 0), INNER_RIGHT - INNER_LEFT);
  }

  private showRecords(progress: AthleteProgress) {
    this.frame(CENTER, 810, CONTENT_WIDTH, 182);
    this.label(INNER_LEFT, 750, COPY.records, 32, C.ink, 8, 0);
    this.label(INNER_RIGHT, 750, COPY.playsValue.replace('{n}', format(progress.plays)), 27, C.primaryEdge, 8, 1);
    const level = athleteLevel(progress.xp);
    this.add.image(95, 808, 'meta_level_ring').setDisplaySize(59, 59).setDepth(8);
    this.fit(this.label(95, 807, format(level.level), 29, C.white, 9), 35);
    this.label(136, 796, `XP ${level.xp} / ${level.goal}`, 24, C.secondary, 8, 0);
    this.gauge(222, 824, 172, level.xp / level.goal, 14);
    MEDALS.forEach((tier, i) => {
      const x = 351 + i * 104;
      this.add.image(x, 808, `medal_${tier}`).setDisplaySize(40, 40).setDepth(8);
      this.fit(this.label(x + 29, 808, format(progress.medals[tier]), 26, C.ink, 8, 0), 58);
    });
    const best = Object.entries(progress.best).sort((a, b) => b[1] - a[1])[0];
    const record = best ? COPY.bestValue.replace('{score}', format(best[1]))
      .replace('{event}', EVENT_NAMES[`${best[0]}Name`] ?? COPY.best) : COPY.unplayed;
    const date = progress.acquiredAt ?? progress.firstPlayedAt;
    const recordLabel = this.label(INNER_LEFT, 869, record, 25, C.primaryEdge, 8, 0);
    if (date && Number.isFinite(Date.parse(date))) {
      const dateLabel = this.label(INNER_RIGHT, 869, (progress.acquiredAt ? COPY.acquired : COPY.since)
        .replace('{date}', new Date(date).toLocaleDateString('ko-KR')), 21, C.secondary, 8, 1);
      this.fit(recordLabel, INNER_RIGHT - INNER_LEFT - dateLabel.width - 18);
    }
  }

  private showStyle(char: Character, progress: AthleteProgress) {
    this.frame(CENTER, 1018, CONTENT_WIDTH, 190);
    this.label(INNER_LEFT, 953, COPY.style, 32, C.ink, 8, 0);
    const gap = 14;
    const width = (INNER_RIGHT - INNER_LEFT - 2 * gap) / 3;
    const costume = COSTUMES.find((item) => item.athleteId === char.id);
    const selected = equippedCostume(char.id, progress)?.id;
    if (costume) {
      const key = `costume_${costume.id}`;
      const owned = progress.ownedCostumes.includes(costume.id);
      const caption = owned ? (selected === costume.id ? COPY.unequip : COPY.equip) : COPY.price.replace('{n}', format(costume.price));
      this.styleSlot(INNER_LEFT + width / 2, width, costume.name, caption, selected === costume.id, () => {
        const select = () => {
          if (equipCostume(char.id, costume.id).ok) this.refresh();
        };
        if (owned) select();
        else this.purchase(COPY.confirmCostume.replace('{name}', costume.name), costume.price, key, select);
      }, key);
    }
    ATHLETE_TITLES.forEach((title, index) => {
      const owned = titleUnlocked(title, progress);
      const selected = equippedTitle(progress)?.id === title.id;
      this.styleSlot(CENTER + index * (width + gap), width, title.name,
        owned ? (selected ? COPY.unequip : COPY.equip) : title.requirement,
        selected, owned ? () => { if (equipTitle(char.id, title.id)) this.refresh(); } : undefined,
        owned ? 'meta_title_ribbon' : 'icon_lock');
    });
  }

  private styleSlot(x: number, width: number, label: string, caption: string, selected: boolean, action: (() => void) | undefined, icon: string) {
    const fill = action ? C.courtTint : C.white;
    this.plate(x, 1041, width, 106, 6, fill, { radius: 17, border: selected ? C.primary : C.paperEdge });
    const { framePx: [w, h] } = COLLECTION_ART[icon];
    const scale = Math.min(61 / w, 31 / h);
    this.add.image(x, 1011, icon).setDisplaySize(w * scale, h * scale).setDepth(8);
    this.fit(this.label(x, 1044, label, 25), width - 20);
    this.fit(this.label(x, 1072, caption, 22, C.secondary), width - 20);
    if (action) this.zone(x, 1041, width, 106, action);
  }

  private refresh() {
    this.scene.restart({ athleteId: this.athleteId, route: this.route });
  }
}

// 라테 메뉴판 — 6디자인 수집 갤러리(D-035 Q2). 디자인별 최고 등급을 컵으로 진열 + 공유 카드.
const LATTE_COPY = menu.latteMenu;
const LATTE_GRADES = ['gold', 'silver', 'bronze'] as const;

export class LatteGalleryScene extends CollectionMenu {
  constructor() { super('latteMenu'); }

  create() {
    const content = validateLatteContent(rawLatte);
    const save = getLatteMenu();
    const summary = latteMenuSummary(content.designs.length, save);

    this.header(LATTE_COPY.title, () => this.leave());

    // 진행 요약
    this.label(CENTER, 176, LATTE_COPY.progress
      .replace('{collected}', String(summary.collected)).replace('{total}', String(summary.total)),
      34, C.ink, 8);
    this.label(CENTER, 220, LATTE_COPY.goldLine
      .replace('{gold}', String(summary.gold)).replace('{total}', String(summary.total)),
      28, C.secondary, 8);
    if (summary.collected === 0) this.label(CENTER, 262, LATTE_COPY.empty, 24, C.secondary, 8);
    else if (summary.gold === summary.total) this.label(CENTER, 262, LATTE_COPY.complete, 26, C.primaryEdge, 8);

    // 6컵 그리드(3열 × 2행)
    const cols = 3;
    const marginX = 70;
    const cellW = (720 - marginX * 2) / cols;
    const rowY = [452, 724];
    const cupR = 80;
    content.designs.forEach((design, i) => {
      const mx = marginX + cellW * ((i % cols) + 0.5);
      const my = rowY[Math.floor(i / cols)] ?? rowY[0];
      this.cup(mx, my, cupR, design.strokes, save[String(i)]);
      const grade = save[String(i)];
      this.fit(this.label(mx, my + cupR + 34, grade ? design.name : LATTE_COPY.locked, 26,
        grade ? C.ink : C.secondary, 8), cellW - 12);
    });

    // 공유 카드
    this.button(CENTER, 1058, 520, 104, LATTE_COPY.share, () => this.share(content, save), true, 10);
  }

  /** 컵 1개(절차 렌더): 커피 원 + 크레마 테두리 + 디자인 폼 스트로크 + 등급 메달 배지. */
  private cup(mx: number, my: number, r: number, strokes: number[][][], grade?: string) {
    const g = this.add.graphics().setDepth(6);
    g.fillStyle(toInt(grade ? LC.coffee : LC.locked)).fillCircle(mx, my, r);
    g.lineStyle(6, toInt(grade ? LC.crema : LC.cupEdge)).strokeCircle(mx, my, r);
    const box = r * 1.34;
    g.lineStyle(7, toInt(grade ? LC.foam : LC.foamShade), grade ? 1 : 0.5);
    for (const stroke of strokes) {
      g.beginPath();
      stroke.forEach((p, k) => {
        const px = mx + (p[0] - 0.5) * box;
        const py = my + (p[1] - 0.5) * box;
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      });
      g.strokePath();
    }
    if (grade && LATTE_GRADES.includes(grade as typeof LATTE_GRADES[number]) && this.textures.exists(`medal_${grade}`)) {
      this.add.image(mx + r * 0.72, my - r * 0.72, `medal_${grade}`).setDisplaySize(54, 54).setDepth(8);
    }
  }

  private async share(content: ReturnType<typeof validateLatteContent>, save: ReturnType<typeof getLatteMenu>) {
    const result = await shareLatteMenuCard(content, save, {
      cardTitle: LATTE_COPY.cardTitle, cardFooter: LATTE_COPY.cardFooter,
      progress: LATTE_COPY.progress, goldLine: LATTE_COPY.goldLine, locked: LATTE_COPY.locked,
    });
    const msg = result === 'shared' ? LATTE_COPY.shared
      : result === 'downloaded' ? LATTE_COPY.saved : LATTE_COPY.shareFail;
    this.toast(msg);
  }

  private toast(msg: string) {
    const label = this.label(CENTER, 1180, msg, 28, C.white, 41);
    const plate = this.plate(CENTER, 1180, label.width + 56, 60, 40, C.overlay, { radius: 30, border: C.overlay });
    label.setDepth(41);
    this.time.delayedCall(1900, () => { label.destroy(); plate.destroy(); });
  }
}
