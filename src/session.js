// Restrict every cookie operation to the Claude origin.
export function isClaudeCookie(cookie) {
  return typeof cookie.domain === 'string' &&
    ['claude.ai', '.claude.ai'].includes(cookie.domain.toLowerCase()) &&
    typeof cookie.name === 'string' && typeof cookie.value === 'string' &&
    typeof cookie.path === 'string' && cookie.path.startsWith('/') && !cookie.partitionKey;
}

export function cookieUrl(cookie) {
  if (!isClaudeCookie(cookie)) throw new Error('Unsupported cookie scope.');
  const url = new URL('https://claude.ai');
  url.pathname = cookie.path;
  return url.href;
}

export function cookieSetDetails(cookie) {
  const details = {
    url: cookieUrl(cookie), name: cookie.name, value: cookie.value,
    path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite
  };
  if (!cookie.hostOnly) details.domain = cookie.domain;
  if (!cookie.session && Number.isFinite(cookie.expirationDate)) details.expirationDate = cookie.expirationDate;
  return details;
}

export async function replaceCookies(api, next) {
  if (!Array.isArray(next) || !next.length || !next.every(isClaudeCookie)) throw new Error('Invalid saved session.');
  // Analytics and preference cookies can expire while the login remains valid.
  const usable = next.filter(c => c.session || !Number.isFinite(c.expirationDate) || c.expirationDate > Date.now() / 1000);
  if (!usable.length) throw new Error('Saved session has expired.');
  const current = (await api.getAll({ domain: 'claude.ai' })).filter(isClaudeCookie);
  const clear = async () => {
    const cookies = (await api.getAll({ domain: 'claude.ai' })).filter(isClaudeCookie);
    for (const cookie of cookies) {
      const result = await api.remove({ url: cookieUrl(cookie), name: cookie.name });
      if (!result) throw new Error('Could not remove a Claude cookie.');
    }
  };
  const install = async cookies => {
    for (const cookie of cookies) {
      if (!cookie.session && cookie.expirationDate <= Date.now() / 1000) throw new Error('Saved session has expired.');
      if (!await api.set(cookieSetDetails(cookie))) throw new Error('Could not restore a Claude cookie.');
    }
  };
  try {
    await clear();
    await install(usable);
  } catch (error) {
    try { await clear(); await install(current); }
    catch { throw new Error('Switch failed and the previous session could not be restored. Sign in again.'); }
    throw error;
  }
}

// Used only after the current session has been saved locally.
export async function clearClaudeCookies(api) {
  const current = (await api.getAll({ domain: 'claude.ai' })).filter(isClaudeCookie);
  try {
    for (const cookie of current) {
      if (!await api.remove({ url: cookieUrl(cookie), name: cookie.name })) throw new Error('Cookie removal failed.');
    }
  } catch (error) {
    await replaceCookies(api, current);
    throw error;
  }
}
