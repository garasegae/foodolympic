import type Phaser from 'phaser';

// 결과 화면 진열용 음식 그림. 원본과 굽는 법: art/result-shelf/render.cjs
const FILES = import.meta.glob('../../art/result-shelf/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const URLS = Object.fromEntries(Object.entries(FILES).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -'.webp'.length), url]));

/** 이름이 prefix로 시작하는 진열 그림을 불러온다. 텍스처 키는 `shelf_이름`. */
export function preloadShelfArt(scene: Phaser.Scene, ...prefixes: string[]) {
  for (const [name, url] of Object.entries(URLS)) {
    const key = `shelf_${name}`;
    if (prefixes.some((p) => name.startsWith(p)) && !scene.textures.exists(key)) scene.load.image(key, url);
  }
}
