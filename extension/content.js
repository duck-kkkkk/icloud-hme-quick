(() => {
  if (globalThis.__icloudHmeQuickInstalled) return;
  globalThis.__icloudHmeQuickInstalled = true;

  const EMAIL_HINT = /e[-_\s]?mail|邮箱|电子邮箱|邮件地址|注册邮箱/i;
  const EXCLUDE_HINT = /captcha|验证码|vcode|smscode|otp|password|密码|search|搜索|phone|mobile|手机/i;
  const CARD_WIDTH = 252;

  let target = null;
  let lastContextTarget = null;
  let busy = false;
  let generation = 0;
  let suppressFocus = false;
  let toastTimer = null;

  const host = document.createElement('div');
  host.id = 'icloud-hme-quick-host';
  host.hidden = true;
  const shadow = host.attachShadow({ mode: 'closed' });

  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed !important;
        z-index: 2147483647 !important;
        width: ${CARD_WIDTH}px !important;
        max-width: calc(100vw - 16px) !important;
        margin: 0 !important;
        padding: 0 !important;
        border: 0 !important;
        background: transparent !important;
        overflow: visible !important;
        color-scheme: light dark;
      }
      :host([hidden]) {
        display: none !important;
      }
      *, *::before, *::after {
        box-sizing: border-box;
      }
      .card {
        --bg: rgba(255, 255, 255, 0.94);
        --border: rgba(15, 23, 42, 0.10);
        --shadow: 0 12px 32px rgba(15, 23, 42, 0.14), 0 2px 8px rgba(15, 23, 42, 0.06);
        --ink: #111827;
        --muted: #6b7280;
        --hover: rgba(15, 23, 42, 0.055);
        --active: rgba(15, 23, 42, 0.09);
        --accent: #007aff;
        --accent-soft: rgba(0, 122, 255, 0.11);
        --random-ink: #0f766e;
        --random-soft: rgba(15, 118, 110, 0.10);
        --pill-bg: rgba(15, 23, 42, 0.055);
        --err-bg: rgba(220, 38, 38, 0.08);
        --err-ink: #b91c1c;

        font: 13px/1.35 -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif;
        color: var(--ink);
        background: var(--bg);
        backdrop-filter: blur(22px) saturate(180%);
        -webkit-backdrop-filter: blur(22px) saturate(180%);
        border: 1px solid var(--border);
        border-radius: 14px;
        box-shadow: var(--shadow);
        padding: 6px;
        animation: hme-enter 140ms cubic-bezier(0.2, 0.85, 0.3, 1);
      }
      @media (prefers-color-scheme: dark) {
        .card {
          --bg: rgba(28, 30, 36, 0.94);
          --border: rgba(255, 255, 255, 0.13);
          --shadow: 0 16px 40px rgba(0, 0, 0, 0.48), 0 2px 8px rgba(0, 0, 0, 0.30);
          --ink: #f3f4f6;
          --muted: #9ca3af;
          --hover: rgba(255, 255, 255, 0.075);
          --active: rgba(255, 255, 255, 0.12);
          --accent: #3898ff;
          --accent-soft: rgba(56, 152, 255, 0.18);
          --random-ink: #2dd4bf;
          --random-soft: rgba(45, 212, 191, 0.15);
          --pill-bg: rgba(255, 255, 255, 0.08);
          --err-bg: rgba(248, 113, 113, 0.14);
          --err-ink: #fca5a5;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .card { animation: none; }
      }
      @keyframes hme-enter {
        from { opacity: 0; transform: translateY(4px) scale(0.985); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes hme-spin {
        to { transform: rotate(360deg); }
      }
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 3px 4px 5px 6px;
        gap: 6px;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .brand-dot {
        width: 16px;
        height: 16px;
        border-radius: 5px;
        background: linear-gradient(135deg, #0a84ff, #38bdf8);
        display: grid;
        place-items: center;
        color: #fff;
        flex-shrink: 0;
      }
      .brand-title {
        font-size: 11px;
        font-weight: 600;
        color: var(--muted);
        letter-spacing: 0.01em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .close {
        all: unset;
        width: 20px;
        height: 20px;
        border-radius: 6px;
        display: grid;
        place-items: center;
        color: var(--muted);
        cursor: pointer;
        flex-shrink: 0;
        transition: background-color 120ms ease, color 120ms ease;
      }
      .close:hover {
        background: var(--hover);
        color: var(--ink);
      }
      .close:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 1px;
      }
      .actions {
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .action {
        all: unset;
        box-sizing: border-box;
        width: 100%;
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 7px 8px;
        border-radius: 9px;
        cursor: pointer;
        color: var(--ink);
        transition: background-color 110ms ease, transform 80ms ease;
      }
      .action:hover:not(:disabled) {
        background: var(--hover);
      }
      .action:active:not(:disabled) {
        background: var(--active);
        transform: scale(0.992);
      }
      .action:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -1px;
      }
      .action:disabled {
        opacity: 0.58;
        cursor: wait;
      }
      .icon-box {
        width: 26px;
        height: 26px;
        border-radius: 8px;
        display: grid;
        place-items: center;
        flex-shrink: 0;
      }
      .icon-box.random {
        background: var(--random-soft);
        color: var(--random-ink);
      }
      .icon-box.create {
        background: var(--accent-soft);
        color: var(--accent);
      }
      .label {
        flex: 1;
        min-width: 0;
        font-size: 12.5px;
        font-weight: 500;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .badge {
        font-size: 10.5px;
        font-weight: 500;
        color: var(--muted);
        background: var(--pill-bg);
        padding: 2px 6px;
        border-radius: 999px;
        flex-shrink: 0;
      }
      .spinner {
        width: 13px;
        height: 13px;
        border: 1.8px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        animation: hme-spin 650ms linear infinite;
        display: none;
      }
      .action[data-loading="true"] .spinner {
        display: block;
      }
      .action[data-loading="true"] .glyph {
        display: none;
      }
      .error-box {
        margin-top: 5px;
        padding: 7px 9px;
        border-radius: 9px;
        background: var(--err-bg);
        color: var(--err-ink);
        font-size: 11.5px;
        line-height: 1.45;
      }
      .error-actions {
        margin-top: 6px;
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .login-link {
        color: var(--accent);
        text-decoration: none;
        font-size: 11.5px;
        font-weight: 600;
      }
      .login-link:hover {
        text-decoration: underline;
      }
      [hidden] {
        display: none !important;
      }
    </style>
    <section class="card" role="dialog" aria-label="iCloud 隐私邮箱快速填充">
      <div class="head">
        <div class="brand">
          <span class="brand-dot" aria-hidden="true">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>
            </svg>
          </span>
          <span class="brand-title">iCloud 隐私邮箱</span>
        </div>
        <button class="close" type="button" aria-label="关闭">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
            <path d="M18 6 6 18M6 6l12 12"/>
          </svg>
        </button>
      </div>
      <div class="actions">
        <button class="action" id="btn-random" type="button">
          <span class="icon-box random" aria-hidden="true">
            <svg class="glyph" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.972a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"/>
            </svg>
            <span class="spinner"></span>
          </span>
          <span class="label" id="label-random">随机用已有邮箱</span>
          <span class="badge" id="badge-random">随机</span>
        </button>
        <button class="action" id="btn-create" type="button">
          <span class="icon-box create" aria-hidden="true">
            <svg class="glyph" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 5v14M5 12h14"/>
            </svg>
            <span class="spinner"></span>
          </span>
          <span class="label" id="label-create">生成新隐私邮箱</span>
          <span class="badge">新建</span>
        </button>
      </div>
      <div class="error-box" id="error-box" role="alert" hidden>
        <div id="error-text"></div>
        <div class="error-actions" id="error-actions" hidden>
          <a class="login-link" id="login-link" href="https://www.icloud.com.cn/" target="_blank" rel="noopener noreferrer">登录 iCloud ↗</a>
        </div>
      </div>
    </section>
  `;

  const btnRandom = shadow.getElementById('btn-random');
  const btnCreate = shadow.getElementById('btn-create');
  const labelRandom = shadow.getElementById('label-random');
  const labelCreate = shadow.getElementById('label-create');
  const badgeRandom = shadow.getElementById('badge-random');
  const closeBtn = shadow.querySelector('.close');
  const errorBox = shadow.getElementById('error-box');
  const errorText = shadow.getElementById('error-text');
  const errorActions = shadow.getElementById('error-actions');
  const loginLink = shadow.getElementById('login-link');

  // Lightweight corner toast for context menu feedback when inline card isn't open.
  const toastHost = document.createElement('div');
  toastHost.id = 'icloud-hme-quick-toast';
  toastHost.hidden = true;
  const toastShadow = toastHost.attachShadow({ mode: 'closed' });
  toastShadow.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed !important;
        right: 16px !important;
        bottom: 16px !important;
        z-index: 2147483647 !important;
        color-scheme: light dark;
      }
      :host([hidden]) { display: none !important; }
      .toast {
        max-width: 300px;
        padding: 10px 13px;
        border-radius: 12px;
        font: 12.5px/1.45 -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif;
        background: rgba(24, 24, 27, 0.92);
        color: #fafafa;
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
        backdrop-filter: blur(16px);
      }
      a {
        color: #60a5fa;
        text-decoration: none;
        font-weight: 600;
        display: inline-block;
        margin-top: 5px;
      }
      a:hover { text-decoration: underline; }
      [hidden] { display: none !important; }
    </style>
    <div class="toast" role="status">
      <div id="t-msg"></div>
      <a id="t-link" href="https://www.icloud.com.cn/" target="_blank" rel="noopener noreferrer" hidden>登录 iCloud ↗</a>
    </div>
  `;
  const toastMsg = toastShadow.getElementById('t-msg');
  const toastLink = toastShadow.getElementById('t-link');

  function showToast(message, loginUrl = '') {
    clearTimeout(toastTimer);
    toastMsg.textContent = message;
    if (loginUrl) {
      toastLink.href = loginUrl;
      toastLink.hidden = false;
    } else {
      toastLink.hidden = true;
    }
    if (!toastHost.isConnected) document.documentElement.append(toastHost);
    toastHost.hidden = false;
    if (toastHost.showPopover) {
      toastHost.setAttribute('popover', 'manual');
      try {
        if (!toastHost.matches(':popover-open')) toastHost.showPopover();
      } catch { /* fallback to fixed z-index */ }
    }
    toastTimer = setTimeout(() => {
      toastHost.hidden = true;
      try {
        if (toastHost.hidePopover && toastHost.matches(':popover-open')) toastHost.hidePopover();
      } catch { /* ignore */ }
    }, loginUrl ? 6500 : 2800);
  }

  function isVisibleInput(el) {
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.disabled || el.readOnly) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 16) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  }

  function isEmailField(el, { allowNonEmpty = false } = {}) {
    if (!isVisibleInput(el)) return false;
    if (!['email', 'text'].includes(el.type)) return false;
    if (!allowNonEmpty && el.value.trim().length > 0) return false;

    if (el.type === 'email') return true;
    if (/(^|\s)email(\s|$)/i.test(el.autocomplete || '')) return true;

    const labelled = (el.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .filter(Boolean)
      .map(id => document.getElementById(id)?.textContent || '')
      .join(' ');
    const labels = Array.from(el.labels || [], label => label.textContent || '').join(' ');
    const hints = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') || ''} ${labelled} ${labels}`;

    if (EMAIL_HINT.test(hints)) return true;
    if (EXCLUDE_HINT.test(hints)) return false;
    return false;
  }

  function clearError() {
    errorBox.hidden = true;
    errorText.textContent = '';
    errorActions.hidden = true;
  }

  function showError(err) {
    errorText.textContent = err?.message || '操作未完成，请稍后重试。';
    if (err?.loginUrl) {
      loginLink.href = err.loginUrl;
      errorActions.hidden = false;
    } else {
      errorActions.hidden = true;
    }
    errorBox.hidden = false;
    position();
  }

  function setLoading(kind) {
    busy = Boolean(kind);
    btnRandom.disabled = busy;
    btnCreate.disabled = busy;
    btnRandom.dataset.loading = kind === 'random' ? 'true' : 'false';
    btnCreate.dataset.loading = kind === 'create' ? 'true' : 'false';
    labelRandom.textContent = kind === 'random' ? '正在抽取邮箱…' : '随机用已有邮箱';
    labelCreate.textContent = kind === 'create' ? '正在生成隐私邮箱…' : '生成新隐私邮箱';
  }

  function hide() {
    generation++;
    target = null;
    busy = false;
    setLoading(null);
    clearError();
    host.hidden = true;
    try {
      if (host.hidePopover && host.matches(':popover-open')) host.hidePopover();
    } catch { /* ignore */ }
  }

  function position() {
    if (host.hidden || !target) return;
    if (!target.isConnected) {
      hide();
      return;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rect.bottom < 0 || rect.top > window.innerHeight) {
      hide();
      return;
    }

    const margin = 8;
    const gap = 8;
    const width = Math.min(CARD_WIDTH, window.innerWidth - margin * 2);
    const height = host.getBoundingClientRect().height || 114;

    let left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
    let top;

    // Prefer ABOVE the input so 1Password and Chrome autofill dropdowns below stay unobstructed.
    if (rect.top - height - gap >= margin) {
      top = rect.top - height - gap;
      host.dataset.placement = 'above';
    } else if (rect.right + gap + width <= window.innerWidth - margin) {
      left = rect.right + gap;
      top = Math.max(margin, Math.min(rect.top, window.innerHeight - height - margin));
      host.dataset.placement = 'right';
    } else if (rect.left - gap - width >= margin) {
      left = rect.left - gap - width;
      top = Math.max(margin, Math.min(rect.top, window.innerHeight - height - margin));
      host.dataset.placement = 'left';
    } else if (rect.bottom + gap + height <= window.innerHeight - margin) {
      top = rect.bottom + gap;
      host.dataset.placement = 'below';
    } else {
      left = Math.max(margin, window.innerWidth - width - margin);
      top = Math.max(margin, window.innerHeight - height - margin);
      host.dataset.placement = 'docked';
    }

    host.style.setProperty('left', `${Math.round(left)}px`, 'important');
    host.style.setProperty('top', `${Math.round(top)}px`, 'important');
  }

  function applyValue(field, email) {
    if (!field || !field.isConnected) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(field, email);
    else field.value = email;
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    suppressFocus = true;
    try {
      field.focus({ preventScroll: true });
    } finally {
      suppressFocus = false;
    }
    return field.value === email;
  }

  async function send(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      return { ok: false, error: { code: 'CONTEXT', message: '扩展已更新，请刷新当前网页后再试。' } };
    }
  }

  async function show(field) {
    if (busy || suppressFocus) return;
    if (!isEmailField(field)) return;
    if (target === field && !host.hidden) {
      position();
      return;
    }

    const version = ++generation;
    const state = await send({ type: 'INLINE_STATE' });
    if (version !== generation) return;
    if (!state?.ok || !state.data?.enabled) return;
    if (!field.isConnected || !isEmailField(field)) return;

    target = field;
    clearError();
    setLoading(null);
    badgeRandom.textContent = typeof state.data.cachedCount === 'number' ? `${state.data.cachedCount} 个` : '随机';

    const mountRoot = field.closest('dialog[open]') || document.documentElement;
    if (host.parentNode !== mountRoot) {
      try {
        if (host.hidePopover && host.matches(':popover-open')) host.hidePopover();
      } catch { /* ignore */ }
      mountRoot.append(host);
    }
    host.hidden = false;
    if (host.showPopover) {
      host.setAttribute('popover', 'manual');
      try {
        if (!host.matches(':popover-open')) host.showPopover();
      } catch { /* fallback to fixed z-index */ }
    }
    position();
  }

  async function runAction(kind) {
    if (busy || !target || !target.isConnected) return;
    const field = target;
    clearError();
    setLoading(kind);
    const response = await send({
      type: kind === 'random' ? 'INLINE_PICK_RANDOM' : 'INLINE_CREATE_NEW'
    });
    if (target !== field) return;
    setLoading(null);
    if (!response?.ok || !response.data?.email) {
      showError(response?.error);
      return;
    }
    if (typeof response.data.totalActive === 'number') {
      badgeRandom.textContent = `${response.data.totalActive} 个`;
    }
    applyValue(field, response.data.email);
    hide();
  }

  // Keep focus on the email field while clicking buttons inside the card.
  for (const btn of [btnRandom, btnCreate, closeBtn]) {
    btn.addEventListener('pointerdown', event => event.preventDefault());
  }
  btnRandom.addEventListener('click', event => {
    if (event.isTrusted) void runAction('random');
  });
  btnCreate.addEventListener('click', event => {
    if (event.isTrusted) void runAction('create');
  });
  closeBtn.addEventListener('click', () => {
    hide();
  });

  function findInputInPath(path) {
    return path.find(node => node instanceof HTMLInputElement) || null;
  }

  document.addEventListener(
    'focusin',
    event => {
      const path = event.composedPath();
      if (path.includes(host)) return;
      const field = findInputInPath(path);
      if (isEmailField(field)) void show(field);
      else if (!busy && !host.hidden) hide();
    },
    true
  );

  document.addEventListener(
    'pointerdown',
    event => {
      const path = event.composedPath();
      if (path.includes(host)) return;
      const field = findInputInPath(path);
      if (isEmailField(field)) {
        if (!busy) void show(field);
      } else if (!busy && !host.hidden) {
        hide();
      }
    },
    true
  );

  document.addEventListener(
    'contextmenu',
    event => {
      const field = findInputInPath(event.composedPath());
      if (isVisibleInput(field)) lastContextTarget = field;
    },
    true
  );

  document.addEventListener(
    'input',
    event => {
      if (!busy && target && event.composedPath().includes(target) && target.value.trim().length > 0) {
        hide();
      }
    },
    true
  );

  document.addEventListener(
    'keydown',
    event => {
      if (host.hidden) return;
      if (event.key === 'Escape') {
        const prev = target;
        hide();
        if (prev?.isConnected) {
          suppressFocus = true;
          try {
            prev.focus({ preventScroll: true });
          } finally {
            suppressFocus = false;
          }
        }
        return;
      }
      if (event.key === 'ArrowDown' && target && event.composedPath().includes(target) && !busy) {
        event.preventDefault();
        btnRandom.focus();
      } else if (event.key === 'ArrowDown' && event.composedPath().includes(btnRandom)) {
        event.preventDefault();
        btnCreate.focus();
      } else if (event.key === 'ArrowUp' && event.composedPath().includes(btnCreate)) {
        event.preventDefault();
        btnRandom.focus();
      }
    },
    true
  );

  window.addEventListener('scroll', position, true);
  window.addEventListener('resize', position);
  window.addEventListener('pagehide', hide);

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message?.type === 'CONTEXT_FILL' && typeof message.email === 'string') {
      const field =
        (lastContextTarget && lastContextTarget.isConnected && isVisibleInput(lastContextTarget) && lastContextTarget) ||
        (document.activeElement instanceof HTMLInputElement && isVisibleInput(document.activeElement) && document.activeElement) ||
        target;
      if (field) {
        applyValue(field, message.email);
        hide();
        showToast(message.kind === 'create' ? `已生成并填入 ${message.email}` : `已填入 ${message.email}`);
        respond({ ok: true });
      } else {
        showToast(`未定位到输入框，请先点击输入框再试。`);
        respond({ ok: false });
      }
      return false;
    }
    if (message?.type === 'CONTEXT_ERROR') {
      showToast(message.error?.message || '操作失败，请重试。', message.error?.loginUrl || '');
      respond({ ok: true });
      return false;
    }
    return false;
  });
})();
