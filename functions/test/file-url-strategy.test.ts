import { describe, expect, it } from 'vitest';

import {
  InvalidPublicBaseUrlError,
  InvalidPublishedPathError,
  ProxyFileUrlStrategy,
  parsePublishedPath,
  publishedPathFor,
} from '../src/lib/file-url-strategy';

const LAN_BASE = 'http://192.168.1.20:5000';

describe('ProxyFileUrlStrategy', () => {
  it('builds every URL from PUBLIC_BASE_URL', () => {
    const strategy = new ProxyFileUrlStrategy(LAN_BASE);

    expect(strategy.urlForPublishedFile('published/models/mdl_iris/v3/model.glb')).toBe(
      'http://192.168.1.20:5000/api/v1/files/models/mdl_iris/v3/model.glb',
    );
    expect(
      strategy.urlForPublishedFile('published/animations/anim_sit/v2/animation.glb'),
    ).toBe('http://192.168.1.20:5000/api/v1/files/animations/anim_sit/v2/animation.glb');
  });

  it('tolerates a trailing slash in PUBLIC_BASE_URL', () => {
    const strategy = new ProxyFileUrlStrategy('http://192.168.1.20:5000/');

    expect(strategy.urlForPublishedFile('published/models/m/v1/model.glb')).toBe(
      'http://192.168.1.20:5000/api/v1/files/models/m/v1/model.glb',
    );
  });

  // 00 rule 3. A localhost base URL yields a catalog that looks valid and is
  // completely dead on the phone, so it has to fail at construction.
  it.each(['http://localhost:5000', 'http://127.0.0.1:5000', 'http://0.0.0.0:5000'])(
    'refuses the unreachable base URL %s',
    (baseUrl) => {
      expect(() => new ProxyFileUrlStrategy(baseUrl)).toThrow(InvalidPublicBaseUrlError);
    },
  );

  it('refuses a base URL that is not a URL at all', () => {
    expect(() => new ProxyFileUrlStrategy('192.168.1.20:5000')).toThrow(
      InvalidPublicBaseUrlError,
    );
  });

  // A draft path reaching the strategy means a draft file is about to be handed
  // to the phone. Throwing is the only safe answer.
  it('refuses to build a URL for a draft path', () => {
    const strategy = new ProxyFileUrlStrategy(LAN_BASE);

    expect(() =>
      strategy.urlForPublishedFile('drafts/models/mdl_iris/up_2/model.glb'),
    ).toThrow(InvalidPublishedPathError);
  });
});

describe('published path parsing', () => {
  it('round-trips a location through the path', () => {
    const location = {
      kind: 'models' as const,
      entityId: 'mdl_iris',
      version: 3,
      filename: 'thumbnail.png',
    };

    expect(parsePublishedPath(publishedPathFor(location))).toEqual(location);
  });

  it.each([
    'drafts/models/mdl/up_1/model.glb',
    'published/rigs/rig_x/v1/rig.json',
    'published/models/mdl/3/model.glb',
    'published/models/mdl/v3/nested/model.glb',
  ])('rejects %s', (path) => {
    expect(parsePublishedPath(path)).toBeNull();
  });
});
