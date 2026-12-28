import { isClaudeCookie, replaceCookies, clearClaudeCookies } from './session.js';
import { getVaultKey, seal, unseal } from './vault.js';
import { readClaudeProfile } from './profile.js';

const storage = chrome.storage.local;
const ready = storage.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
let queue = Promise.resolve();

async function readAccounts() {
  const { accounts = [], lastSelected = null } = await storage.get(['accounts', 'lastSelected']);
  return { accounts, lastSelected };
}

function publicAccounts(accounts) {
  return accounts.map(({ id, name, claudeName, email, avatar, plan }) => ({ id, name, claudeName, email, avatar, plan }));
}

async function openClaude() {
  return chrome.tabs.create({ url: 'https://claude.ai/' });
}

async function refreshClaude() {
  const tabs = (await chrome.tabs.query({ url: 'https://claude.ai/*' })).filter(tab => !tab.incognito);
  tabs.sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (!tabs.length) return openClaude();
  const tab = tabs[0];
  // Subscribe before reloading so verification cannot inspect the old page.
  let listener;
  let timer;
  const loaded = new Promise(resolve => {
    listener = (id, change) => { if (id === tab.id && change.status === 'complete') resolve(true); };
    chrome.tabs.onUpdated.addListener(listener);
    timer = setTimeout(() => resolve(false), 30000);
  });
  try {
    await chrome.tabs.reload(tab.id);
    if (!await loaded) throw new Error('Claude did not finish loading. Check the open tab.');
  } finally {
    clearTimeout(timer);
    chrome.tabs.onUpdated.removeListener(listener);
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  return tab;
}

async function saveProfile(profile, cookies, displayName = profile.name) {
  const { accounts } = await readAccounts();
  const existing = accounts.find(a => a.email === profile.email);
  const key = await getVaultKey(storage);
  const avatar = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(profile.avatar) ? profile.avatar : existing?.avatar || '';
  const entry = { id: existing?.id ?? crypto.randomUUID(), name: existing?.name || displayName.trim().slice(0, 80) || profile.name,
    claudeName: profile.name, email: profile.email, avatar, plan: profile.plan || existing?.plan || '', snapshot: await seal(key, cookies), savedAt: Date.now() };
  const updated = [...accounts.filter(a => a.id !== entry.id), entry];
  await storage.set({ accounts: updated });
  return updated;
}

async function startSignIn() {
  if (!await chrome.extension.isAllowedIncognitoAccess()) throw new Error('Enable private-window access for this extension to add an account in a separate session.');
  const windows = await chrome.windows.getAll();
  if (windows.some(w => w.incognito)) throw new Error('Close existing private windows first. Chrome shares their login state.');
  const win = await chrome.windows.create({ incognito: true, type: 'popup', url: 'https://claude.ai/', width: 1000, height: 760 });
  const tab = win.tabs?.[0] || (await chrome.tabs.query({ windowId: win.id }))[0];
  await storage.set({ pendingSignIn: { windowId: win.id, tabId: tab.id } });
  await chrome.alarms.create('checkSignIn', { periodInMinutes: 1 });
  scheduleSignInCheck();
}

async function finishSignIn() {
  await ready;
  const { pendingSignIn: pending } = await storage.get('pendingSignIn');
  if (!pending) { await chrome.alarms.clear('checkSignIn'); return; }
  let tab;
  try { tab = await chrome.tabs.get(pending.tabId); }
  catch { await storage.remove('pendingSignIn'); await chrome.alarms.clear('checkSignIn'); return; }
  if (tab.status !== 'complete' || !tab.url?.startsWith('https://claude.ai/')) return;
  let profile;
  try { profile = await detectProfile(tab.id, false); } catch { return; }
  if (!profile?.email) return;
  const stores = await chrome.cookies.getAllCookieStores();
  const store = stores.find(s => s.tabIds.includes(tab.id));
  if (!store) return;
  const cookies = (await chrome.cookies.getAll({ domain: 'claude.ai', storeId: store.id })).filter(isClaudeCookie);
  if (!cookies.length) return;
  await saveProfile(profile, cookies);
  await storage.remove('pendingSignIn');
  await chrome.alarms.clear('checkSignIn');
  // Preserve any other tabs the user may have opened in this window.
  const tabs = await chrome.tabs.query({ windowId: pending.windowId });
  if (tabs.length === 1 && tabs[0].id === tab.id) await chrome.windows.remove(pending.windowId);
  else await chrome.tabs.remove(tab.id);
  try { await chrome.notifications.create({ type: 'basic', title: 'Claude Account Swapper', message: 'Account saved locally.', iconUrl: chrome.runtime.getURL('src/logo.png') }); } catch { /* Optional notification. */ }
}

function scheduleSignInCheck() {
  const task = queue.then(finishSignIn);
  queue = task.catch(() => {});
}
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.status === 'complete' || change.url) scheduleSignInCheck();
});
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'checkSignIn') scheduleSignInCheck(); });
chrome.tabs.onRemoved.addListener(() => scheduleSignInCheck());

async function detectProfile(tabId, captureAvatar = true) {
  const results = await chrome.scripting.executeScript({ target: { tabId }, func: readClaudeProfile });
  const profile = results[0]?.result || null;
  if (!profile) return null;
  const rect = profile.avatarRect;
  delete profile.avatarRect;
  if (captureAvatar && !profile.avatar && rect?.width && rect?.height) {
    // Chrome may block canvas access to a cross-origin avatar. Crop the visible
    // avatar locally when the user has granted active-tab capture access.
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.active) {
        const screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
        if (active?.id !== tabId) return profile;
        const bitmap = await createImageBitmap(await (await fetch(screenshot)).blob());
        try {
          const sx = bitmap.width / rect.viewportWidth;
          const sy = bitmap.height / rect.viewportHeight;
          const canvas = new OffscreenCanvas(96, 96);
          canvas.getContext('2d').drawImage(bitmap, rect.x * sx, rect.y * sy, rect.width * sx, rect.height * sy, 0, 0, 96, 96);
          const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })).arrayBuffer());
          profile.avatar = 'data:image/webp;base64,' + btoa(String.fromCharCode(...bytes));
        } finally { bitmap.close(); }
      }
    } catch { /* Capture may be unavailable. The UI can use initials. */ }
  }
  return profile;
}

async function activeClaudeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || new URL(tab.url).origin !== 'https://claude.ai') throw new Error('Open the signed-in Claude tab first.');
  return tab;
}

const swapFailure = 'Swap failed. Cookie may have expired. Please log in again and add the account.';
async function notifySwapFailure() {
  try {
    await chrome.notifications.create({ type: 'basic', title: 'Claude Account Swapper', message: swapFailure,
      iconUrl: chrome.runtime.getURL('src/logo.png') });
  } catch { /* The popup also reports the failure if notifications are unavailable. */ }
}

async function verifyAfterLoad(tabId, email) {
  for (let attempt = 0; attempt < 12; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!tab.url?.startsWith('https://claude.ai/')) continue;
      if (tab.status !== 'complete') continue;
      const profile = await detectProfile(tabId, false);
      if (profile?.email === email) return profile;
      // Claude may briefly render the previous identity while hydrating.
      // Keep waiting for the requested identity instead of declaring expiry.
    } catch { /* The tab may still be navigating. */ }
  }
  return false;
}

async function handle(message) {
  await ready;
  const { accounts, lastSelected } = await readAccounts();
  switch (message.type) {
    case 'list': {
      // Fill in older entries for the currently signed-in account when possible.
      if (accounts.some(a => !a.plan)) {
        try {
          const tab = await activeClaudeTab();
          if (!tab.incognito) {
            const profile = await detectProfile(tab.id, false);
            const match = accounts.find(a => a.email === profile?.email);
            if (match && profile.plan && match.plan !== profile.plan) {
              match.plan = profile.plan;
              await storage.set({ accounts });
            }
          }
        } catch { /* The active tab may not be Claude. */ }
      }
      return { accounts: publicAccounts(accounts), lastSelected };
    }
    case 'signIn':
      if (!await chrome.extension.isAllowedIncognitoAccess()) {
        let currentSaved = false;
        try {
          const tab = await activeClaudeTab();
          const profile = !tab.incognito && await detectProfile(tab.id, false);
          const match = accounts.find(a => a.email === profile?.email);
          currentSaved = !!match;
          if (match && profile.plan && match.plan !== profile.plan) {
            match.plan = profile.plan;
            await storage.set({ accounts });
          }
        } catch { /* A signed-in Claude tab may not be open. */ }
        return { needsAccess: true, currentSaved, accounts: publicAccounts(accounts), lastSelected };
      }
      await startSignIn();
      return {};
    case 'profile': {
      const tab = await activeClaudeTab();
      const profile = await detectProfile(tab.id);
      if (!profile) throw new Error('Could not read the Claude profile. Open your account menu and try again.');
      const existing = accounts.find(a => a.email === profile.email);
      if (existing && profile.plan && existing.plan !== profile.plan) {
        existing.plan = profile.plan;
        await storage.set({ accounts });
      }
      return { profile, alreadySaved: !!existing, accounts: publicAccounts(accounts), lastSelected };
    }
    case 'rename': {
      const name = String(message.name ?? '').trim().slice(0, 80);
      if (!name || !accounts.some(a => a.id === message.id)) throw new Error('Enter a name for an existing account.');
      const updated = accounts.map(a => a.id === message.id ? { ...a, name } : a);
      await storage.set({ accounts: updated });
      return { accounts: publicAccounts(updated), lastSelected };
    }
    case 'open':
      await chrome.tabs.create({ url: 'https://claude.ai/' });
      return {};
    case 'save': {
      const tab = await activeClaudeTab();
      const profile = await detectProfile(tab.id);
      if (!profile || profile.email !== message.email?.toLowerCase()) throw new Error('Could not confirm the Claude profile. Detect it again before saving.');
      const name = String(message.name ?? '').trim().slice(0, 80);
      const email = String(message.email ?? '').trim().toLowerCase().slice(0, 254);
      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a name and valid email.');
      const avatar = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(profile.avatar) ? profile.avatar : '';
      const all = await chrome.cookies.getAll({ domain: 'claude.ai' });
      const cookies = all.filter(isClaudeCookie);
      if (!cookies.length) throw new Error('No supported Claude cookies found. Sign in first.');
      const existing = accounts.find(a => a.email === email);
      const key = await getVaultKey(storage);
      const entry = { id: existing?.id ?? crypto.randomUUID(), name, claudeName: profile.name, email, avatar, plan: profile.plan || existing?.plan || '', snapshot: await seal(key, cookies), savedAt: Date.now() };
      const updated = [...accounts.filter(a => a.id !== entry.id), entry];
      await storage.set({ accounts: updated, lastSelected: entry.id });
      if (message.addAnother === true) {
        try {
          await clearClaudeCookies(chrome.cookies);
          await storage.set({ lastSelected: null });
          await openClaude();
        } catch {
          throw new Error('Session saved, but starting another sign-in failed. Check Claude before continuing.');
        }
        return { accounts: publicAccounts(updated), lastSelected: null };
      }
      return { accounts: publicAccounts(updated), lastSelected: entry.id };
    }
    case 'switch': {
      try {
      const account = accounts.find(a => a.id === message.id);
      if (!account) throw new Error('Account not found.');
      const key = await getVaultKey(storage);
      let cookies;
      try { cookies = await unseal(key, account.snapshot); }
      catch { throw new Error('Could not unlock this session. Sign in and save it again.'); }
      await replaceCookies(chrome.cookies, cookies);
      const tab = await refreshClaude();
      const profile = await verifyAfterLoad(tab.id, account.email);
      if (!profile) throw new Error('Claude’s account could not be verified. Check the open tab before trying again.');
      const currentCookies = (await chrome.cookies.getAll({ domain: 'claude.ai' })).filter(isClaudeCookie);
      const snapshot = currentCookies.length ? await seal(key, currentCookies) : account.snapshot;
      const updated = accounts.map(a => a.id === account.id ? { ...a, snapshot, plan: profile.plan || a.plan || '' } : a);
      await storage.set({ accounts: updated, lastSelected: account.id });
      return { accounts: publicAccounts(updated), lastSelected: account.id };
      } catch (error) {
        await storage.set({ lastSelected: null });
        if (error.message === 'Saved session has expired.') {
          await notifySwapFailure();
          throw new Error(swapFailure);
        }
        if (error.message === 'Claude did not finish loading. Check the open tab.' ||
            error.message === 'Claude’s account could not be verified. Check the open tab before trying again.') throw error;
        throw new Error('Could not restore the saved session. Please try again.');
      }
    }
    case 'remove': {
      const updated = accounts.filter(a => a.id !== message.id);
      const selected = lastSelected === message.id ? null : lastSelected;
      await storage.set({ accounts: updated, lastSelected: selected });
      if (!updated.length) await storage.remove('vaultKey');
      return { accounts: publicAccounts(updated), lastSelected: selected };
    }
    default: throw new Error('Unknown action.');
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('src/popup.html')) return false;
  const task = queue.then(() => handle(message));
  queue = task.catch(() => {});
  task.then(result => respond({ ok: true, ...result }), error => {
    const safe = ['Open the signed-in Claude tab before saving.', 'Enter a name and valid email.',
      'Enable private-window access for this extension to add an account in a separate session.',
      'Close existing private windows first. Chrome shares their login state.',
      'Claude did not finish loading. Check the open tab.',
      'Claude’s account could not be verified. Check the open tab before trying again.',
      'Could not restore the saved session. Please try again.',
      'Open the signed-in Claude tab first.', 'Could not read the Claude profile. Open your account menu and try again.',
      'Could not confirm the Claude profile. Detect it again before saving.', 'Enter a name for an existing account.', swapFailure,
      'No supported Claude cookies found. Sign in first.', 'Account not found.', 'Saved session has expired.',
      'Could not unlock this session. Sign in and save it again.',
      'Session saved, but starting another sign-in failed. Check Claude before continuing.',
      'Switch failed and the previous session could not be restored. Sign in again.'];
    respond({ ok: false, error: safe.includes(error.message) ? error.message : 'Operation failed. Check the Claude tab and try again.' });
  });
  return true;
});
