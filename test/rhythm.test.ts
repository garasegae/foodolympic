import { describe, it, expect } from 'vitest';
import rawContent from '../src/content/rhythm-pound.json';
import feedback from '../src/content/festival-event-audio.json';
import menu from '../src/content/menu.json';
import {
  validateRhythmContent, makeRhythmRound, startRhythmRun, tapRhythm, sweepRhythm, simulateRound, rhythmMedal, rhythmPointsToNext, hashRhythm,
  BEAT_LANES, type RhythmRound, type RhythmTap,
} from '../src/engine/rhythm';
import { RHYTHM_MUSIC, RhythmPlayer, scoreRound, type MusicOutput } from '../src/game/rhythmMusic';

const content = validateRhythmContent(rawContent);
const { perfect: P, good: G } = content.windows;
const S = content.scoring;
const rounds = (seed: number) => Array.from({ length: content.rounds.count }, (_, r) => makeRhythmRound(content, seed, r));
const exact = (round: RhythmRound): RhythmTap[] => round.hits.map(({ t, lane }) => ({ t, lane }));
function playAll(seed: number, taps: (round: RhythmRound) => RhythmTap[]) {
  let from = { score: 0, combo: 0 };
  for (const round of rounds(seed)) from = simulateRound(content, seed, round.index, taps(round), from);
  return from.score;
}

describe('장단 만들기', () => {
  it('동일 시드 → 동일 해시·점수(run1==run2), 다른 시드 → 다른 장단', () => {
    expect(rounds(4).map(hashRhythm)).toEqual(rounds(4).map(hashRhythm));
    expect(rounds(4).map(hashRhythm)).not.toEqual(rounds(5).map(hashRhythm));
    expect(playAll(4, exact)).toBe(playAll(4, exact));
  });

  it('예비 박 뒤에 시작하고, 맺는 마디로 끝나며, 같은 무늬가 잇달아 나오지 않는다', () => {
    for (let seed = 1; seed <= 40; seed++) for (const round of rounds(seed)) {
      const tier = content.rounds.tiers[round.index];
      expect(round.leadIn).toBeCloseTo(content.rounds.countInBeats * 60 / tier.bpm);
      expect(round.bars).toHaveLength(tier.bars);
      expect(round.bars.at(-1)).toBe(tier.finish);
      round.bars.slice(1, -1).forEach((bar, i) => expect(bar).not.toBe(round.bars[i]));
      expect(round.hits[0].t).toBeGreaterThanOrEqual(round.leadIn);
      expect(round.hits.at(-1)!.t).toBeLessThan(round.length);
      for (let i = 1; i < round.hits.length; i++) expect(round.hits[i].t).toBeGreaterThanOrEqual(round.hits[i - 1].t);
    }
  });

  it('빠르고 느린 간격이 섞이고, 뒤 라운드일수록 촘촘하다', () => {
    const density = rounds(7).map((r) => r.hits.length / (r.length - r.leadIn));
    expect(density[4]).toBeGreaterThan(density[0] * 1.8);
    for (const round of rounds(7)) {
      const times = [...new Set(round.hits.map((h) => h.t))];
      expect(new Set(times.slice(1).map((t, i) => (t - times[i]).toFixed(3))).size).toBeGreaterThan(1);
    }
  });

  it('두 손이 고루 바쁘고, 한 손은 사람이 칠 수 있는 간격을 지킨다', () => {
    for (let seed = 1; seed <= 40; seed++) for (const round of rounds(seed)) for (const lane of BEAT_LANES) {
      const mine = round.hits.filter((h) => h.lane === lane);
      expect(mine.length / round.hits.length).toBeGreaterThan(0.3);
      mine.slice(1).forEach((h, i) => expect(h.t - mine[i].t).toBeGreaterThan(0.2));
    }
  });
});

describe('판정', () => {
  const round = makeRhythmRound(content, 1, 0);
  const first = round.hits[0];
  const other = first.lane === 'kung' ? 'deok' : 'kung';
  const tap = (dt: number, lane = first.lane) => tapRhythm(content, round, startRhythmRun(round, 500, 3), lane, first.t + dt);

  it('박자에 가까울수록 높은 점수를 받고, 굿도 콤보를 잇는다', () => {
    for (const sign of [-1, 1]) {
      expect(tap(sign * (P - 0.005))).toMatchObject({ grade: 'perfect', hit: 0, gained: S.perfect + 3 * S.comboStep });
      expect(tap(sign * (P + 0.005))).toMatchObject({ grade: 'good', hit: 0, gained: S.good + 3 * S.comboStep });
    }
    expect(tap(P + 0.005).run.combo).toBe(4);
  });

  it('창 밖이거나 다른 손이면 헛손질: 감점되고 콤보가 끊긴다', () => {
    for (const r of [tap(G + 0.02), tap(0, other)]) {
      expect(r.grade).toBe('stray');
      expect(r.hit).toBeUndefined();
      expect(r.run).toMatchObject({ score: 500 - S.strayPenalty, combo: 0, strays: 1 });
    }
  });

  it('점수는 0 아래로 내려가지 않고, 예비 박과 맺은 뒤에는 벌하지 않는다', () => {
    const run = startRhythmRun(round);
    expect(tapRhythm(content, round, run, other, first.t).run.score).toBe(0);
    expect(tapRhythm(content, round, run, 'kung', 0.2).run).toBe(run);
    expect(tapRhythm(content, round, run, 'kung', round.hits.at(-1)!.t + G + 0.05).run).toBe(run);
  });

  it('지나간 박자는 놓침이 되고 다시 칠 수 없다', () => {
    const run = startRhythmRun(round, 0, 5);
    expect(sweepRhythm(content, round, run, first.t + G - 0.001).missed).toEqual([]);
    const late = sweepRhythm(content, round, run, first.t + G + 0.001);
    expect(late.missed).toContain(0);
    expect(late.run).toMatchObject({ combo: 0 });
    expect(tapRhythm(content, round, late.run, first.lane, first.t + G + 0.002).hit).not.toBe(0);
  });

  it('덩은 두 손이 따로 채점된다', () => {
    const r = makeRhythmRound(content, 1, 2);
    const i = r.hits.findIndex((h) => h.pair);
    expect(r.hits[i + 1]).toMatchObject({ t: r.hits[i].t, pair: true });
    const one = tapRhythm(content, r, startRhythmRun(r), 'kung', r.hits[i].t).run;
    expect(one.grades[i]).toBe('perfect');
    expect(one.grades[i + 1]).toBeUndefined();
  });
});

describe('메달', () => {
  const m = content.medals!;
  it('금은 닿을 수 있고, 마구 두드리면 메달이 없다', () => {
    for (let seed = 1; seed <= 20; seed++) {
      expect(playAll(seed, exact)).toBeGreaterThan(m.gold);
      for (const rate of [4, 8, 12]) {
        const mash = (round: RhythmRound) => Array.from({ length: Math.floor(round.length * rate) }, (_, i) => BEAT_LANES.map((lane) => ({ t: i / rate, lane }))).flat();
        expect(rhythmMedal(content, playAll(seed, mash))).toBe('none');
      }
    }
  });

  it('구간을 가르고 남은 점수를 알려 준다', () => {
    expect([m.gold, m.silver, m.bronze, m.bronze - 1].map((v) => rhythmMedal(content, v))).toEqual(['gold', 'silver', 'bronze', 'none']);
    expect(rhythmPointsToNext(content, 0)).toEqual({ tier: 'bronze', remaining: m.bronze });
    expect(rhythmPointsToNext(content, m.gold)).toBeNull();
  });
});

describe('반주', () => {
  const round = makeRhythmRound(content, 3, 2);
  const notes = scoreRound(RHYTHM_MUSIC, content, round);

  it('라운드마다 악보와 안내 문구가 있고, 칸 수가 장단과 맞는다', () => {
    expect(RHYTHM_MUSIC.tiers).toHaveLength(content.rounds.count);
    expect(menu.rhythm.hints).toHaveLength(content.rounds.count);
    RHYTHM_MUSIC.tiers.forEach((tier, i) => {
      const { beatsPerBar, stepsPerBeat, bars } = content.rounds.tiers[i];
      for (const line of [tier.buk, tier.rim, ...tier.melody]) expect(line).toHaveLength(beatsPerBar * stepsPerBeat);
      expect(tier.melody).toHaveLength(bars);
      for (const line of tier.melody) for (const c of line) if (c !== '.') expect(Number(c)).toBeLessThan(RHYTHM_MUSIC.scale.length);
    });
  });

  it('칠 박자마다 장구 소리가 같은 시각에 있고, 모든 소리가 등록돼 있다', () => {
    for (const h of round.hits) expect(notes.some((n) => n.t === h.t && n.cue === `rhythm_${h.lane}`)).toBe(true);
    for (const n of notes) expect(feedback.rhythm.cues).toHaveProperty(n.cue);
  });

  /** 60fps로 흔들리는 시계에 맞춰 돌리고, 예약된 소리의 오디오 시각을 모은다. */
  function perform(opts: { latency?: number; pauseAt?: number; mutedUntil?: number } = {}) {
    const heard: { cue: string; at: number; early: number }[] = [];
    let audio = 50;
    let elapsed = 0;
    const out: MusicOutput = {
      get audioNow() { return elapsed < (opts.mutedUntil ?? 0) ? undefined : audio; },
      audioLatency: opts.latency ?? 0,
      playAt: (cue, at) => { heard.push({ cue, at, early: at - audio }); },
    };
    const player = new RhythmPlayer(out, RHYTHM_MUSIC);
    player.start(notes);
    player.tick(0);
    for (let f = 0; elapsed < round.length; f++) {
      const jitter = f % 3 === 0 ? 0.004 : f % 3 === 1 ? -0.004 : 0;
      audio += 1 / 60 + jitter;
      elapsed += 1 / 60;
      if (opts.pauseAt !== undefined && f === opts.pauseAt) audio += 7; // 일시정지 동안 오디오 시계만 흐른다
      player.tick(elapsed);
    }
    return heard;
  }

  it('두 시계가 흔들려도 소리는 제 시각 ±10ms 안에 나고 미리 예약된다', () => {
    const heard = perform();
    expect(heard).toHaveLength(notes.length);
    heard.forEach((h, i) => {
      expect(Math.abs(h.at - 50 - notes[i].t)).toBeLessThan(0.01);
      expect(h.early).toBeGreaterThanOrEqual(0);
    });
  });

  it('출력이 늦은 기기에서는 그만큼 앞당기고, 일시정지 뒤에는 다시 맞춘다', () => {
    const late = perform({ latency: 0.15 });
    const lateNotes = notes.slice(notes.length - late.length);
    late.slice(5).forEach((h, i) => expect(Math.abs(h.at + 0.15 - 50 - lateNotes[i + 5].t)).toBeLessThan(0.01));
    const paused = perform({ pauseAt: 300 });
    expect(paused).toHaveLength(notes.length);
    expect(Math.abs(paused.at(-1)!.at - 57 - notes.at(-1)!.t)).toBeLessThan(0.01);
  });

  it('소리를 늦게 켜도 밀린 소리가 한꺼번에 쏟아지지 않는다', () => {
    const heard = perform({ mutedUntil: 5 });
    expect(heard.length).toBeGreaterThan(0);
    expect(heard.filter((h) => h.at < 55.02).length).toBeLessThan(5);
  });
});
