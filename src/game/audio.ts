// 피드백 버스: 사운드(합성 플레이스홀더) + 햅틱. 렌더 전용 — 엔진/결정론과 무관.
// 실제 SFX 파일은 워홀 2차 발주 대상. 파일이 들어오면 playSample()로 교체.
// 값(주파수·길이·진동 패턴)은 content.audio(SSOT)에서 주입 — 코드 하드코딩 금지.

export interface CueDef {
  type?: OscillatorType;   // 파형(기본 sine)
  freq: number;            // 시작 주파수(Hz)
  freqTo?: number;         // 끝 주파수(글라이드, 없으면 고정)
  dur: number;             // 길이(초)
  gain?: number;           // 피크 음량(기본 0.18)
  attack?: number;         // 어택(초, 기본 0.004)
}

export interface AudioConfig {
  cues: Record<string, CueDef>;
  haptics?: Record<string, number | number[]>;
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

  constructor(cfg?: AudioConfig) {
    this.cues = cfg?.cues ?? {};
    this.patterns = cfg?.haptics ?? {};
    this.soundOn = readPref(SOUND_KEY);
    this.hapticsOn = readPref(HAPTICS_KEY);
  }

  // 사용자 제스처 시점에 호출(브라우저 오디오 정책). 여러 번 호출해도 안전.
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
    } catch { this.ctx = undefined; }
  }

  // 이벤트 1발: 사운드 + 햅틱.
  fire(name: string): void {
    this.playCue(name);
    this.vibrate(name);
  }

  private playCue(name: string): void {
    if (!this.soundOn || !this.ctx || !this.master) return;
    const cue = this.cues[name];
    if (!cue) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const dur = Math.max(0.02, cue.dur);
    const peak = cue.gain ?? 0.18;
    const atk = Math.min(cue.attack ?? 0.004, dur * 0.5);

    const osc = ctx.createOscillator();
    osc.type = cue.type ?? 'sine';
    osc.frequency.setValueAtTime(cue.freq, t0);
    if (cue.freqTo && cue.freqTo > 0) {
      osc.frequency.exponentialRampToValueAtTime(cue.freqTo, t0 + dur);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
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
