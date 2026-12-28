const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function getVaultKey(storage) {
  const { vaultKey } = await storage.get('vaultKey');
  if (vaultKey) return crypto.subtle.importKey('jwk', vaultKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  await storage.set({ vaultKey: await crypto.subtle.exportKey('jwk', key) });
  return key;
}

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(value)));
  return { iv: Array.from(iv), data: Array.from(new Uint8Array(data)) };
}

export async function unseal(key, value) {
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(value.iv) }, key, new Uint8Array(value.data));
  return JSON.parse(decoder.decode(data));
}
