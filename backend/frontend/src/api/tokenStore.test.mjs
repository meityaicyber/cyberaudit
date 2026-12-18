import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearAuthMemory,
  getAccessToken,
  getCsrfToken,
  readCookieValue,
  setAccessToken,
  setCsrfToken,
} from './tokenStore.js';

test('tokenStore keeps access and CSRF tokens in memory only without persisting to localStorage', () => {
  const storageWrites = [];
  const removedKeys = [];
  globalThis.window = {
    localStorage: {
      setItem(k, v) { storageWrites.push([k, v]); },
      removeItem(k) { removedKeys.push(k); },
    },
  };
  try {
    setAccessToken('header.payload.signature');
    setCsrfToken('csrf-token-value');

    assert.equal(getAccessToken(), 'header.payload.signature');
    assert.equal(getCsrfToken(), 'csrf-token-value');
    assert.equal(storageWrites.length, 0);

    clearAuthMemory();
    assert.equal(getAccessToken(), null);
    assert.equal(getCsrfToken(), null);
    assert.deepEqual(removedKeys, ['access_token', 'refresh_token', 'user']);
  } finally {
    delete globalThis.window;
  }
});

test('readCookieValue parses cookies safely even with malformed percent-encoding', () => {
  assert.equal(readCookieValue('foo=1; ca_csrf_token=abc%20123; bar=2', 'ca_csrf_token'), 'abc 123');
  assert.equal(readCookieValue('ca_csrf_token=%E0%A4%A', 'ca_csrf_token'), '%E0%A4%A');
  assert.equal(readCookieValue('other=val', 'ca_csrf_token'), null);
  assert.equal(readCookieValue('', 'ca_csrf_token'), null);
});
