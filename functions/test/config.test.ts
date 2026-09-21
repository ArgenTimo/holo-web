import { describe, expect, it } from 'vitest';

import { MissingConfigError, loadConfig } from '../src/lib/config';
import { InvalidPublicBaseUrlError } from '../src/lib/file-url-strategy';

describe('loadConfig', () => {
  it('builds a file URL strategy from PUBLIC_BASE_URL', () => {
    const config = loadConfig({ PUBLIC_BASE_URL: 'http://192.168.1.20:5000' });

    expect(config.publicBaseUrl).toBe('http://192.168.1.20:5000');
    expect(config.fileUrls.urlForPublishedFile('published/models/m/v1/model.glb')).toBe(
      'http://192.168.1.20:5000/api/v1/files/models/m/v1/model.glb',
    );
  });

  it.each([{}, { PUBLIC_BASE_URL: '' }])('refuses to start without it (%j)', (env) => {
    expect(() => loadConfig(env)).toThrow(MissingConfigError);
  });

  // Starting successfully on a localhost base URL would mean the operator
  // publishes, the catalog looks correct, and every link is dead on the phone.
  it('refuses to start on a base URL the phone cannot resolve', () => {
    expect(() => loadConfig({ PUBLIC_BASE_URL: 'http://localhost:5000' })).toThrow(
      InvalidPublicBaseUrlError,
    );
  });
});
