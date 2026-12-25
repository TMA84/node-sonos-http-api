import { describe, it, expect } from 'vitest';
import { encodeSegment, buildPath, apiOrigin } from '../static/js/console.js';

describe('API console addresses', () => {
  it('escapes everything that would break the path', () => {
    expect(buildPath('/{room}/say/{text}', { room: 'Küche & Bad', text: 'Essen/fertig?' }))
      .toBe('/K%C3%BCche%20%26%20Bad/say/Essen%2Ffertig%3F');
  });

  it('keeps ":" and "+", which the server reads without decoding', () => {
    expect(encodeSegment('spotify:track:abc')).toBe('spotify:track:abc');
    expect(encodeSegment('+5')).toBe('+5');
  });

  it('shows missing values as placeholders', () => {
    expect(buildPath('/{room}/volume/{level}', { room: 'Bad' })).toBe('/Bad/volume/{level}');
  });

  it('points to the add-on port instead of the Ingress address', () => {
    const at = (url) => apiOrigin(new URL(url));
    expect(at('http://192.0.2.5:5006/docs/')).toBe('http://192.0.2.5:5006');
    expect(at('http://ha.local:8123/api/hassio_ingress/abc/docs/')).toBe('http://ha.local:5005');
    expect(at('https://x.ui.nabu.casa/api/hassio_ingress/abc/docs/')).toBe('http://homeassistant.local:5005');
  });
});
