import type Phaser from 'phaser';
import { validateTournament, eventSeed, selectEventOrder } from '../engine/tournament';
import rawTournament from '../content/tournament.json';
import type { MedalTier } from '../engine/medal';

// 대회 연쇄 흐름(렌더/씬 레이어). 엔진은 순수 — 여기선 씬 전환만 한다.
export const TOURNEY = validateTournament(rawTournament);

// 대회 시드 → 치를 종목 순서(풀 10종에서 count개 결정론 발췌). 미리보기·진행이 같은 시드로 동일 세트.
export function tournamentEvents(seed: number): string[] {
  return selectEventOrder(TOURNEY, seed);
}

export interface TournamentResultEntry {
  event: string;
  score: number;
  medal: MedalTier;
}

export interface TournamentCtx {
  seed: number;             // 대회 시드(라이벌·순위·종목 시드·종목 발췌의 뿌리)
  athleteId: string;
  mode: 'free' | 'daily';
  idx: number;              // 현재 종목 인덱스(0-based)
  events: string[];         // 이 대회가 치르는 종목 순서(시드 발췌, 고정)
  results: TournamentResultEntry[];
}

// 종목 키 → 씬 키. sushi는 GameScene('game'), 나머지는 전용 씬.
const EVENT_SCENE: Record<string, string> = {
  sushi: 'game', burger: 'burger', pour: 'pour', rhythm: 'rhythm', slice: 'slice',
  catch: 'catch', serve: 'serve', latte: 'latte', roll: 'roll', grill: 'grill', noodle: 'noodle', popcorn: 'popcorn', sort: 'sort',
};

// 종목별 고정 시드(대회 시드에서 유도) — 모두 같은 과제가 되게.
export function eventPlaySeed(ctx: TournamentCtx, idx: number): number {
  return eventSeed(ctx.seed, idx);
}

export function tournamentEventKey(ctx: TournamentCtx): string {
  return ctx.events[ctx.idx];
}

// 현재 ctx의 종목 씬을 시작. 선수·시드·ctx를 함께 넘긴다.
export function startTournamentEvent(scene: Phaser.Scene, ctx: TournamentCtx): void {
  const event = ctx.events[ctx.idx];
  const sceneKey = EVENT_SCENE[event] ?? 'game';
  scene.scene.start(sceneKey, {
    athleteId: ctx.athleteId,
    seed: eventPlaySeed(ctx, ctx.idx),
    tournament: ctx,
    event,
  });
}

// 한 종목이 끝났을 때 호출 — 결과를 쌓고 다음 종목 또는 결과 씬으로.
export function reportTournamentResult(
  scene: Phaser.Scene,
  ctx: TournamentCtx,
  score: number,
  medal: MedalTier,
): void {
  const results = [...ctx.results, { event: ctx.events[ctx.idx], score, medal }];
  const nextIdx = ctx.idx + 1;
  if (nextIdx >= ctx.events.length) {
    scene.scene.start('tourneyResult', { ctx: { ...ctx, results } });
  } else {
    startTournamentEvent(scene, { ...ctx, idx: nextIdx, results });
  }
}
