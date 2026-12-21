// Skye 发布助手 — 侧边栏逻辑（自研）
// 数据只在本机流转：publish.json / 视频 / 封面不发送到任何服务器。
const PLATFORMS = [
  { id: 'channels', name: '微信视频号', url: 'https://channels.weixin.qq.com/platform/post/create' },
  { id: 'tiktok', name: 'TikTok', url: 'https://www.tiktok.com/upload' },
  { id: 'x', name: 'X', url: 'https://x.com/compose/post' },
  { id: 'douyin', name: '抖音', url: 'https://creator.douyin.com/creator-micro/content/upload' },
  { id: 'xiaohongshu', name: '小红书', url: 'https://creator.xiaohongshu.com/publish/publish?source=official&target=video' },
  { id: 'bilibili', name: 'B站', url: 'https://member.bilibili.com/platform/upload/video/frame' },
  { id: 'zhihu', name: '知乎', url: 'https://www.zhihu.com/creator/video-upload' },
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/upload' },
];

let publishData = null; // publish.json 解析结果
const $ = (id) => document.getElementById(id);

// ---------- 平台勾选区 ----------
const platformsEl = $('platforms');
for (const p of PLATFORMS) {
  const row = document.createElement('div');
  row.className = 'platform';
  row.innerHTML = `<label><input type="checkbox" id="chk-${p.id}" checked><span class="dot"></span>${p.name}</label>`;
  const btn = document.createElement('button');
  btn.textContent = `填写${p.name}`;
  btn.onclick = () => fillPlatform(p).catch((e) => renderCard(p, [{ step: '异常', status: 'error', detail: String(e.message || e) }]));
  row.appendChild(btn);
  platformsEl.appendChild(row);
}

// ---------- publish.json 导入 ----------
$('jsonFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    publishData = JSON.parse(await f.text());
    const keys = Object.keys(publishData.platforms || publishData);
    $('jsonInfo').textContent = `已导入 ${f.name}，含平台：${keys.join('、') || '（通用）'}`;
    $('jsonInfo').className = 'drop-sub success';
    const common = publishData.common || {};
    if (common.title) $('commonTitle').value = common.title;
    if (common.body) $('commonBody').value = common.body;
    if (common.tags && common.tags.length) $('commonTags').value = common.tags.join(', ');
  } catch (err) {
    publishData = null;
    $('jsonInfo').textContent = `publish.json 解析失败：${err.message}`;
    $('jsonInfo').className = 'drop-sub error';
  }
});

// ---------- 文件名回显 ----------
for (const [inputId, nameId] of [['videoFile', 'videoName'], ['coverFile', 'coverName']]) {
  $(inputId).addEventListener('change', (e) => {
    const f = e.target.files[0];
    const el = $(nameId);
    el.textContent = f ? f.name : '未选择';
    el.className = f ? 'file-name chosen' : 'file-name';
    el.title = f ? f.name : '';
  });
}

function dataFor(platformId) {
  const common = {
    title: $('commonTitle').value.trim(),
    body: $('commonBody').value.trim(),
    tags: $('commonTags').value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
  };
  const fromJson = (publishData && ((publishData.platforms || {})[platformId] || publishData[platformId] || publishData.common)) || {};
  return {
    title: fromJson.title || common.title,
    body: fromJson.body || common.body,
    tags: fromJson.tags && fromJson.tags.length ? fromJson.tags : common.tags,
    cover: fromJson.cover || '',
  };
}

// ---------- 状态卡 ----------
function renderCard(platform, steps) {
  const cards = $('cards');
  if (cards.querySelector('.empty')) cards.innerHTML = '';
  let card = document.getElementById(`card-${platform.id}`);
  if (!card) {
    card = document.createElement('div');
    card.className = 'card';
    card.id = `card-${platform.id}`;
    cards.appendChild(card);
  }
  const icon = { ok: '✓', error: '✗', skip: '–', running: '…' };
  card.innerHTML = `<h3><span class="dot"></span>${platform.name}</h3><ul>` +
    steps.map((s) => `<li class="${s.status}"><span class="mark">${icon[s.status] || ''}</span>${s.step}：${s.detail || ''}</li>`).join('') +
    '</ul>';
}

// ---------- 文件分片传给 content script ----------
async function sendFile(tabId, kind, file) {
  const buf = await file.arrayBuffer();
  const CHUNK = 512 * 1024;
  const total = Math.max(1, Math.ceil(buf.byteLength / CHUNK));
  const port = chrome.tabs.connect(tabId, { name: 'mpa-file' });
  const ready = new Promise((resolve) => {
    port.onMessage.addListener((m) => { if (m.type === 'file-ready' && m.kind === kind) resolve(); });
  });
  for (let i = 0; i < total; i++) {
    const slice = new Uint8Array(buf.slice(i * CHUNK, (i + 1) * CHUNK));
    let bin = '';
    for (let j = 0; j < slice.length; j += 8192) bin += String.fromCharCode(...slice.subarray(j, j + 8192));
    port.postMessage({ type: 'chunk', kind, name: file.name, mime: file.type, total, index: i, data: btoa(bin) });
  }
  await ready;
  port.disconnect();
}

function waitTabComplete(tabId) {
  return new Promise((resolve) => {
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
    setTimeout(resolve, 20000); // 兜底：20 秒还没 complete 也继续尝试
  });
}

// ---------- 单平台填写 ----------
async function fillPlatform(platform) {
  renderCard(platform, [{ step: '打开上传页', status: 'running', detail: platform.url }]);
  const tab = await chrome.tabs.create({ url: platform.url, active: true });
  await waitTabComplete(tab.id);
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });

  const video = $('videoFile').files[0];
  const cover = $('coverFile').files[0];
  if (video) { renderCard(platform, [{ step: '传视频', status: 'running', detail: video.name }]); await sendFile(tab.id, 'video', video); }
  if (cover) await sendFile(tab.id, 'cover', cover);

  renderCard(platform, [{ step: '填写中', status: 'running', detail: '等待表单出现并填写…' }]);
  const report = await chrome.tabs.sendMessage(tab.id, {
    type: 'MPA_FILL',
    payload: { platform: platform.id, data: dataFor(platform.id) },
  });
  renderCard(platform, report && report.steps ? report.steps : [{ step: '异常', status: 'error', detail: 'content script 无回复' }]);
}

$('fillAll').addEventListener('click', async () => {
  for (const p of PLATFORMS) {
    if (!document.getElementById(`chk-${p.id}`).checked) continue;
    try { await fillPlatform(p); }
    catch (e) { renderCard(p, [{ step: '异常', status: 'error', detail: String(e.message || e) }]); }
  }
});
