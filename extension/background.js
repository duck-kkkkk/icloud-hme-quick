import { createService } from './lib/service.js';

const service = createService(chrome);
const ready = service.initialize();

function registerContextMenus() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'hme-root',
      title: 'iCloud 隐私邮箱',
      contexts: ['editable']
    });
    chrome.contextMenus.create({
      id: 'hme-pick-random',
      parentId: 'hme-root',
      title: '随机填入已有邮箱',
      contexts: ['editable']
    });
    chrome.contextMenus.create({
      id: 'hme-create-new',
      parentId: 'hme-root',
      title: '生成新隐私邮箱并填入',
      contexts: ['editable']
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  void ready.then(registerContextMenus);
});

chrome.runtime.onStartup.addListener(() => {
  void ready.then(registerContextMenus);
});

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'hme-pick-random' && info.menuItemId !== 'hme-create-new') return;
  void ready.then(() => service.handleContextAction(info.menuItemId, tab, info.frameId));
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  ready
    .then(() => service.handleMessage(message, sender))
    .then(respond, () =>
      respond({
        ok: false,
        error: { code: 'INTERNAL', message: '扩展初始化失败，请重新加载扩展。' }
      })
    );
  return true;
});
