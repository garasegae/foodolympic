import { MENU_COLOR } from './palette';
import type { ShelfPen } from './counterResult';

/** 조립 접시 그림의 크기(접시 원화와 같은 월드 단위). 재료 8겹까지 들어간다. */
export const DISH_SIZE = { width: 432, height: 520, below: 94 } as const;
const LAYER = { width: 270, step: 38, flat: 0.62 } as const;

/** 맨 위 재료의 가운데 높이. */
export const dishTop = (count: number) => 6 - (count - 1) * LAYER.step;

/** 접시 위에 재료를 누른 순서대로 쌓는다(조리대와 결과 화면이 함께 쓴다). */
export function drawDish(pen: ShelfPen, layers: readonly string[]) {
  pen.plate();
  layers.forEach((texture, i) => {
    const y = 6 - i * LAYER.step;
    if (texture.endsWith('_sauce')) { squeezeSauce(pen.ctx, y); return; }
    const flat = texture.endsWith('_bun') ? 0.86 : LAYER.flat; // 빵은 볼록함을 살린다
    pen.draw(texture, 0, y, LAYER.width, LAYER.width * flat);
  });
}

/** 소스는 통이 아니라 짜 놓은 모양으로 올린다. */
function squeezeSauce(ctx: CanvasRenderingContext2D, y: number) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const [width, color] of [[34, MENU_COLOR.ketchupEdge], [24, MENU_COLOR.ketchup]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = 0; i <= 6; i++) ctx.lineTo(-93 + i * 31, y + (i % 2 ? 20 : -14));
    ctx.stroke();
  }
  ctx.restore();
}
