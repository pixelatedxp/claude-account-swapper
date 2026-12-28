const el = id => document.getElementById(id);
let busy = false;
let profile = null;
let editing = null;
let openMenu = null;
let pendingSignIn = false;
let refreshQueued = false;

function updateLoading() {
  el('progress').hidden = !busy && !pendingSignIn;
  el('pending').hidden = !pendingSignIn;
}

async function request(type, fields = {}) {
  const result = await chrome.runtime.sendMessage({ type, ...fields });
  if (!result?.ok) throw new Error(result?.error || 'Could not complete the action.');
  return result;
}

function notice(message = '') {
  el('status').textContent = message;
  el('status').hidden = !message;
}

async function run(action) {
  if (busy) return;
  busy = true;
  notice();
  updateLoading();
  document.body.classList.add('working');
  try { await action(); }
  catch (error) { notice(error.message); }
  finally {
    busy = false;
    updateLoading();
    document.body.classList.remove('working');
    if (refreshQueued) { refreshQueued = false; refreshFromStorage(); }
  }
}

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = text;
  return item;
}

function identity(account) {
  const avatar = node('div', 'avatar');
  if (account.avatar) {
    const img = node('img');
    img.src = account.avatar;
    img.alt = '';
    avatar.append(img);
  } else avatar.textContent = account.name.slice(0, 2).toUpperCase();
  const details = node('div', 'details');
  const title = node('div', 'account-title');
  title.append(node('span', 'name', account.name));
  const badge = node('span', 'plan', account.plan || 'Unknown');
  badge.title = account.plan ? 'Claude plan' : 'Plan will update when this account is verified';
  title.append(badge);
  details.append(title, node('div', 'email', account.email));
  if (account.claudeName && account.claudeName !== account.name) {
    details.append(node('div', 'sub', `Claude · ${account.claudeName}`));
  }
  return [avatar, details];
}

function closeEditor() {
  editing = null;
  profile = null;
  el('editor').hidden = true;
  el('form').reset();
}

function closeMenu() {
  openMenu?.remove();
  openMenu = null;
}

function editAccount(account, row, main, more) {
  closeMenu();
  const [avatar, details] = identity(account);
  const input = node('input', 'inline-name');
  input.value = account.name;
  input.maxLength = 80;
  input.setAttribute('aria-label', 'Display name');
  details.replaceChildren(input, node('div', 'email', account.email));
  const cancel = () => row.replaceChildren(main, more);
  const save = node('button', 'icon-button inline-save', '✓');
  save.title = 'Save name';
  const dismiss = node('button', 'icon-button', '×');
  dismiss.title = 'Cancel rename';
  const submit = () => {
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    run(async () => render(await request('rename', { id: account.id, name })));
  };
  save.onclick = submit;
  dismiss.onclick = cancel;
  input.onkeydown = event => {
    if (event.key === 'Enter') { event.preventDefault(); submit(); }
    if (event.key === 'Escape') { event.stopPropagation(); cancel(); }
  };
  row.replaceChildren(avatar, details, save, dismiss);
  input.focus();
  input.select();
}

function showEditor(account, isNew) {
  el('preview').replaceChildren(...identity(account));
  el('name').value = account.name;
  el('continueLabel').hidden = !isNew;
  el('editor').hidden = false;
  el('name').focus();
  el('name').select();
}

function render({ accounts, lastSelected }) {
  closeMenu();
  const list = el('accounts');
  list.replaceChildren();
  if (!accounts.length) list.append(node('div', 'empty', 'Add your first Claude account to get started.'));
  for (const account of accounts) {
    const row = node('div', 'account' + (lastSelected === account.id ? ' selected' : ''));
    const main = node('button', 'account-main');
    main.title = `Switch to ${account.name}`;
    main.append(...identity(account));
    if (lastSelected === account.id) main.append(node('span', 'dot'));
    main.onclick = () => run(async () => {
      closeEditor();
      render(await request('switch', { id: account.id }));
    });
    const more = node('button', 'icon-button more', '⋯');
    more.title = 'Account options';
    more.setAttribute('aria-label', `Options for ${account.name}`);
    more.onclick = event => {
      event.stopPropagation();
      const alreadyOpen = openMenu?.parentElement === row;
      closeMenu();
      if (alreadyOpen) return;
      const menu = node('div', 'menu');
      menu.addEventListener('click', event => event.stopPropagation());
      const rename = node('button', '', 'Rename');
      rename.onclick = () => editAccount(account, row, main, more);
      const remove = node('button', 'danger', 'Remove');
      remove.onclick = () => {
        if (remove.textContent !== 'Confirm removal') { remove.textContent = 'Confirm removal'; return; }
        run(async () => { render(await request('remove', { id: account.id })); closeEditor(); });
      };
      menu.append(rename, remove);
      row.append(menu);
      openMenu = menu;
    };
    row.append(main, more);
    list.append(row);
  }
}

el('add').onclick = () => run(async () => {
  closeMenu();
  closeEditor();
  if (!el('setup').hidden) { el('setup').hidden = true; return; }
  const result = await request('signIn');
  if (result.needsAccess) {
    render(result);
    el('saveCurrent').hidden = result.currentSaved;
    el('setupDescription').textContent = result.currentSaved
      ? 'This Claude account is already saved. Set up a separate sign-in to add another.'
      : 'Save the current Claude session, or set up a separate sign-in window.';
    el('setup').hidden = false;
  }
});
el('saveCurrent').onclick = () => run(async () => {
  const result = await request('profile');
  if (result.alreadySaved) {
    render(result);
    el('saveCurrent').hidden = true;
    el('setupDescription').textContent = 'This Claude account is already saved. Set up a separate sign-in to add another.';
    return;
  }
  profile = result.profile;
  el('setup').hidden = true;
  showEditor(profile, true);
});
el('settings').onclick = () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });

el('cancel').onclick = closeEditor;
el('form').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const name = el('name').value.trim();
    if (!name) return;
    const result = editing
      ? await request('rename', { id: editing, name })
      : await request('save', { name, email: profile.email, addAnother: el('continue').checked });
    closeEditor();
    render(result);
  });
};
document.addEventListener('click', closeMenu);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { closeMenu(); closeEditor(); }
});
async function refreshFromStorage() {
  if (busy) { refreshQueued = true; return; }
  await run(async () => {
    const state = await chrome.storage.local.get('pendingSignIn');
    pendingSignIn = !!state.pendingSignIn;
    render(await request('list'));
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if ('pendingSignIn' in changes) {
    pendingSignIn = !!changes.pendingSignIn.newValue;
    updateLoading();
  }
  if ('accounts' in changes || 'lastSelected' in changes) refreshFromStorage();
});
refreshFromStorage();
