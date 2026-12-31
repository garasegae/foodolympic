// 피드백 버스: 사운드(합성 플레이스홀더) + 햅틱. 렌더 전용 — 엔진/결정론과 무관.
// 실제 SFX 파일은 워홀 2차 발주 대상. 파일이 들어오면 playSample()로 교체.
// 값(주파수·길이·진동 패턴)은 content.audio(SSOT)에서 주입 — 코드 하드코딩 금지.

export interface CueDef {
  type?: string;           // 파형 OscillatorType(기본 sine)
  freq: number;            // 시작 주파수(Hz)
  freqTo?: number;         // 끝 주파수(글라이드, 없으면 고정)
  dur: number;             // 길이(초)
  gain?: number;           // 피크 음량(기본 0.18)
  attack?: number;         // 어택(초, 기본 0.004)
  sampleGain?: number;     // 실제 샘플(파일) 재생 시 음량 배수(기본 0.8)
  layers?: { ratio: number; dur: number; gain: number }[]; // 같은 파형의 배음(기본 주파수의 ratio배)
  noise?: { freq: number; q: number; dur: number; gain: number }; // 북가죽·채 소리용 잡음(대역 필터)
}

// 큐 이름 → 코덱별 샘플 URL. 해당 큐에 샘플이 있으면 합성 대신 샘플을 재생한다.
// 여러 개를 주면 번갈아 재생한다(자주 나는 소리가 기계음처럼 들리지 않게).
export interface SampleUrls { ogg?: string; mp3?: string }
export type SampleSources = Record<string, SampleUrls | SampleUrls[]>;

export interface AudioConfig {
  cues: Record<string, CueDef>;
  haptics?: Record<string, number | number[]>;
}

// 믹싱 파라미터(SSOT: audio.json). 마스터 게인·관중 재트리거 쿨다운.
// comboPitch*: 손맛 콤보 크레셴도(SSOT: juice.json) — 렌더 전용, 결정론 무관.
export interface MixConfig {
  masterGain?: number;
  crowdRetriggerCooldownMs?: number;
  comboPitchSemitones?: number; // 콤보 1증가당 반음
  comboPitchMaxSteps?: number;  // 반음 누적 상한
}

const SOUND_KEY = 'foodolympic.sound.v1';
const HAPTICS_KEY = 'foodolympic.haptics.v1';

function readPref(key: string): boolean {
  try { return localStorage.getItem(key) !== '0'; } catch { return true; } // 기본 ON
}
function writePref(key: string, on: boolean): void {
  try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* 무시 */ }
}

export class FeedbackBus {
  private ctx?: AudioContext;
  private master?: GainNode;
  private soundOn: boolean;
  private hapticsOn: boolean;
  private readonly cues: Record<string, CueDef>;
  private readonly patterns: Record<string, number | number[]>;
  private readonly sampleSources: SampleSources;
  private readonly samples: Record<string, AudioBuffer[]> = {};
  private readonly turns: Record<string, number> = {}; // 큐마다 다음에 낼 변형
  private samplesRequested = false;
  private readonly masterGain: number;
  private readonly crowdCooldownS: number;
  private readonly comboPitchSemi: number;
  private readonly comboPitchMax: number;
  private noiseBuf?: AudioBuffer;
  private lastCrowdS = -1; // 마지막 관중 큐 재생 시각(초). 재트리거 쿨다운용.

  constructor(cfg?: AudioConfig, sampleSources?: SampleSources, mix?: MixConfig) {
    this.cues = cfg?.cues ?? {};
    this.patterns = cfg?.haptics ?? {};
    this.sampleSources = sampleSources ?? {};
    this.soundOn = readPref(SOUND_KEY);
    this.hapticsOn = readPref(HAPTICS_KEY);
    this.masterGain = mix?.masterGain ?? 0.9;
    this.crowdCooldownS = (mix?.crowdRetriggerCooldownMs ?? 450) / 1000;
    this.comboPitchSemi = mix?.comboPitchSemitones ?? 0;
    this.comboPitchMax = mix?.comboPitchMaxSteps ?? 0;
  }

  // 사용자 제스처 시점에 호출(브라우저 오디오 정책). 여러 번 호출해도 안전.
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.masterGain;
      this.master.connect(this.ctx.destination);
      void this.loadSamples();
    } catch { this.ctx = undefined; }
  }

  // 샘플 비동기 디코드(한 번만). 실패한 큐는 합성으로 자동 폴백.
  private async loadSamples(): Promise<void> {
    if (this.samplesRequested || !this.ctx) return;
    this.samplesRequested = true;
    // OGG(Vorbis) 디코드가 되는 브라우저는 OGG, 아니면 MP3 선택.
    let preferOgg = true;
    try {
      const probe = document.createElement('audio');
      preferOgg = probe.canPlayType('audio/ogg; codecs=vorbis') !== '';
    } catch { preferOgg = false; }
    const files = Object.entries(this.sampleSources).flatMap(([name, src]) => [src].flat().map((urls) => [name, urls] as const));
    for (const [name, src] of files) {
      const url = preferOgg ? (src.ogg ?? src.mp3) : (src.mp3 ?? src.ogg);
      if (!url || !this.ctx) continue;
      try {
        const buf = await fetch(url).then((r) => r.arrayBuffer());
        const decoded = await this.ctx.decodeAudioData(buf);
        (this.samples[name] ??= []).push(decoded);
      } catch { /* 디코드 실패 → 해당 큐는 합성 폴백 */ }
    }
  }

  // 이벤트 1발: 사운드 + 햅틱.
  fire(name: string): void {
    this.playCue(name);
    this.vibrate(name);
  }

  // 콤보 크레셴도: 연속 퍼펙트가 쌓일수록 같은 큐를 반음씩 올려 재생(렌더 전용).
  // combo는 현재 연속 퍼펙트 수(1부터). 햅틱은 기본 패턴 그대로.
  firePitched(name: string, combo: number): void {
    const steps = Math.min(Math.max(0, combo - 1), this.comboPitchMax);
    const ratio = steps > 0 ? Math.pow(2, (steps * this.comboPitchSemi) / 12) : 1;
    this.playCue(name, ratio);
    this.vibrate(name);
  }

  // 관중 큐(cheer/boo): 동시 1개 + 재트리거 쿨다운(연타 시 중첩/과점유 방지). 햅틱 없음.
  fireCrowd(name: string): void {
    if (!this.soundOn) return;
    const now = this.ctx?.currentTime ?? 0;
    if (this.ctx && this.lastCrowdS >= 0 && now - this.lastCrowdS < this.crowdCooldownS) return;
    this.lastCrowdS = now;
    this.playCue(name);
  }

  /** 반주를 맞출 오디오 시각(초). 소리가 꺼졌거나 아직 열리지 않았으면 undefined. */
  get audioNow(): number | undefined {
    return this.soundOn && this.ctx?.state === 'running' ? this.ctx.currentTime : undefined;
  }

  /** 소리를 낸 뒤 실제로 귀에 닿기까지 걸리는 시간(초). 기기가 알려 주지 않으면 0. */
  get audioLatency(): number {
    return this.ctx?.outputLatency || this.ctx?.baseLatency || 0;
  }

  /** 정해진 오디오 시각에 큐를 예약한다(반주용, 햅틱 없음). */
  playAt(name: string, at: number, pitch = 1, gain = 1): void {
    if (this.audioNow === undefined) return;
    this.playCue(name, pitch, gain, at);
  }

  private playCue(name: string, pitch = 1, gain = 1, at?: number): void {
    if (!this.soundOn || !this.ctx || !this.master) return;
    const t0 = Math.max(at ?? 0, this.ctx.currentTime);
    // 실제 샘플이 디코드돼 있으면 샘플 우선 재생(발사음 등). 없으면 합성.
    const takes = this.samples[name];
    if (takes) {
      const turn = this.turns[name] ?? 0;
      this.turns[name] = turn + 1;
      this.playSample(takes[turn % takes.length], (this.cues[name]?.sampleGain ?? 0.8) * gain, pitch, t0);
      return;
    }
    const cue = this.cues[name];
    if (!cue) return;
    this.tone(cue, t0, pitch, cue.dur, (cue.gain ?? 0.18) * gain);
    for (const l of cue.layers ?? []) this.tone(cue, t0, pitch * l.ratio, l.dur, l.gain * gain);
    if (cue.noise) this.noise(cue.noise, t0, gain);
  }

  /** 짧게 치솟았다 사그라드는 음량 곡선. */
  private envelope(t0: number, length: number, peak: number, attack: number): GainNode {
    const g = this.ctx!.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + Math.min(attack, length * 0.5));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + length);
    g.connect(this.master!);
    return g;
  }

  private tone(cue: CueDef, t0: number, pitch: number, length: number, peak: number): void {
    const dur = Math.max(0.02, length);
    const osc = this.ctx!.createOscillator();
    osc.type = (cue.type ?? 'sine') as OscillatorType;
    osc.frequency.setValueAtTime(cue.freq * pitch, t0);
    if (cue.freqTo && cue.freqTo > 0) osc.frequency.exponentialRampToValueAtTime(cue.freqTo * pitch, t0 + dur);
    const g = this.envelope(t0, dur, peak, cue.attack ?? 0.004);
    osc.connect(g);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
  }

  private noise(def: NonNullable<CueDef['noise']>, t0: number, gain: number): void {
    const ctx = this.ctx!;
    if (!this.noiseBuf) {
      this.noiseBuf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate / 2), ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = def.freq;
    band.Q.value = def.q;
    const g = this.envelope(t0, def.dur, def.gain * gain, 0.002);
    src.connect(band).connect(g);
    src.start(t0, 0, def.dur + 0.02);
    src.onended = () => { src.disconnect(); band.disconnect(); g.disconnect(); };
  }

  // 디코드된 샘플 1발 재생(렌더 전용). 믹스 음량은 content의 sampleGain으로 조정.
  private playSample(buf: AudioBuffer, gain: number, pitch: number, t0: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (pitch !== 1) src.playbackRate.value = pitch;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.master!);
    src.start(t0);
    src.onended = () => { src.disconnect(); g.disconnect(); };
  }

  private vibrate(name: string): void {
    if (!this.hapticsOn) return;
    const pat = this.patterns[name];
    if (pat == null) return;
    try {
      const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean };
      nav.vibrate?.(pat);
    } catch { /* 미지원 무시 */ }
  }

  // ---- 설정(서버 0, localStorage) ----
  refreshPreferences(): void {
    this.soundOn = readPref(SOUND_KEY);
    this.hapticsOn = readPref(HAPTICS_KEY);
  }

  isSoundOn(): boolean { return this.soundOn; }
  isHapticsOn(): boolean { return this.hapticsOn; }

  setSound(on: boolean): void {
    this.soundOn = on;
    writePref(SOUND_KEY, on);
    if (on) this.unlock();
  }
  toggleSound(): boolean { this.setSound(!this.soundOn); return this.soundOn; }

  setHaptics(on: boolean): void {
    this.hapticsOn = on;
    writePref(HAPTICS_KEY, on);
    if (on) this.vibrate('select'); // 켜는 순간 짧은 확인 진동
  }
  toggleHaptics(): boolean { this.setHaptics(!this.hapticsOn); return this.hapticsOn; }
}
