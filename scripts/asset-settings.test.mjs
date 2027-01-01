import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSettings } from './asset-settings.mjs';

test('atlas spacing defaults to zero and accepts only integers within each limit', () => {
  function validate(options) {
    const group = { enabled: true, excluded: [], format: 'png', quality: 100, ...options };
    return validateSettings({ atlases: { decor: group }, sounds: {} }).atlases.decor;
  }

  for (const [key, limit] of Object.entries({ padding: 32, border: 32, extrude: 8 })) {
    assert.equal(validate({})[key], 0);
    for (let value = 0; value <= limit; value++) {
      assert.equal(validate({ [key]: value })[key], value);
    }
    for (const value of [-1, limit + 1, 0.5, '1']) {
      assert.throws(() => validate({ [key]: value }), /asset-settings\.json/, key);
    }
  }
});
