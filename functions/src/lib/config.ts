/**
 * Runtime configuration, read once and validated loudly.
 *
 * `PUBLIC_BASE_URL` reaches the Functions emulator through `functions/.env`,
 * which `scripts/lib.sh` derives from the repository root `.env` (08 §8.2).
 */

import { ProxyFileUrlStrategy, type FileUrlStrategy } from './file-url-strategy';

export interface Config {
  publicBaseUrl: string;
  fileUrls: FileUrlStrategy;
}

let cached: Config | null = null;

export class MissingConfigError extends Error {
  constructor(name: string) {
    super(
      `${name} is not set. Copy .env.example to .env and run 'npm run lan-ip' to fill it (08 §8.2).`,
    );
    this.name = 'MissingConfigError';
  }
}

/**
 * @throws if `PUBLIC_BASE_URL` is missing or is a host the phone cannot reach.
 *         Both are startup mistakes that produce a catalog full of dead links.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const publicBaseUrl = env['PUBLIC_BASE_URL'];
  if (!publicBaseUrl) throw new MissingConfigError('PUBLIC_BASE_URL');

  // Validates the URL as a side effect of construction.
  const fileUrls = new ProxyFileUrlStrategy(publicBaseUrl);

  return { publicBaseUrl, fileUrls };
}

/** Memoised across invocations of a warm function instance. */
export function getConfig(): Config {
  if (!cached) cached = loadConfig();
  return cached;
}

/** Test seam; production code never calls this. */
export function resetConfigForTests(): void {
  cached = null;
}
