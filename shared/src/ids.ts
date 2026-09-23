/**
 * Entity identifiers.
 *
 * ULIDs, as the examples in 05 §5.2 show (`mdl_01J8…`): Crockford base32, a
 * 48-bit millisecond timestamp followed by 80 bits of randomness. Lexical order
 * is chronological order, which is why the catalog can sort by id and get a
 * stable, meaningful sequence (`decisions/0007`).
 */

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
const TIME_CHARS = 10;
const RANDOM_CHARS = 16;

export const ID_PREFIXES = {
  models: 'mdl_',
  animations: 'anim_',
  rigs: 'rig_',
  jobs: 'job_',
} as const;

export type IdPrefix = keyof typeof ID_PREFIXES;

function encodeTime(millis: number): string {
  let out = '';
  let value = millis;
  for (let i = TIME_CHARS - 1; i >= 0; i--) {
    out = ENCODING[value % 32] + out;
    value = Math.floor(value / 32);
  }
  return out;
}

function encodeRandom(): string {
  // Web Crypto rather than `node:crypto`: the same code has to run in the
  // operator's browser, which creates draft records and therefore ids.
  // Node has had this global since 19.
  const bytes = new Uint8Array(RANDOM_CHARS);
  globalThis.crypto.getRandomValues(bytes);

  // One byte per character, reduced to 5 bits. Wasteful of entropy and
  // completely sufficient: 80 bits remain.
  let out = '';
  for (let i = 0; i < RANDOM_CHARS; i++) out += ENCODING[(bytes[i] as number) % 32];
  return out;
}

export function ulid(now: number = Date.now()): string {
  return encodeTime(now) + encodeRandom();
}

/** `newId('models')` → `mdl_01J8…` */
export function newId(kind: IdPrefix, now?: number): string {
  return ID_PREFIXES[kind] + ulid(now);
}

const ID_PATTERN = /^(mdl|anim|rig|job)_[0-9A-HJKMNP-TV-Z]{26}$/;

export function isEntityId(value: string): boolean {
  return ID_PATTERN.test(value);
}
