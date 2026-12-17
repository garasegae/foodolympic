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
import { MENU_COLOR as C } from './palette';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { COLLECTION_ART, collectionFrame, displayCostume, loadCollectionArt, loadPortrait, portrait } from './collectionArt';

const COPY = menu.collection;
const ROSTER = validateCharacters(rawChars).roster;
const EVENT_NAMES: Record<string, string> = menu.hub;
const MEDALS = ['gold', 'silver', 'bronze'] as const;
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
    this.add.rectangle(360, 640, 720, 1280, toInt(C.overlay), 0.24).setDepth(1);
    this.frame(360, 101, 656, 110);
    this.add.image(87, 101, 'icon_back').setDisplaySize(37, 37).setDepth(8);
    this.zone(86, 101, 104, 104, back);
    this.label(139, 101, title, 49, C.ink, 8, 0);
    const balance = this.label(646, 102, format(getCoins()), 30, C.ink, 9, 1);
    const width = Math.max(152, balance.width + 60);
    this.plate(659 - width / 2, 102, width, 56, 8, C.courtTint);
    this.add.image(659 - width + 25, 102, 'icon_coin').setDisplaySize(38, 38).setDepth(9);
  }

  protected label(x: number, y: number, text: string, size: number, color: string = C.ink, depth = 8, origin = 0.5) {
    return this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color }).setOrigin(origin, 0.5).setDepth(depth);
  }

  protected frame(x: number, y: number, w: number, h: number, depth = 4) {
    return collectionFrame(this, 'meta_card_frame', x, y, w, h, depth);
  }

  protected plate(x: number, y: number, w: number, h: number, depth: number, color: string) {
    const g = this.add.graphics().setDepth(depth);
    const r = Math.min(27, h / 2);
    const [left, top] = [x - w / 2, y - h / 2];
    g.fillStyle(toInt(color)).fillRoundedRect(left, top, w, h, r);
    g.lineStyle(2, toInt(color === C.primary ? C.primaryEdge : C.paperEdge), 0.75).strokeRoundedRect(left, top, w, h, r);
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
      this.plate(x, y, w, h, depth, primary ? C.primary : C.paper),
      this.label(x, y, label, h >= 84 ? 37 : 30, primary ? C.white : C.ink, depth + 1),
      this.zone(x, y, w, h, run, depth + 2),
    ];
  }

  protected gauge(x: number, y: number, w: number, fraction: number, h = 20) {
    collectionFrame(this, 'meta_progress_track', x, y, w, h, 8);
    const fill = Math.max(0, Math.min(1, fraction)) * w;
    if (fill > 0) this.add.image(x - w / 2, y, 'meta_progress_fill').setOrigin(0, 0.5).setDisplaySize(fill, h).setDepth(9);
  }

  protected ribbon(x: number, y: number, label: string, width = 168) {
    collectionFrame(this, 'meta_title_ribbon', x, y, width, 38, 8);
    this.label(x, y - 2, label, 22, C.ink, 9);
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
    card.setInteractive();
    this.modal.push(backdrop, card,
      this.label(360, 460, title, 44, C.ink, 33),
      this.add.image(360, 571, icon).setDisplaySize(104, 104).setDepth(33),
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
    this.frame(360, 244, 656, 138);
    this.label(61, 216, COPY.completion, 34, C.ink, 8, 0);
    this.label(654, 216, `${COPY.owned.replace('{have}', String(unlocked.length)).replace('{total}', String(ROSTER.length))}  ·  ${Math.round(completeness * 100)}%`, 29, C.primaryEdge, 8, 1);
    this.gauge(360, 272, 594, completeness, 23);

    this.label(40, 363, COPY.roster, 38, C.white, 8, 0).setShadow(0, 2, C.overlay, 4);
    ROSTER.forEach((char, i) => this.rosterCard(char, 138 + i * 222, 553, char.id === active.id));

    const progress = getAthleteProgress(active.id);
    this.frame(360, 907, 656, 306);
    this.add.ellipse(172, 899, 224, 215, toInt(C.courtTint)).setDepth(5);
    this.add.ellipse(172, 994, 171, 27, toInt(C.primary), 0.18).setDepth(5);
    const model = portrait(this, active.id, 172, 1002, 185, 6);
    const costume = equippedCostume(active.id, progress);
    if (costume) displayCostume(this, model, costume.id);
    this.label(309, 821, COPY.active, 28, C.primaryEdge, 8, 0);
    this.label(309, 874, active.name, 52, C.ink, 8, 0);
    this.label(309, 924, `${levelLabel(progress.xp)}  ·  ${COPY.playsValue.replace('{n}', format(progress.plays))}`, 30, C.secondary, 8, 0);
    this.button(477, 994, 330, 90, COPY.detail, () => this.openAthlete(active.id));
    this.button(360, 1185, 656, 102, this.route.target === 'hub' ? COPY.home : menu.hub.tourneyName, () => this.leave(), false);
  }

  private rosterCard(char: Character, x: number, y: number, active: boolean) {
    const owned = isAthleteUnlocked(char.id);
    const progress = getAthleteProgress(char.id);
    this.frame(x, y, 208, 324);
    this.add.ellipse(x, y - 28, 172, 161, toInt(owned ? C.courtTint : C.inactive)).setDepth(5);
    const model = portrait(this, char.id, x, y + 35, 132, 6, owned ? undefined : C.overlay);
    if (owned) {
      const costume = equippedCostume(char.id, progress);
      const title = equippedTitle(progress);
      if (costume) displayCostume(this, model, costume.id);
      if (active) this.ribbon(x, y - 130, COPY.active, 162);
      else if (title) this.ribbon(x, y - 130, title.name, 162);
    } else {
      this.add.image(x, y - 18, 'icon_lock').setDisplaySize(48, 48).setDepth(7);
    }
    this.label(x, y + 76, char.name, 36);
    this.label(x, y + 124, owned ? levelLabel(progress.xp) : COPY.price.replace('{n}', format(shopItem(char.id)?.price ?? 0)), 27, C.primaryEdge);
    this.zone(x, y, 208, 324, () => {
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
    this.button(360, 1195, 656, 105, COPY.use, () => {
      if (setActiveAthlete(char.id)) this.leave();
    });
  }

  private showStage(char: Character, progress: AthleteProgress, active: boolean) {
    const stage = { x: 36, y: 163, width: 648, height: 410 };
    const map = COLLECTION_ART.meta_detail_bg;
    const [px, py] = map.podiumAnchorPx!;
    const bg = this.add.image(stage.x, stage.y, 'meta_detail_bg').setOrigin(0).setDisplaySize(stage.width, stage.height).setDepth(4);
    const clip = this.make.graphics({}, false);
    clip.fillStyle(0xffffff).fillRoundedRect(stage.x, stage.y, stage.width, stage.height, 30);
    bg.setMask(clip.createGeometryMask());
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { bg.clearMask(true); clip.destroy(); });
    const edge = this.add.graphics().setDepth(7);
    edge.lineStyle(4, toInt(C.paper)).strokeRoundedRect(stage.x, stage.y, stage.width, stage.height, 30);
    const x = stage.x + stage.width * px / map.framePx[0];
    const y = stage.y + stage.height * py / map.framePx[1];
    this.add.ellipse(x, y + 4, 174, 21, toInt(C.shadow), 0.23).setDepth(5);
    const model = portrait(this, char.id, x, y, 285, 6);
    const costume = equippedCostume(char.id, progress);
    if (costume) displayCostume(this, model, costume.id);
    if (active) this.ribbon(134, 197, COPY.active, 164);
    const title = equippedTitle(progress);
    if (title) this.ribbon(586, 197, title.name, 166);
    this.frame(360, 643, 656, 120);
    this.label(57, 618, char.name, 48, C.ink, 8, 0);
    this.label(657, 618, char.kind, 26, C.secondary, 8, 1);
    this.label(57, 672, char.tagline ?? char.kind, 30, C.primaryEdge, 8, 0);
  }

  private showRecords(progress: AthleteProgress) {
    this.frame(360, 811, 656, 190);
    this.label(56, 746, COPY.records, 33, C.ink, 8, 0);
    this.label(660, 746, COPY.playsValue.replace('{n}', format(progress.plays)), 27, C.primaryEdge, 8, 1);
    const level = athleteLevel(progress.xp);
    this.add.image(89, 806, 'meta_level_ring').setDisplaySize(67, 67).setDepth(8);
    this.label(89, 805, format(level.level), 31, C.white, 9);
    this.label(135, 790, `XP ${level.xp} / ${level.goal}`, 26, C.secondary, 8, 0);
    this.gauge(231, 820, 190, level.xp / level.goal, 16);
    MEDALS.forEach((tier, i) => {
      const x = 364 + i * 103;
      this.add.image(x, 804, `medal_${tier}`).setDisplaySize(45, 45).setDepth(8);
      this.label(x + 48, 805, format(progress.medals[tier]), 28);
    });
    const best = Object.entries(progress.best).sort((a, b) => b[1] - a[1])[0];
    const record = best ? COPY.bestValue.replace('{score}', format(best[1]))
      .replace('{event}', EVENT_NAMES[`${best[0]}Name`] ?? COPY.best) : COPY.unplayed;
    this.label(57, 869, record, 27, C.primaryEdge, 8, 0);
    const date = progress.acquiredAt ?? progress.firstPlayedAt;
    if (date && Number.isFinite(Date.parse(date))) {
      this.label(660, 869, (progress.acquiredAt ? COPY.acquired : COPY.since).replace('{date}', new Date(date).toLocaleDateString('ko-KR')), 23, C.secondary, 8, 1);
    }
  }

  private showStyle(char: Character, progress: AthleteProgress) {
    this.frame(360, 1027, 656, 211);
    this.label(56, 949, COPY.style, 33, C.ink, 8, 0);
    const costume = COSTUMES.find((item) => item.athleteId === char.id);
    const selected = equippedCostume(char.id, progress)?.id;
    if (costume) {
      const key = `costume_${costume.id}`;
      const owned = progress.ownedCostumes.includes(costume.id);
      const caption = owned ? (selected === costume.id ? COPY.unequip : COPY.equip) : COPY.price.replace('{n}', format(costume.price));
      this.styleSlot(145, costume.name, caption, selected === costume.id, () => {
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
      this.styleSlot(360 + index * 215, title.name, owned ? (selected ? COPY.unequip : COPY.equip) : title.requirement,
        selected, owned ? () => { if (equipTitle(char.id, title.id)) this.refresh(); } : undefined,
        owned ? 'meta_title_ribbon' : 'icon_lock');
    });
  }

  private styleSlot(x: number, label: string, caption: string, selected: boolean, action: (() => void) | undefined, icon: string) {
    collectionFrame(this, 'meta_slot', x, 1037, 196, 119, 6);
    if (selected) {
      const g = this.add.graphics().setDepth(7);
      g.lineStyle(4, toInt(C.primary)).strokeRoundedRect(x - 96, 979, 192, 115, 21);
    }
    const { framePx: [w, h] } = COLLECTION_ART[icon];
    const scale = Math.min(62 / w, 33 / h);
    this.add.image(x, 1005, icon).setDisplaySize(w * scale, h * scale).setDepth(8);
    this.label(x, 1041, label, 26);
    this.label(x, 1073, caption, 22, C.secondary);
    if (action) this.zone(x, 1037, 196, 119, action);
  }

  private refresh() {
    this.scene.restart({ athleteId: this.athleteId, route: this.route });
  }
}
