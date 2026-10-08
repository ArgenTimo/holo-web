/**
 * Texture quality tiers (decision 0038): the phone (and the web demo) choose how heavy a model's textures are, as in
 * games. The converter makes a GLB per tier from the canonical GLB — only the IMAGES are downscaled (normal maps as
 * renormalised vectors); geometry, skeleton and animations are the canonical's own bytes. A tier is made only when
 * the canonical's textures are larger than it.
 *
 * The canonical `glb` output stays what it was — the «original» quality, first in the catalog — so a client that
 * knows nothing of tiers keeps getting exactly what it got before.
 */

export const QUALITY_TIERS = ['very_low', 'low', 'medium', 'high'] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];
/** `original` = the canonical GLB's own textures, whatever their size */
export type QualityChoice = QualityTier | 'original';

/** the long side of every texture in a tier, px */
export const TIER_PX: Readonly<Record<QualityTier, number>> = { very_low: 512, low: 1024, medium: 2048, high: 4096 };

export const TIER_LABEL: Readonly<Record<QualityChoice, string>> = {
  very_low: 'очень низкое · 512',
  low: 'низкое · 1K',
  medium: 'среднее · 2K',
  high: 'высокое · 4K',
  original: 'оригинал',
};

export function isQualityChoice(value: unknown): value is QualityChoice {
  return value === 'original' || (QUALITY_TIERS as readonly unknown[]).includes(value);
}

/** the file name of a tier's GLB next to the draft's other outputs */
export function tierFilename(tier: QualityTier): string {
  return `model.q${TIER_PX[tier]}.glb`;
}

/** the tiers worth making for textures of `maxPx`: only those smaller than the original */
export function tiersBelow(maxPx: number, enabled: readonly QualityTier[] = QUALITY_TIERS): QualityTier[] {
  return enabled.filter((tier) => TIER_PX[tier] < maxPx);
}

/**
 * Which file a client asking for `want` gets: the largest available not above the wanted size; the original counts
 * as `originalPx` (unknown = as large as it gets). Nothing small enough → the smallest available.
 */
export function pickQuality(
  available: readonly QualityTier[],
  originalPx: number | null,
  want: QualityChoice,
): QualityChoice {
  if (want === 'original') return 'original';
  const limit = TIER_PX[want];
  const candidates: [QualityChoice, number][] = available.map((tier) => [tier, TIER_PX[tier]]);
  candidates.push(['original', originalPx ?? Number.POSITIVE_INFINITY]);
  const fitting = candidates.filter(([, px]) => px <= limit).sort((a, b) => b[1] - a[1]);
  if (fitting.length) return fitting[0]![0];
  return candidates.sort((a, b) => a[1] - b[1])[0]![0];
}
