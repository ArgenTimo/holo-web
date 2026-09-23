/**
 * Values injected at build time from the repository root `.env` (08 §8.2).
 */

import { resolveOutputFormats, type RuntimeFormat } from '@holo/shared';

/**
 * The address the phone must use. Shown in the header with a copy button so the
 * operator can always see what the phone will see (06 §6.4).
 */
export const PUBLIC_BASE_URL: string = __PUBLIC_BASE_URL__;

/** With USDZ switched off unless the build was given the flag (decision 0022). */
export const OUTPUT_FORMATS: RuntimeFormat[] = resolveOutputFormats({
  OUTPUT_FORMATS: __OUTPUT_FORMATS__,
  HOLO_ENABLE_UNVERIFIED_USDZ: __HOLO_ENABLE_UNVERIFIED_USDZ__,
}).formats;

/**
 * True when `PUBLIC_BASE_URL` is set to something the phone cannot resolve.
 *
 * The dev script refuses to start in that case, but a build made before `.env`
 * was filled in would otherwise show the operator a working UI and an address
 * that is dead on the device.
 */
export const publicBaseUrlIsUnreachable =
  PUBLIC_BASE_URL === '' || /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(PUBLIC_BASE_URL);
