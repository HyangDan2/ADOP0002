/**
 * Deterministic pseudo-random numbers for the ML engine.
 *
 * Every split, bootstrap sample and synthetic measurement is derived from an
 * explicit seed, so the same project always trains to the same numbers — which
 * is what makes the leaderboard comparable across retraining rounds and the
 * test suite reproducible.
 */

export type Rng = () => number;

/** Mulberry32: small, fast, good enough for sampling and shuffling. */
export function mulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over a string, so a project id can seed its own stream. */
export function hashSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Uniform integer in [0, max) — one draw, no modulo bias worth caring about here. */
export function randomInt(rng: Rng, max: number): number {
  return Math.min(max - 1, Math.floor(rng() * max));
}

/** Box–Muller: one standard normal draw per call (second value discarded). */
export function randomNormal(rng: Rng, mean = 0, sd = 1): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Fisher–Yates on a copy; the input is never mutated. */
export function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    const tmp = copy[index];
    copy[index] = copy[swap];
    copy[swap] = tmp;
  }
  return copy;
}
