import { describe, it, expect } from 'vitest';
import { PlayClock } from '../src/game/playClock';

describe('PlayClock', () => {
  it('프레임이 이어지면 실제 시간만큼 흐른다', () => {
    const clock = new PlayClock();
    for (const t of [1000, 1016, 1033, 1100]) clock.tick(t);
    expect(clock.now).toBe(100);
  });

  it('일시정지·앱 전환으로 생긴 공백은 세지 않는다', () => {
    const clock = new PlayClock();
    for (const t of [1000, 1016, 7016, 7032]) clock.tick(t);
    expect(clock.now).toBe(32);
  });
});
