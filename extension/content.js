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
    channels: {
      name: '微信视频号', titleHints: ['填写标题', '标题'],
      bodyHints: ['描述', '添加描述', '简介'], tagHints: ['话题', '标签'],
      bodySelectors: ['[contenteditable="true"][data-placeholder*="描述"]'],
    },
    tiktok: {
      name: 'TikTok', titleHints: ['Title'], titleSelectors: ['input[placeholder*="Title"]'],
      bodyHints: ['Caption', 'Describe', 'Description'],
      bodySelectors: ['[contenteditable="true"][data-e2e*="caption"]'], tagHints: ['Hashtag', 'Tags'],
    },
    x: {
      name: 'X', titleHints: [], bodyHints: ['What is happening', '有什么新鲜事'],
      bodySelectors: ['[data-testid="tweetTextarea_0"][contenteditable="true"]'], tagHints: [],
    },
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
      titleSelectors: ['input[placeholder*="填写标题"]'],
      bodyHints: ['填写正文', '正文描述', '描述', '正文'],
      bodySelectors: ['textarea[placeholder*="正文"]'],
      tagHints: ['话题', '标签'],
    },
    bilibili: {
      name: 'B站',
      titleHints: ['稿件标题', '标题'],
      titleSelectors: ['input[placeholder*="稿件标题"]', 'input[placeholder*="填写标题"]'],
      bodyHints: ['简介', '描述'],
      bodySelectors: ['textarea[placeholder*="简介"]'],
      tagHints: ['标签', '话题'],
    },
    zhihu: {
      name: '知乎',
      titleHints: ['视频标题', '填写标题', '标题'],
      titleSelectors: ['input[placeholder*="视频标题"]', 'input[placeholder*="填写标题"]'],
      bodyHints: ['视频简介', '简介', '描述'],
      bodySelectors: ['textarea[placeholder*="视频简介"]'],
      tagHints: ['话题', '标签'],
    },
    youtube: {
      name: 'YouTube',
      titleHints: ['Title', '标题'],
      titleSelectors: ['#title-textarea [contenteditable="true"]', '#title-textarea textarea'],
      bodyHints: ['Description', '说明', '描述'],
      bodySelectors: ['#description-textarea [contenteditable="true"]'],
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

  function findField(hints, { kinds = ['input', 'textarea'], extraSelectors = [], exclude = [] } = {}) {
    // 策略1：平台专属选择器
    for (const sel of extraSelectors) {
      const el = [...document.querySelectorAll(sel)].find((node) => visible(node) && !exclude.includes(node));
      if (el) return el;
    }
    const pool = [];
    if (kinds.includes('input')) pool.push(...document.querySelectorAll('input:not([type="file"]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"])'));
    if (kinds.includes('textarea')) pool.push(...document.querySelectorAll('textarea'));
    if (kinds.includes('editable')) pool.push(...document.querySelectorAll('[contenteditable="true"]'));
    const cands = pool.filter((el) => visible(el) && !exclude.includes(el));
    // 策略2：placeholder / aria-label 精确包含关键词（按 hints 顺序优先）
    for (const hint of hints) {
      const hit = cands.find((el) => {
        return ['placeholder', 'aria-label', 'title'].some((attr) =>
          norm(el.getAttribute(attr)).toLowerCase().includes(hint.toLowerCase()));
      });
      if (hit) return hit;
    }
    // 策略3：附近标签文案包含关键词
    for (const hint of hints) {
      const hit = cands.find((el) => labelText(el).toLowerCase().includes(hint.toLowerCase()));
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
    // 封面必须有明确的图片类型，避免把图片交给视频或其他上传框。
    if (kind === 'video') return inputs[0];
    return null;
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

  // 只在输入框关联的候选列表或标签列表中查找。
  const tagText = (s) => norm(s).replace(/^#+/, '').replace(/#$/, '').toLowerCase();
  const chipSelectors = {
    channels: '.topic-chip, .topic-tag, [data-tag]',
    tiktok: '.tag-chip, .topic-chip, [data-tag]',
    douyin: '[data-tag], .topic-tag, .topic-chip',
    xiaohongshu: '[data-tag], .topic-tag, .topic-chip',
    bilibili: '.tag-item, .tag-chip, [data-tag]',
    zhihu: '.TopicLink, .topic-chip, .topic-tag, [data-tag]',
    youtube: 'ytcp-chip, .tag-chip, [data-tag]',
  };
  function countTagChips(platform, tag) {
    return [...document.querySelectorAll(chipSelectors[platform])].filter((el) =>
      visible(el) && tagText(el.textContent) === tagText(tag) &&
      !el.matches('input, textarea, [role="option"]') &&
      !el.closest('[role="listbox"], [role="menu"]')
    ).length;
  }
  function findTagOption(input, tag) {
    const ids = ((input.getAttribute('aria-controls') || '') + ' ' +
      (input.getAttribute('aria-owns') || '')).trim().split(/\s+/).filter(Boolean);
    const roots = ids.map((id) => document.getElementById(id)).filter(Boolean);
    if (!roots.length) roots.push(...document.querySelectorAll('[role="listbox"], .topic-suggestion, .tag-suggestions'));
    const options = roots.flatMap((root) =>
      [...root.querySelectorAll('[role="option"], .topic-item, .suggestion-item, .tag-suggestion')]);
    const matches = options.filter((el) => visible(el) && tagText(el.textContent) === tagText(tag));
    return matches.length === 1 ? matches[0] : null;
  }
  function selectOption(el) {
    for (const type of ['mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, button: 0 }));
    }
  }
  async function fillTags(platform, adapter, tags, excluded) {
    const results = [];
    for (const tag of tags) {
      const input = await waitFor(() => findField(adapter.tagHints, {
        kinds: ['input'], exclude: excluded,
        extraSelectors: platform === 'youtube' ? ['#tags-container input'] : [],
      }), 3000, 150);
      if (!input) { results.push({ tag, ok: false, reason: '找不到标签框' }); continue; }
      const before = countTagChips(platform, tag);
      if (before) { results.push({ tag, ok: true, reason: '已有标签' }); continue; }
      input.focus();
      setNativeValue(input, '');
      for (const char of Array.from(tag)) {
        if (!input.isConnected) break;
        const value = input.value + char;
        const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: char }));
        await sleep(100);
      }
      const option = await waitFor(() => findTagOption(input, tag), 3000, 150);
      if (option) {
        selectOption(option);
      } else if (platform === 'youtube' || platform === 'bilibili') {
        // 独立标签框允许回车提交，结果仍须通过标签元素校验。
        input.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true,
        }));
        input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      } else {
        results.push({ tag, ok: false, reason: '没有唯一匹配的联想项' });
        continue;
      }
      const confirmed = await waitFor(() => countTagChips(platform, tag) > before, 3000, 150);
      results.push({ tag, ok: !!confirmed, reason: confirmed ? '已检测到标签' : '未检测到标签，请手动确认' });
    }
    return results;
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
      () => findField(adapter.titleHints, { kinds: ['input', 'textarea', 'editable'], extraSelectors: adapter.titleSelectors || [] }),
      receivedFiles.video ? 45000 : 8000
    );

    // 3) 标题
    if (data.title && payload.platform !== 'x') {
      if (!titleEl) log('标题', 'error', '找不到标题框，未填写');
      else log('标题', fillText(titleEl, data.title) ? 'ok' : 'error', data.title);
    } else log('标题', 'skip', 'publish.json 未提供');

    // 4) 正文与标签分别处理。
    const tags = (data.tags || []).map((t) => String(t).replace(/^#/, '')).filter(Boolean);
    const tagEl = tags.length ? findField(adapter.tagHints, { kinds: ['input'], exclude: [titleEl] }) : null;
    const body = payload.platform === 'x' ? [data.title, data.body, ...tags.map(t => '#' + t)].filter(Boolean).join(' ') : (data.body || '');
    if (body) {
      const bodyEl = await waitFor(() => findField(adapter.bodyHints, { kinds: ['textarea', 'editable', 'input'], extraSelectors: adapter.bodySelectors, exclude: [titleEl, tagEl] }), 12000);
      if (!bodyEl || bodyEl === titleEl) log('正文', 'error', '找不到正文框，未填写');
      else log('正文', fillText(bodyEl, body) ? 'ok' : 'error', `${body.length} 字`);
    } else log('正文', 'skip', 'publish.json 未提供');

    // 5) 逐个输入、选联想并验证标签元素。
    if (tags.length && payload.platform !== 'x') {
      const results = await fillTags(payload.platform, adapter, tags, [titleEl]);
      for (const result of results) {
        log('标签', result.ok ? 'ok' : 'error', `${result.tag}：${result.reason}`);
      }
    }

    // 6) 封面
    if (receivedFiles.cover) {
      const input = await waitFor(() => findFileInput('cover'), 5000);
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
