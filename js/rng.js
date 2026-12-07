// Small seeded random number generator so a landscape can be replayed from its seed.

export function hashSeed(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return (h >>> 0) || 1;
}

export function makeRng(seed) {
  let a = typeof seed === 'number' ? seed >>> 0 : hashSeed(String(seed));
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed() {
  const words = ['ash', 'oak', 'fox', 'owl', 'elk', 'yew', 'kite', 'hare', 'wren', 'tor', 'fell', 'pike', 'beck', 'moss', 'crag', 'dale'];
  const w = words[Math.floor(Math.random() * words.length)];
  return w + '-' + Math.floor(Math.random() * 9000 + 1000);
}
