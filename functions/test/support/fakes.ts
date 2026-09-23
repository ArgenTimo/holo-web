/**
 * Small in-memory stand-ins for the collaborators the API reads through.
 *
 * Real state and a switchable failure mode, rather than a mock asserting call
 * sequences: the tests then describe behaviour the phone can observe.
 */

import type { CatalogVersionSource } from '../../src/lib/catalog-version';

export class FakeCatalogVersion implements CatalogVersionSource {
  private failure: Error | null = null;

  constructor(private version = 0) {}

  async currentVersion(): Promise<number> {
    if (this.failure) throw this.failure;
    return this.version;
  }

  set(version: number): void {
    this.version = version;
  }

  /** Makes the next read fail, the way a stopped Firestore emulator would. */
  failWith(error: Error): void {
    this.failure = error;
  }
}
