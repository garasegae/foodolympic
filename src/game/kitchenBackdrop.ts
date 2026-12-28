import Phaser from 'phaser';
import urlCounter from '../../art/kitchen-counter/counter.webp?url';
import urlTable from '../../art/kitchen-counter/table.webp?url';
import { mountFestivalBackdrop } from './festivalBackdrop';

// 그림의 치수(월드 단위). 조리대 끝선은 그림 윗변에서 LIP만큼 아래에 있다.
const LIP = 40;
const SURFACE = {
  counter: { url: urlCounter, width: 720, height: 680 },  // 옆에서 보는 종목: 상판 + 앞면
  table: { url: urlTable, width: 720, height: 1120 },     // 위에서 보는 종목: 넓은 상판
} as const;
export type KitchenSurface = keyof typeof SURFACE;
// 배경 원화에서 잔디가 시작되는 높이(px)와 화면에서 그 선이 놓일 높이(월드).
const HORIZON = { sourceY: 490, worldY: 588 } as const;
const BLUR_WORLD = 2.4;

export interface KitchenBackdrop {
  /** 조리대 끝선을 이 높이(월드)로 옮기고, 필요하면 상판 종류를 바꾼다. */
  setEdge(worldY: number, surface?: KitchenSurface): void;
}

/**
 * 축제 배경 앞에 조리대를 깐다. 게임 캔버스(9:16) 밖까지 이어져야 하므로
 * 둘 다 캔버스 뒤 DOM에 두고, 캔버스의 실제 위치에 맞춰 놓는다(렌더 전용).
 */
export function mountKitchenBackdrop(
  scene: Phaser.Scene, key: string, edgeY: number, kind: KitchenSurface = 'counter',
): KitchenBackdrop {
  mountFestivalBackdrop(scene, key);
  const court = document.querySelector<HTMLImageElement>('.festival-court-image');
  const counter = document.createElement('div');
  counter.className = 'kitchen-counter';
  if (court) court.after(counter);
  else document.body.prepend(counter);

  let edge = edgeY;
  let surface: (typeof SURFACE)[KitchenSurface] = SURFACE[kind];
  const paint = () => { counter.style.backgroundImage = `url("${surface.url}")`; };
  paint();
  const place = () => {
    const canvas = scene.game.canvas.getBoundingClientRect();
    const unit = canvas.height / scene.scale.height; // 월드 1 = 화면 px
    if (!(unit > 0)) return;
    counter.style.top = `${canvas.top + (edge - LIP) * unit}px`;
    counter.style.backgroundSize = `${surface.width * unit}px ${surface.height * unit}px`;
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
  return { setEdge: (worldY, next) => {
    edge = worldY;
    if (next) { surface = SURFACE[next]; paint(); }
    place();
  } };
}
