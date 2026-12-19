// 后台：点扩展图标打开侧边栏。仅此一件事，不做任何网络请求。
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((e) => console.warn('sidePanel behavior', e));
