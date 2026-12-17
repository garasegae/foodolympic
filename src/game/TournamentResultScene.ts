import Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import { validateCharacters } from '../engine/characters';
import rawChars from '../content/characters.json';
import rawTournament from '../content/tournament.json';
import rawRivals from '../content/rivals.json';
import menu from '../content/menu.json';
import {
  validateTournament, validateRivals, medalPoints, buildStandings, type Standing,
} from '../engine/tournament';
import type { MedalTier } from '../engine/medal';
import type { TournamentCtx } from './tournamentFlow';
import { recordDailyCompletion, todayKey, prettyDay } from './daily';
import { renderScorecard, saveScorecard } from './scorecard';
import { equippedTitle, getAthleteProgress, recordAthleteResults } from '../meta/economy';

const T = menu.tournament;
const BEST_KEY = 'foodolympic.tourney.best.v1';

interface TourneyBest { points: number; rank: number }

// 대회 결과: 메달 집계 + 라이벌과 종합 순위.
export class TournamentResultScene extends Phaser.Scene {
  private ctx!: TournamentCtx;
  private cx = 360;
  private card?: {
    athleteName: string; rank: number; tally: Record<MedalTier, number>;
    points: number; date: string; streak?: number;
  };
  private saving = false;

  constructor() { super('tourneyResult'); }

  init(data: { ctx: TournamentCtx }) {
    this.ctx = data.ctx;
  }

  preload() {
    if (!this.textures.exists('bg')) this.load.image('bg', TEX.bg);
    for (const t of ['gold', 'silver', 'bronze']) {
      if (!this.textures.exists(`medal_${t}`)) this.load.image(`medal_${t}`, TEX[`medal_${t}`]);
    }
  }

  create() {
    mountFestivalBackdrop(this, 'bg', true);
    const x = this.cx;
    const cfg = validateTournament(rawTournament);
    const rivals = validateRivals(rawRivals);
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.ctx.athleteId);
    const athleteName = athlete?.name ?? T.you;

    const points = this.ctx.results.reduce((a, r) => a + medalPoints(cfg, r.medal), 0);
    const standings = buildStandings(cfg, rivals, this.ctx.seed, { id: 'me', name: athleteName, points });
    const myRank = standings.find((e) => e.isPlayer)!.rank;
    const best = this.saveBest({ points, rank: myRank });

    // 메달 집계
    const tally: Record<MedalTier, number> = { gold: 0, silver: 0, bronze: 0, none: 0 };
    for (const r of this.ctx.results) tally[r.medal] += 1;

    // 대회 완주 보상: 6종목 메달 합산 코인(단일 게임은 tournament면 early-return이라 여기서만 지급).
    recordAthleteResults(this.ctx.athleteId, this.ctx.results);

    // 오늘의 대회: 스트릭 1회 반영(같은 날 재완료는 불변).
    const date = prettyDay(todayKey());
    const streak = this.ctx.mode === 'daily' ? recordDailyCompletion().count : undefined;
    const title = equippedTitle(getAthleteProgress(this.ctx.athleteId));
    const athleteLabel = title ? `${athleteName} · ${title.name}` : athleteName;
    this.card = { athleteName: athleteLabel, rank: myRank, tally, points, date, streak };

    // 어둠 + 패널
    const dim = this.add.graphics().setDepth(1);
    dim.fillStyle(toInt(MENU_COLOR.overlay), 0.62).fillRect(0, 0, 720, 1280);
    this.panel(x, 640, 660, 1120, 2);

    this.text(x, 150, T.resultTitle, 54, MENU_COLOR.ink, 3);
    this.text(x, 206, `${athleteLabel}  ·  ${menu.hub.tourneyName}`, 28, MENU_COLOR.secondary, 3);

    // 큰 순위
    this.text(x, 294, `${myRank}${T.rankUnit}`, 90, MENU_COLOR.primaryEdge, 3);

    // 스트릭 알약(오늘의 대회에서만)
    if (streak !== undefined) {
      const g = this.add.graphics().setDepth(3);
      g.fillStyle(toInt(MENU_COLOR.brass)).fillRoundedRect(x - 132, 344, 264, 48, 24);
      this.text(x, 368, `${T.streak} ${streak}${T.streakUnit}`, 28, MENU_COLOR.ink, 4);
    }

    // 메달 집계
    this.text(x, 428, T.tally, 27, MENU_COLOR.secondary, 3);
    const tiers: MedalTier[] = ['gold', 'silver', 'bronze'];
    tiers.forEach((t, i) => {
      const tx = x + (i - 1) * 150;
      this.add.image(tx, 468, `medal_${t}`).setDisplaySize(72, 72).setDepth(3);
      this.text(tx + 40, 486, `×${tally[t]}`, 34, MENU_COLOR.ink, 4);
    });

    // 종합 순위 리스트
    this.text(x, 576, T.standings, 28, MENU_COLOR.secondary, 3);
    const rowH = 74;
    const top = 616;
    standings.forEach((s, i) => this.standingRow(x, top + i * rowH, rowH - 10, s));

    // 포인트 요약(최고 기록 비교)
    const summaryY = top + standings.length * rowH + 16;
    this.text(x, summaryY, `${points}${T.points}  ·  ${menu.result.best} ${best.points}${T.points}`, 28, MENU_COLOR.secondary, 3);

    // 성적표 저장(공유)
    this.action(x, 1066, 592, 84, T.saveCard, false, () => void this.saveCard());

    // 버튼
    this.action(x - 150, 1172, 288, 96, T.retry, true, () => this.scene.start('tournament', { mode: this.ctx.mode }));
    this.action(x + 150, 1172, 288, 96, T.hub, false, () => this.scene.start('hub'));
  }

  // 성적표 PNG 생성 → 공유/다운로드(서버 0).
  private async saveCard() {
    if (this.saving || !this.card) return;
    this.saving = true;
    try {
      const canvas = await renderScorecard({
        title: T.cardTitle,
        modeLabel: T.cardMode[this.ctx.mode],
        athleteName: this.card.athleteName,
        rank: this.card.rank,
        rankUnit: T.rankUnit,
        tally: this.card.tally,
        points: this.card.points,
        pointsUnit: T.points,
        date: this.card.date,
        streak: this.card.streak,
        streakLabel: T.streak,
        streakUnit: T.streakUnit,
        wordmark: T.title,
      });
      const result = await saveScorecard(canvas, `foodolympic-${todayKey()}.png`);
      if (result !== 'failed') this.toast(T.cardSaved);
    } finally {
      this.saving = false;
    }
  }

  private toast(message: string) {
    const t = this.text(this.cx, 1000, message, 28, MENU_COLOR.white, 10);
    const bg = this.add.graphics().setDepth(9);
    const w = t.width + 64;
    bg.fillStyle(toInt(MENU_COLOR.overlay), 0.92).fillRoundedRect(this.cx - w / 2, 978, w, 48, 24);
    this.tweens.add({ targets: [t, bg], alpha: 0, delay: 1400, duration: 400,
      onComplete: () => { t.destroy(); bg.destroy(); } });
  }

  private standingRow(cx: number, y: number, h: number, s: Standing) {
    const w = 600;
    const g = this.add.graphics().setDepth(3);
    const fill = s.isPlayer ? MENU_COLOR.primary : MENU_COLOR.paper;
    g.fillStyle(toInt(fill), s.isPlayer ? 1 : 0.9).fillRoundedRect(cx - w / 2, y - h / 2, w, h, 18);
    if (!s.isPlayer) g.lineStyle(2, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(cx - w / 2, y - h / 2, w, h, 18);
    const ink = s.isPlayer ? MENU_COLOR.white : MENU_COLOR.ink;
    const sub = s.isPlayer ? MENU_COLOR.white : MENU_COLOR.secondary;
    this.add.text(cx - w / 2 + 34, y, `${s.rank}`, { fontFamily: FONT, fontSize: '36px', color: ink }).setOrigin(0.5).setDepth(4);
    this.add.text(cx - w / 2 + 92, y, s.name, { fontFamily: FONT, fontSize: '32px', color: ink }).setOrigin(0, 0.5).setDepth(4);
    this.add.text(cx + w / 2 - 34, y, `${s.points}${T.points}`, { fontFamily: FONT, fontSize: '32px', color: sub }).setOrigin(1, 0.5).setDepth(4);
  }

  private saveBest(cur: TourneyBest): TourneyBest {
    let best: TourneyBest = { points: 0, rank: 999 };
    try {
      const raw = localStorage.getItem(BEST_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Partial<TourneyBest>;
        if (typeof p.points === 'number') best.points = p.points;
        if (typeof p.rank === 'number') best.rank = p.rank;
      }
    } catch { /* 손상 시 기본값 */ }
    const next: TourneyBest = {
      points: Math.max(best.points, cur.points),
      rank: Math.min(best.rank, cur.rank),
    };
    try { localStorage.setItem(BEST_KEY, JSON.stringify(next)); } catch { /* 세션 유지 */ }
    return next;
  }

  // --- 헬퍼 ---
  private text(x: number, y: number, s: string, size: number, color: string, depth = 3) {
    return this.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color })
      .setOrigin(0.5).setDepth(depth);
  }

  private panel(x: number, y: number, w: number, h: number, depth: number) {
    const g = this.add.graphics().setDepth(depth);
    const radius = 40;
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.3).fillRoundedRect(x - w / 2, y - h / 2 + 10, w, h, radius);
    g.fillStyle(toInt(MENU_COLOR.paper)).fillRoundedRect(x - w / 2, y - h / 2, w, h, radius);
    g.lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(x - w / 2, y - h / 2, w, h, radius);
  }

  private action(x: number, y: number, w: number, h: number, label: string, primary: boolean, run: () => void) {
    const g = this.add.graphics().setDepth(4);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.3).fillRoundedRect(x - w / 2, y - h / 2 + 6, w, h, 26);
    g.fillStyle(toInt(primary ? MENU_COLOR.primary : MENU_COLOR.paper)).fillRoundedRect(x - w / 2, y - h / 2, w, h, 26);
    if (!primary) g.lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(x - w / 2, y - h / 2, w, h, 26);
    this.add.text(x, y, label, { fontFamily: FONT, fontSize: '36px', color: primary ? MENU_COLOR.white : MENU_COLOR.ink })
      .setOrigin(0.5).setDepth(5);
    const zone = this.add.zone(x, y, w, h).setDepth(6).setInteractive({ useHandCursor: true });
    bindMenuPress(zone, run);
  }
}
