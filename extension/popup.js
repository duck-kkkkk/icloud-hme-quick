import { fillEmailInPage } from './lib/fill.js';

const $ = id => document.getElementById(id);

let busy = false;
let currentEmail = '';
let lastSource = '';
let activeTab = null;

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    throw response?.error || { code: 'INTERNAL', message: '扩展通信失败，请重新加载扩展。' };
  }
  return response.data;
}

function showBanner(text = '', error = false) {
  const el = $('banner');
  el.textContent = text;
  el.hidden = !text;
  el.classList.toggle('error', error);
}

function setBusy(value, mode = '') {
  busy = value;
  $('btn-refresh').disabled = value;
  $('btn-refresh').dataset.spinning = value && mode === 'refresh' ? 'true' : 'false';
  $('btn-random').disabled = value;
  $('btn-create').disabled = value;
  $('btn-retry').disabled = value;
  $('btn-reroll').disabled = value;
  $('btn-fill').disabled = value;
  $('region-cn').disabled = value;
  $('region-global').disabled = value;
  $('random-title').textContent = value && mode === 'random' ? '正在随机抽取…' : '随机复制已有邮箱';
  $('create-title').textContent = value && mode === 'create' ? '正在生成新隐私邮箱…' : '生成新隐私邮箱并复制';
}

async function copyAddress(email, caption = '') {
  currentEmail = email;
  $('result-card').hidden = false;
  $('result-email').textContent = email;
  if (caption) $('result-caption').textContent = caption;
  $('btn-reroll').hidden = lastSource !== 'random';
  try {
    await navigator.clipboard.writeText(email);
    $('copied-pill').hidden = false;
  } catch {
    $('copied-pill').hidden = true;
    showBanner('地址已准备好，请手动选中复制。');
  }
}

function updateRegionUI(region, manageUrl, loginUrl, regionName) {
  $('region-cn').setAttribute('aria-pressed', String(region === 'cn'));
  $('region-global').setAttribute('aria-pressed', String(region === 'global'));
  $('manage-link').href = manageUrl;
  $('btn-login').href = loginUrl;
  $('auth-title').textContent = `请先登录${regionName} iCloud`;
}

function renderStatus(data) {
  $('toggle-enabled').checked = data.settings.enabled;
  updateRegionUI(data.settings.region, data.manageUrl, data.loginUrl, data.regionName);

  if (data.connected) {
    $('status-dot').dataset.state = 'ok';
    $('status-text').textContent = `${data.regionName} · ${data.activeCount} 个可用`;
    $('connected-view').hidden = false;
    $('auth-view').hidden = true;
    $('random-sub').textContent =
      data.activeCount > 0 ? `从 ${data.activeCount} 个活跃地址中随机抽取` : '暂无活跃地址，请先新建一个';
    if (data.lastEmail && !currentEmail) {
      currentEmail = data.lastEmail;
      $('result-card').hidden = false;
      $('result-caption').textContent = '上次使用';
      $('result-email').textContent = data.lastEmail;
      $('copied-pill').hidden = true;
      $('btn-reroll').hidden = true;
    }
    showBanner('');
  } else {
    $('status-dot').dataset.state = 'warn';
    $('status-text').textContent = `${data.regionName} · 未连接`;
    $('connected-view').hidden = true;
    $('auth-view').hidden = false;
    $('auth-desc').textContent =
      data.error?.message || `需在当前浏览器登录${data.regionName} iCloud（需 iCloud+），不会读取密码。`;
    showBanner('');
  }
}

async function loadStatus(force = false) {
  if (busy) return;
  setBusy(true, 'refresh');
  $('status-dot').dataset.state = 'loading';
  $('status-text').textContent = '正在连接 iCloud…';
  try {
    const data = await send({ type: 'POPUP_STATUS', force });
    renderStatus(data);
  } catch (error) {
    $('status-dot').dataset.state = 'warn';
    $('status-text').textContent = '连接异常';
    showBanner(error.message || '无法读取状态，请重试。', true);
  } finally {
    setBusy(false);
  }
}

async function handlePickRandom() {
  if (busy) return;
  setBusy(true, 'random');
  showBanner('');
  let reloadAuth = false;
  try {
    const data = await send({ type: 'POPUP_PICK_RANDOM' });
    lastSource = 'random';
    await copyAddress(data.email, '已随机抽取');
  } catch (error) {
    if (error.code === 'AUTH_REQUIRED') {
      reloadAuth = true;
    } else {
      showBanner(error.message || '抽取失败，请重试。', true);
    }
  } finally {
    setBusy(false);
  }
  if (reloadAuth) await loadStatus(true);
}

async function handleCreateNew() {
  if (busy) return;
  setBusy(true, 'create');
  showBanner('');
  let reloadAuth = false;
  try {
    const data = await send({ type: 'POPUP_CREATE_NEW', tabUrl: activeTab?.url || '' });
    lastSource = 'create';
    await copyAddress(data.email, '已新建并保留到 iCloud');
    if (typeof data.totalActive === 'number') {
      $('random-sub').textContent = `从 ${data.totalActive} 个活跃地址中随机抽取`;
      const prefix = $('status-text').textContent.split('·')[0].trim();
      $('status-text').textContent = `${prefix} · ${data.totalActive} 个可用`;
    }
  } catch (error) {
    if (error.code === 'AUTH_REQUIRED') {
      reloadAuth = true;
    } else {
      showBanner(error.message || '生成失败，请重试。', true);
    }
  } finally {
    setBusy(false);
  }
  if (reloadAuth) await loadStatus(true);
}

async function handleFillPage() {
  if (!currentEmail) return;
  if (!Number.isInteger(activeTab?.id)) {
    showBanner('当前标签页不支持自动填入，请直接粘贴。', true);
    return;
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: fillEmailInPage,
      args: [currentEmail]
    });
    const outcome = results?.[0]?.result;
    if (!outcome?.ok) {
      showBanner(outcome?.reason || '未能自动填入，邮箱已复制可直接粘贴。', true);
      return;
    }
    showBanner('已填入当前网页邮箱框。');
  } catch {
    showBanner('Chrome 不允许在此页面自动填入，请直接粘贴。', true);
  }
}

async function updateSettings(patch) {
  if (busy) return;
  setBusy(true, 'refresh');
  showBanner('');
  try {
    const data = await send({ type: 'POPUP_SET_SETTINGS', patch });
    if (patch.region !== undefined) {
      currentEmail = '';
      lastSource = '';
      $('result-card').hidden = true;
    }
    renderStatus(data);
  } catch (error) {
    showBanner(error.message || '保存设置失败。', true);
  } finally {
    setBusy(false);
  }
}

$('btn-refresh').addEventListener('click', () => void loadStatus(true));
$('btn-retry').addEventListener('click', () => void loadStatus(true));
$('btn-random').addEventListener('click', () => void handlePickRandom());
$('btn-reroll').addEventListener('click', () => void handlePickRandom());
$('btn-create').addEventListener('click', () => void handleCreateNew());
$('btn-copy').addEventListener('click', () => {
  if (currentEmail) void copyAddress(currentEmail);
});
$('btn-fill').addEventListener('click', () => void handleFillPage());
$('toggle-enabled').addEventListener('change', event => {
  void updateSettings({ enabled: event.target.checked });
});
$('region-cn').addEventListener('click', () => {
  if ($('region-cn').getAttribute('aria-pressed') !== 'true') {
    void updateSettings({ region: 'cn' });
  }
});
$('region-global').addEventListener('click', () => {
  if ($('region-global').getAttribute('aria-pressed') !== 'true') {
    void updateSettings({ region: 'global' });
  }
});

(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab || null;
    if (tab?.url) {
      const url = new URL(tab.url);
      if (/^https?:$/.test(url.protocol)) {
        const host = url.hostname.replace(/^www\./, '');
        $('create-sub').textContent = `以 ${host} 为标签保存到 iCloud 并复制`;
      }
    }
  } catch { /* ignore */ }
  await loadStatus(false);
})();
