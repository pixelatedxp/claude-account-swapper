import test from 'node:test';
import assert from 'node:assert/strict';
import { isClaudeCookie, cookieSetDetails, replaceCookies, clearClaudeCookies } from '../src/session.js';
import { getVaultKey, seal, unseal } from '../src/vault.js';

const cookie = (name = 'session', value = 'test') => ({
  domain: '.claude.ai', name, value, path: '/', secure: true, httpOnly: true,
  sameSite: 'lax', hostOnly: false, session: true
});

function fakeApi(initial, failName) {
  let items = structuredClone(initial);
  return {
    getAll: async () => structuredClone(items),
    remove: async ({ name }) => { items = items.filter(c => c.name !== name); return { name }; },
    set: async details => {
      if (details.name === failName) return null;
      items.push({ ...details, domain: details.domain || 'claude.ai', session: true });
      return details;
    },
    items: () => items
  };
}

test('cookie scope excludes unrelated and partitioned cookies', () => {
  assert.equal(isClaudeCookie(cookie()), true);
  assert.equal(isClaudeCookie({ ...cookie(), domain: '.evilclaude.ai' }), false);
  assert.equal(isClaudeCookie({ ...cookie(), partitionKey: {} }), false);
  assert.throws(() => cookieSetDetails({ ...cookie(), domain: '.example.com' }));
});
test('cookie attributes are preserved', () => {
  const details = cookieSetDetails(cookie());
  assert.equal(details.url, 'https://claude.ai/');
  assert.equal(details.httpOnly, true);
  assert.equal(details.domain, '.claude.ai');
  assert.equal('domain' in cookieSetDetails({ ...cookie(), hostOnly: true }), false);
});
test('switch replaces cookies', async () => {
  const api = fakeApi([cookie('old')]);
  await replaceCookies(api, [cookie('new')]);
  assert.deepEqual(api.items().map(c => c.name), ['new']);
});
test('starting another sign-in clears only supported Claude cookies', async () => {
  const unrelated = { ...cookie('other'), domain: '.example.com' };
  const api = fakeApi([cookie('old'), unrelated]);
  await clearClaudeCookies(api);
  assert.deepEqual(api.items().map(c => c.name), ['other']);
});
test('failed installation restores the previous session', async () => {
  const api = fakeApi([cookie('old')], 'bad');
  await assert.rejects(replaceCookies(api, [cookie('new'), cookie('bad')]));
  assert.deepEqual(api.items().map(c => c.name), ['old']);
});
test('expired snapshots leave current session alone', async () => {
  const api = fakeApi([cookie('old')]);
  await assert.rejects(replaceCookies(api, [{ ...cookie(), session: false, expirationDate: 1 }]));
  assert.equal(api.items()[0].name, 'old');
});
test('expired auxiliary cookies do not reject an otherwise usable snapshot', async () => {
  const api = fakeApi([cookie('old')]);
  await replaceCookies(api, [cookie('login'), { ...cookie('preference'), session: false, expirationDate: 1 }]);
  assert.deepEqual(api.items().map(c => c.name), ['login']);
});
test('vault encrypts and decrypts snapshots', async () => {
  let state = {};
  const storage = { get: async () => state, set: async v => { state = { ...state, ...v }; } };
  const key = await getVaultKey(storage);
  const sealed = await seal(key, [cookie()]);
  assert.equal(JSON.stringify(sealed).includes('test'), false);
  assert.deepEqual(await unseal(await getVaultKey(storage), sealed), [cookie()]);
});
