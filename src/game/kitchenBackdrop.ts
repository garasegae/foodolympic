import Phaser from 'phaser';
import urlCounter from '../../art/kitchen-counter/counter.webp?url';
import { mountFestivalBackdrop } from './festivalBackdrop';

// counter.svg의 치수(월드 단위). 조리대 끝선이 그림 위쪽 COUNTER_LIP 아래에 있다.
const COUNTER = { width: 720, height: 680, lip: 40 } as const;
// 배경 원화에서 잔디가 시작되는 높이(px)와 화면에서 그 선이 놓일 높이(월드).
const HORIZON = { sourceY: 490, worldY: 588 } as const;
const BLUR_WORLD = 2.4;

export interface KitchenBackdrop {
  /** 조리대 끝선을 이 높이(월드)로 옮긴다. */
  setEdge(worldY: number): void;
}

/**
 * 축제 배경 앞에 조리대를 깐다. 게임 캔버스(9:16) 밖까지 이어져야 하므로
 * 둘 다 캔버스 뒤 DOM에 두고, 캔버스의 실제 위치에 맞춰 놓는다(렌더 전용).
 */
export function mountKitchenBackdrop(scene: Phaser.Scene, key: string, edgeY: number): KitchenBackdrop {
  mountFestivalBackdrop(scene, key);
  const court = document.querySelector<HTMLImageElement>('.festival-court-image');
  const counter = document.createElement('div');
  counter.className = 'kitchen-counter';
  counter.style.backgroundImage = `url("${urlCounter}")`;
  if (court) court.after(counter);
  else document.body.prepend(counter);

  let edge = edgeY;
  const place = () => {
    const canvas = scene.game.canvas.getBoundingClientRect();
    const unit = canvas.height / scene.scale.height; // 월드 1 = 화면 px
    if (!(unit > 0)) return;
    counter.style.top = `${canvas.top + (edge - COUNTER.lip) * unit}px`;
    counter.style.backgroundSize = `${COUNTER.width * unit}px ${COUNTER.height * unit}px`;
    counter.style.backgroundPositionX = `${canvas.left}px`;
    if (!court) return;
    const horizon = canvas.top + HORIZON.worldY * unit;
    const zoom = Math.max(horizon / HORIZON.sourceY, window.innerWidth / court.naturalWidth);
    Object.assign(court.style, {
      width: `${court.naturalWidth * zoom}px`,
      height: `${court.naturalHeight * zoom}px`,
      left: `${canvas.left + canvas.width / 2 - court.naturalWidth * zoom / 2}px`,
      top: `${horizon - HORIZON.sourceY * zoom}px`,
      filter: `blur(${BLUR_WORLD * unit}px)`,
    });
  };
  place();
  scene.scale.on(Phaser.Scale.Events.RESIZE, place);
  window.addEventListener('resize', place);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    scene.scale.off(Phaser.Scale.Events.RESIZE, place);
    window.removeEventListener('resize', place);
    counter.remove();
    court?.removeAttribute('style'); // 같은 그림을 쓰는 다른 종목은 원래 배치로 돌아간다
  });
  return { setEdge: (worldY) => { edge = worldY; place(); } };
}
