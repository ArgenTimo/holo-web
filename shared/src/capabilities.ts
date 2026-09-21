/**
 * The capability registry (03 §3.6).
 *
 * A closed list held as data, not a free-text array, so the server, the web UI
 * and the operator all read one source. Names match the registry of the main
 * application.
 *
 * The two ends have deliberately different rules:
 *   - **on write** the server rejects an unknown id — a typo is a silent
 *     behaviour difference on the device, so it must fail where it is typed;
 *   - **on read** the app ignores an unknown id (05 §5.2), or every additive
 *     change would break every shipped client.
 */

export type CapabilityKind = 'behavioral' | 'descriptive';

export interface CapabilityDef {
  id: string;
  /** Russian, shown next to the checkbox in the operator UI. */
  description: string;
  kind: CapabilityKind;
  /** App version that introduced it, semver. */
  since: string;
  /**
   * A capability is never removed — a published entry may already carry it.
   * It is marked deprecated, hidden from new selections, and still served.
   */
  deprecated?: boolean;
}

export const CAPABILITY_REGISTRY: readonly CapabilityDef[] = [
  {
    id: 'pose.library',
    description: 'Принимает анимации и позы из общей библиотеки по ригу',
    kind: 'behavioral',
    since: '0.0.0',
  },
  {
    id: 'face.blink_texture',
    description: 'Моргание через текстуру',
    kind: 'descriptive',
    since: '0.0.0',
  },
  {
    id: 'garment.baked_sets',
    description: 'Варианты одежды — отдельные модели, не модульные',
    kind: 'descriptive',
    since: '0.0.0',
  },
] as const;

const BY_ID = new Map(CAPABILITY_REGISTRY.map((c) => [c.id, c]));

export function findCapability(id: string): CapabilityDef | undefined {
  return BY_ID.get(id);
}

export function isKnownCapability(id: string): boolean {
  return BY_ID.has(id);
}

/** Offered in the UI. A deprecated capability stays valid but is not offered. */
export function selectableCapabilities(): CapabilityDef[] {
  return CAPABILITY_REGISTRY.filter((c) => !c.deprecated);
}

export class UnknownCapabilityError extends Error {
  constructor(readonly unknown: string[]) {
    super(
      `Unknown capabilit${unknown.length === 1 ? 'y' : 'ies'}: ${unknown.join(', ')}. ` +
        `Known: ${CAPABILITY_REGISTRY.map((c) => c.id).join(', ')}.`,
    );
    this.name = 'UnknownCapabilityError';
  }
}

/**
 * Validates a capability list on the way in.
 *
 * @throws UnknownCapabilityError naming every unknown id, so a typo is fixed in
 *         one round rather than one id at a time.
 */
export function assertKnownCapabilities(ids: readonly string[]): void {
  const unknown = ids.filter((id) => !BY_ID.has(id));
  if (unknown.length > 0) throw new UnknownCapabilityError(unknown);
}

/** Default for a new model (03 §3.1). */
export const DEFAULT_CAPABILITIES: readonly string[] = ['pose.library'];
