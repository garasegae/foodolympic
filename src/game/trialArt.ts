import type Phaser from 'phaser';

// 팝콘 잡기·재료 나누기·리듬 떡메(+보관 중인 푸딩 나르기) 그림. 원본과 굽는 법: art/trial-events/render.cjs
const FILES = import.meta.glob('../../art/trial-events/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const URLS = Object.fromEntries(Object.entries(FILES).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -'.webp'.length), url]));

/** 이름이 prefix로 시작하는 그림을 불러온다. 텍스처 키는 파일 이름과 같다. */
export function preloadTrialArt(scene: Phaser.Scene, ...prefixes: string[]) {
  for (const [name, url] of Object.entries(URLS)) {
    if (prefixes.some((p) => name.startsWith(p)) && !scene.textures.exists(name)) scene.load.image(name, url);
  }
}
