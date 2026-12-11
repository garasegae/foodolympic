// 결정론 시드 RNG (xorshift32). 엔진 안의 모든 무작위는 이걸로만.
export interface Rng {
  next(): number; // [0,1)
  int(maxExclusive: number): number;
  range(min: number, max: number): number;
  state(): number;
}

export function makeRng(seed: number): Rng {
  let s = seed >>> 0;
  if (s === 0) s = 0x9e3779b9; // 0 금지
  const nextU32 = (): number => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s >>> 0;
  };
  return {
    next: () => nextU32() / 0x100000000,
    int: (maxExclusive: number) => Math.floor((nextU32() / 0x100000000) * maxExclusive),
    range: (min: number, max: number) => min + (nextU32() / 0x100000000) * (max - min),
    state: () => s >>> 0,
  };
}
