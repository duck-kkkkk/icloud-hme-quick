// Serialized by chrome.scripting.executeScript from popup.js; must stay self-contained.
export function fillEmailInPage(address) {
  const emailHint = /e[-_\s]?mail|邮箱|电子邮箱|邮件地址|注册邮箱/i;

  function deepActiveElement(root) {
    let el = root.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }

  function isEditableInput(el) {
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.disabled || el.readOnly) return false;
    if (['hidden', 'password', 'file', 'checkbox', 'radio', 'submit', 'button', 'number', 'range', 'color', 'date'].includes(el.type)) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 12) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  }

  function isEmailInput(el) {
    if (!isEditableInput(el)) return false;
    if (!['email', 'text'].includes(el.type)) return false;
    if (el.type === 'email' || /(^|\s)(email|username)(\s|$)/i.test(el.autocomplete || '')) return true;
    const labelled = (el.getAttribute('aria-labelledby') || '')
      .split(/\s+/)
      .filter(Boolean)
      .map(id => document.getElementById(id)?.textContent || '')
      .join(' ');
    const labels = Array.from(el.labels || [], item => item.textContent || '').join(' ');
    const hints = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') || ''} ${labelled} ${labels}`;
    return emailHint.test(hints);
  }

  const active = deepActiveElement(document);
  let target = isEditableInput(active) && ['text', 'email', 'search', 'url'].includes(active.type) ? active : null;

  if (!target) {
    const candidates = [];
    const scan = root => {
      for (const el of root.querySelectorAll('input')) {
        if (isEmailInput(el)) candidates.push(el);
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) scan(el.shadowRoot);
      }
    };
    scan(document);
    if (candidates.length === 1) {
      target = candidates[0];
    } else if (candidates.length > 1) {
      const empty = candidates.filter(el => !el.value.trim());
      if (empty.length === 1) target = empty[0];
      else return { ok: false, reason: '页面有多个邮箱输入框，请先点一下目标输入框再试。' };
    }
  }

  if (!target) {
    return { ok: false, reason: '未找到邮箱输入框，邮箱已复制到剪贴板，可直接粘贴。' };
  }

  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  target.focus({ preventScroll: true });
  if (setter) setter.call(target, address);
  else target.value = address;
  target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  return { ok: true };
}
