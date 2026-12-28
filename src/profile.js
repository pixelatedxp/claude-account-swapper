// Runs in the Claude tab. Read only the account menu and its trigger.
export async function readClaudeProfile() {
  const visible = el => !!el && !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const trigger = [...document.querySelectorAll('button, [role="button"]')].find(el => {
    if (!visible(el)) return false;
    const hint = [el.getAttribute('aria-label'), el.getAttribute('data-testid'), el.getAttribute('title')].join(' ');
    return /(?:account|profile|user)[\s_-]*(?:menu|button|switcher)|(?:menu|button)[\s_-]*(?:account|profile|user)/i.test(hint);
  }) || [...document.querySelectorAll('aside button, nav button, aside [role="button"], nav [role="button"], button[aria-haspopup="menu"]')].find(el =>
    visible(el) && (el.querySelector('[data-avatar], [data-slot="avatar"], [class*="rounded-full"], img[alt*="avatar" i], img[alt*="profile" i]')));
  const findMenu = () => [...document.querySelectorAll('[role="menu"], [data-radix-menu-content], [data-radix-popper-content-wrapper]')].find(el => visible(el) && /[^\s@]+@[^\s@]+\.[^\s@]+/.test(el.innerText || ''));
  let menu = findMenu();
  let opened = false;
  if (!menu && trigger && trigger.getAttribute('aria-expanded') !== 'true') {
    // Radix menu triggers listen for pointerdown, including on Claude's sidebar.
    trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }));
    trigger.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerType: 'mouse', isPrimary: true }));
    opened = true;
    await new Promise(resolve => setTimeout(resolve, 350));
    menu = findMenu();
    if (!menu && trigger.getAttribute('aria-expanded') !== 'true') {
      trigger.click();
      await new Promise(resolve => setTimeout(resolve, 250));
      menu = findMenu();
    }
  }
  try {
    const scope = menu || trigger;
    if (!scope) return null;
    const lines = (scope.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
    const email = (lines.join(' ').match(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/) || [])[0];
    if (!email) return null;
    const emailLine = lines.findIndex(line => line.includes(email));
    const triggerLines = (trigger?.innerText || '').split('\n').map(s => s.split('·')[0].trim());
    const planPattern = /^(?:Claude\s+)?(Free|Pro|Max|Ultra|Team|Enterprise)(?:\s+plan|\s+\d+x)?$/i;
    const planNodes = trigger ? [...trigger.querySelectorAll('*')].filter(el => visible(el) && !el.children.length) : [];
    const explicitPlan = planNodes.map(el => (el.innerText || '').trim()).find(text => planPattern.test(text));
    const planMatch = explicitPlan?.match(planPattern) || (trigger?.innerText || '').match(/(?:·|\n)\s*(?:·\s*)?(Free|Pro|Max|Ultra|Team|Enterprise)\b/i);
    const plan = planMatch ? planMatch[1][0].toUpperCase() + planMatch[1].slice(1).toLowerCase() : '';
    const candidates = [...triggerLines, ...lines.slice(0, emailLine)];
    const name = candidates.map(s => s.trim()).find(s => s.length >= 2 && s.length <= 80 && !s.includes('@') &&
      !/^(free|pro|max|team|enterprise|settings|upgrade)$/i.test(s) &&
      !/^(account|profile|settings|log out|sign out|manage account|upgrade)$/i.test(s));
    let avatar = '';
    const img = [...(trigger || scope).querySelectorAll('img')].find(visible) || [...scope.querySelectorAll('img')].find(visible);
    if (img?.complete && img.naturalWidth) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 96;
        canvas.getContext('2d').drawImage(img, 0, 0, 96, 96);
        avatar = canvas.toDataURL('image/webp', 0.8);
      } catch { /* Cross-origin images cannot be copied locally. */ }
    }
    const avatarElement = img || trigger?.querySelector('[data-avatar], [data-slot="avatar"], [class*="rounded-full"]');
    const rect = avatarElement?.getBoundingClientRect();
    const avatarRect = rect && rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
      ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight } : null;
    return { email: email.toLowerCase(), name: name || email.split('@')[0], plan, avatar, avatarRect };
  } finally {
    if (opened) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      if (trigger?.getAttribute('aria-expanded') === 'true') {
        trigger.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }));
      }
    }
  }
}
