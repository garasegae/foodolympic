import type Phaser from 'phaser';

/** 이보다 긴 프레임 공백은 일시정지·앱 전환으로 보고 플레이 시간에 넣지 않는다. */
const MAX_FRAME_GAP_MS = 250;

/**
 * 실제로 플레이한 시간만 세는 시계.
 * scene.time.now는 일시정지·앱 전환 중에도 흘러가 돌아오는 순간 건너뛴다.
 */
export class PlayClock {
  private elapsed = 0;
  private last?: number;

  get now(): number { return this.elapsed; }

  tick(time: number): void {
    const gap = this.last === undefined ? 0 : time - this.last;
    this.last = time;
    if (gap > 0 && gap <= MAX_FRAME_GAP_MS) this.elapsed += gap;
  }
}

/** 씬의 매 프레임에 맞춰 흐르는 시계를 붙인다. 씬이 끝나면 저절로 떨어진다. */
export function attachPlayClock(scene: Phaser.Scene): PlayClock {
  const clock = new PlayClock();
  const tick = (time: number) => clock.tick(time);
  scene.events.on('preupdate', tick);
  scene.events.once('shutdown', () => scene.events.off('preupdate', tick));
  return clock;
}
