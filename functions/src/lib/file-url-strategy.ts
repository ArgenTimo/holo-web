/**
 * How a published file becomes a URL the phone can fetch (02 §2.4 rule 3).
 *
 * Nothing outside this module may construct a file URL. The pre-MVP
 * implementation proxies bytes through the API; a `signed` implementation
 * (signed Storage URLs) is the correct choice for any real deployment, because
 * production HTTP function responses are size-limited (07 §7.2 item 2).
 */

import type { EntityKind } from '@holo/shared';

export interface PublishedFileLocation {
  kind: EntityKind;
  entityId: string;
  version: number;
  filename: string;
}

export interface FileUrlStrategy {
  /**
   * @param path a Storage path under `published/` (03 §3.4).
   * @throws if `path` is not a published path — a draft file must never reach
   *         the catalog, and a silent fallback would hide exactly that bug.
   */
  urlForPublishedFile(path: string): string;
  /** An effect track for a model and animation (decision 0027). */
  urlForEffectTrack(modelId: string, animationId: string): string;
  /** A model's contact points (decision 0028). */
  urlForContactPoints(modelId: string): string;
}

/** `published/{kind}/{entityId}/v{version}/{filename}` (03 §3.4). */
const PUBLISHED_PATH = /^published\/(models|animations)\/([^/]+)\/v(\d+)\/([^/]+)$/;

export function parsePublishedPath(path: string): PublishedFileLocation | null {
  const match = PUBLISHED_PATH.exec(path);
  if (!match) return null;
  const [, kind, entityId, version, filename] = match;
  return {
    kind: kind as EntityKind,
    entityId: entityId as string,
    version: Number(version),
    filename: filename as string,
  };
}

export function publishedPathFor(location: PublishedFileLocation): string {
  return `published/${location.kind}/${location.entityId}/v${location.version}/${location.filename}`;
}

export class InvalidPublishedPathError extends Error {
  constructor(path: string) {
    super(`Not a published file path: ${path}`);
    this.name = 'InvalidPublishedPathError';
  }
}

export class InvalidPublicBaseUrlError extends Error {
  constructor(baseUrl: string, reason: string) {
    super(`PUBLIC_BASE_URL is unusable (${reason}): ${baseUrl}`);
    this.name = 'InvalidPublicBaseUrlError';
  }
}

/** Hosts the phone cannot resolve to this laptop (00 rule 3, 02 §2.4). */
const UNREACHABLE_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

/**
 * Rejects a base URL the phone could not use.
 *
 * Failing here, at startup, is the point: a `localhost` base URL produces a
 * catalog that looks perfectly valid and is completely dead on the device.
 */
export function assertUsablePublicBaseUrl(baseUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new InvalidPublicBaseUrlError(baseUrl, 'not a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new InvalidPublicBaseUrlError(baseUrl, `unsupported protocol ${parsed.protocol}`);
  }
  if (UNREACHABLE_HOSTS.has(parsed.hostname)) {
    throw new InvalidPublicBaseUrlError(baseUrl, 'the phone cannot resolve this host');
  }
  return parsed;
}

/**
 * Streams every file through `GET /api/v1/files/...` (05 §5.1).
 *
 * The app therefore never sees a Storage URL, which is what makes the backend
 * replaceable (01 §1.2).
 */
export class ProxyFileUrlStrategy implements FileUrlStrategy {
  private readonly base: string;

  constructor(publicBaseUrl: string) {
    const parsed = assertUsablePublicBaseUrl(publicBaseUrl);
    // Normalise once so a trailing slash in .env cannot produce `//api`.
    this.base = parsed.toString().replace(/\/+$/, '');
  }

  urlForPublishedFile(path: string): string {
    const location = parsePublishedPath(path);
    if (!location) throw new InvalidPublishedPathError(path);
    const { kind, entityId, version, filename } = location;
    return `${this.base}/api/v1/files/${kind}/${encodeURIComponent(entityId)}/v${version}/${encodeURIComponent(filename)}`;
  }

  urlForContactPoints(modelId: string): string {
    return `${this.base}/api/v1/contact-points/${encodeURIComponent(modelId)}`;
  }

  urlForEffectTrack(modelId: string, animationId: string): string {
    return `${this.base}/api/v1/effect-tracks/${encodeURIComponent(modelId)}/${encodeURIComponent(animationId)}`;
  }
}
