// Skye 发布助手 — content script（自研）
// 原则：只填写，绝不点击发布/投稿按钮；绝不读取 cookie；找不到字段就报异常，绝不乱填。
(() => {
  if (window.__mpaInjected) return;
  window.__mpaInjected = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => !!el && el.getClientRects().length > 0;
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();

  // ---------- 平台适配器配置（可扩展：加平台 = 加一项） ----------
  // hints: placeholder / aria-label / 附近文案里可能出现的关键词
  const ADAPTERS = {
    douyin: {
      name: '抖音',
      titleHints: ['填写作品标题', '作品标题', '标题'],
      bodyHints: ['作品简介', '简介', '描述'],
      bodySelectors: ['.editor-kit-container[contenteditable="true"]'],
      tagHints: ['话题', '标签'],
    },
    xiaohongshu: {
      name: '小红书',
      titleHints: ['填写标题', '标题'],
      bodyHints: ['填写正文', '正文描述', '描述', '正文'],
      bodySelectors: ['[contenteditable="true"]'],
      tagHints: ['话题', '标签'],
    },
    bilibili: {
      name: 'B站',
      titleHints: ['稿件标题', '标题'],
      bodyHints: ['简介', '描述'],
      bodySelectors: ['[contenteditable="true"]'],
      tagHints: ['标签', '话题'],
    },
    zhihu: {
      name: '知乎',
      titleHints: ['视频标题', '填写标题', '标题'],
      bodyHints: ['视频简介', '简介', '描述'],
      bodySelectors: ['[contenteditable="true"]'],
      tagHints: ['话题', '标签'],
    },
    youtube: {
      name: 'YouTube',
      titleHints: ['Title', '标题'],
      bodyHints: ['Description', '说明', '描述'],
      bodySelectors: ['#description-textarea [contenteditable="true"]', '[contenteditable="true"]'],
      tagHints: ['Tags', '标签'],
    },
  };

  // ---------- 多策略找字段 ----------
  function labelText(el) {
    const parts = [
      el.getAttribute && el.getAttribute('placeholder'),
      el.getAttribute && el.getAttribute('aria-label'),
      el.getAttribute && el.getAttribute('title'),
      el.id && (document.querySelector(`label[for="${CSS.escape(el.id)}"]`) || {}).textContent,
    ];
    // 向上找 3 层容器里的短文案（表单标签常在父容器里）
    let p = el.parentElement;
    for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
      const t = norm(p.textContent);
      if (t && t.length <= 40) parts.push(t);
    }
    return norm(parts.filter(Boolean).join(' | '));
  }

  function findField(hints, { kinds = ['input', 'textarea'], extraSelectors = [] } = {}) {
    // 策略1：平台专属选择器
    for (const sel of extraSelectors) {
      const el = [...document.querySelectorAll(sel)].find(visible);
      if (el) return el;
    }
    const pool = [];
    if (kinds.includes('input')) pool.push(...document.querySelectorAll('input:not([type="file"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"])'));
    if (kinds.includes('textarea')) pool.push(...document.querySelectorAll('textarea'));
    if (kinds.includes('editable')) pool.push(...document.querySelectorAll('[contenteditable="true"]'));
    const cands = pool.filter(visible);
    // 策略2：placeholder / aria-label 精确包含关键词（按 hints 顺序优先）
    for (const hint of hints) {
      const hit = cands.find((el) => {
        const ph = norm(el.getAttribute && (el.getAttribute('placeholder') || el.getAttribute('aria-label') || ''));
        return ph && ph.includes(hint);
      });
      if (hit) return hit;
    }
    // 策略3：附近标签文案包含关键词
    for (const hint of hints) {
      const hit = cands.find((el) => labelText(el).includes(hint));
      if (hit) return hit;
    }
    return null;
  }

  function findFileInput(kind) {
    const inputs = [...document.querySelectorAll('input[type="file"]')];
    if (!inputs.length) return null;
    const byAccept = inputs.find((i) => {
      const a = (i.getAttribute('accept') || '').toLowerCase();
      return kind === 'video' ? (a.includes('video') || a.includes('mp4')) : (a.includes('image') || a.includes('jpg') || a.includes('png'));
    });
    if (byAccept) return byAccept;
    // 无 accept 区分时：视频取第一个，封面取与视频不同的另一个；只有一个则封面报找不到
    if (kind === 'video') return inputs[0];
    return inputs.length > 1 ? inputs[1] : null;
  }

  // ---------- 填写动作 ----------
  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value');
    if (setter && setter.set) setter.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fillText(el, value) {
    el.focus();
    if (el.isContentEditable) {
      document.execCommand('selectAll', false, null);
      const ok = document.execCommand('insertText', false, value);
      if (!ok || !norm(el.textContent).includes(norm(value).slice(0, 10))) {
        el.textContent = value;
        el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      }
    } else {
      setNativeValue(el, value);
    }
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    const got = el.isContentEditable ? norm(el.textContent) : norm(el.value);
    return got.includes(norm(value).slice(0, 10));
  }

  function assignFile(input, file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return input.files && input.files.length === 1;
  }

  async function waitFor(fn, timeoutMs, stepMs = 500) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const v = fn();
      if (v) return v;
      await sleep(stepMs);
    }
    return null;
  }

  // ---------- 接收侧边栏传来的文件分片 ----------
  const receivedFiles = {}; // kind -> File
  const partials = {}; // kind -> {name, mime, chunks:[], total}
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'mpa-file') return;
    port.onMessage.addListener((msg) => {
      if (msg.type === 'chunk') {
        const p = (partials[msg.kind] = partials[msg.kind] || { name: msg.name, mime: msg.mime, total: msg.total, chunks: [] });
        const bin = atob(msg.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        p.chunks[msg.index] = bytes;
        if (p.chunks.filter(Boolean).length === p.total) {
          receivedFiles[msg.kind] = new File(p.chunks, p.name, { type: p.mime || 'application/octet-stream' });
          delete partials[msg.kind];
          port.postMessage({ type: 'file-ready', kind: msg.kind });
        }
      }
    });
  });

  // ---------- 主填写流程 ----------
  async function fill(payload) {
    const steps = [];
    const log = (step, status, detail) => steps.push({ step, status, detail: detail || '' });
    const adapter = ADAPTERS[payload.platform];
    if (!adapter) return { ok: false, steps: [{ step: '平台', status: 'error', detail: `未知平台 ${payload.platform}` }] };
    const data = payload.data || {};

    // 1) 视频文件
    if (receivedFiles.video) {
      const input = await waitFor(() => findFileInput('video'), 15000);
      if (!input) log('视频', 'error', '找不到视频上传框（可能未登录，或页面改版）');
      else if (assignFile(input, receivedFiles.video)) log('视频', 'ok', `已交给上传框：${receivedFiles.video.name}，等待平台上传`);
      else log('视频', 'error', '文件赋值失败');
    } else {
      log('视频', 'skip', '未选择视频文件，请手动上传');
    }

    // 2) 等表单出现（上传后标题框才出现）
    const titleEl = await waitFor(
      () => findField(adapter.titleHints, { kinds: ['input', 'textarea'] }),
      receivedFiles.video ? 45000 : 8000
    );

    // 3) 标题
    if (data.title) {
      if (!titleEl) log('标题', 'error', '找不到标题框，未填写');
      else log('标题', fillText(titleEl, data.title) ? 'ok' : 'error', data.title);
    } else log('标题', 'skip', 'publish.json 未提供');

    // 4) 正文（标签无独立框时拼到正文末尾）
    const tags = (data.tags || []).map((t) => String(t).replace(/^#/, '')).filter(Boolean);
    const tagEl = tags.length ? findField(adapter.tagHints, { kinds: ['input'] }) : null;
    let body = data.body || '';
    if (tags.length && !tagEl) body = (body ? body + '\n' : '') + tags.map((t) => '#' + t).join(' ');
    if (body) {
      const bodyEl = findField(adapter.bodyHints, { kinds: ['textarea', 'editable', 'input'], extraSelectors: adapter.bodySelectors });
      if (!bodyEl || bodyEl === titleEl) log('正文', 'error', '找不到正文框，未填写');
      else log('正文', fillText(bodyEl, body) ? 'ok' : 'error', `${body.length} 字${tags.length && !tagEl ? '（含 #标签）' : ''}`);
    } else log('正文', 'skip', 'publish.json 未提供');

    // 5) 标签（有独立标签框时逐个输入回车）
    if (tags.length && tagEl) {
      let done = 0;
      for (const t of tags) {
        tagEl.focus();
        setNativeValue(tagEl, t);
        for (const type of ['keydown', 'keypress', 'keyup']) {
          tagEl.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
        }
        await sleep(400);
        done++;
      }
      log('标签', 'ok', `已尝试输入 ${done} 个，请核对是否变成有效标签`);
    } else if (tags.length) {
      log('标签', 'ok', '已拼到正文末尾，请核对话题是否生效');
    }

    // 6) 封面
    if (receivedFiles.cover) {
      const input = findFileInput('cover');
      if (!input) log('封面', 'skip', '页面上暂无封面上传框（可能需先点「选择封面」），请手动传');
      else if (assignFile(input, receivedFiles.cover)) log('封面', 'ok', receivedFiles.cover.name);
      else log('封面', 'error', '封面赋值失败');
    } else log('封面', 'skip', '未选择封面文件');

    log('发布', 'skip', '按规则不点发布，请核对后自己点');
    return { ok: !steps.some((s) => s.status === 'error'), steps };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'MPA_FILL') {
      fill(msg.payload).then(sendResponse).catch((e) => sendResponse({ ok: false, steps: [{ step: '异常', status: 'error', detail: String(e && e.message || e) }] }));
      return true; // 异步回复
    }
    if (msg && msg.type === 'MPA_PING') { sendResponse({ ok: true }); return false; }
    return false;
  });
})();
