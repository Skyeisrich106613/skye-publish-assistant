# 审计报告：麦田发布助手（只读）+ 本扩展权限清单

审计日期：2026-12-20 凌晨。对象：https://github.com/CzzzzzzJ/mdldm-maitian-publisher
方式：浅克隆后只读查看源码文本，未运行其任何代码。版本：仓库 HEAD d98f9ec（2026-12-01），manifest 版本 0.5.1，Apache-2.0。

## 麦田是怎么做的

- 形态：Manifest V3 扩展，侧边栏 UI（sidePanel），background service worker 调度，各平台一个适配器文件（lib/platforms/*.js：抖音/小红书/B站/视频号/X/YouTube/Instagram）。
- 核心驱动是 **chrome.debugger（CDP，Chrome 调试协议）**，不是普通 content script：
  - 传文件：`DOM.setFileInputFiles` 直接把本地文件**绝对路径**交给上传框，大视频不经过 JS 内存，所以 1.5GB 成片也不卡。代价：需要 `debugger` 权限，运行时浏览器顶部会出现「正在调试此浏览器」提示条。
  - 填文字：`Input.insertText` + 真实按键/鼠标事件，模拟真人输入，富文本编辑器和话题联想下拉更吃这一套（注释里写明抖音话题联想项 2026-11-12 起只认真实鼠标点击）。
  - 找元素：`Runtime.evaluate` 在页面里执行表达式定位，适配器里写死了各平台当前的选择器（如抖音标题 placeholder、封面弹窗输入框的区分逻辑），并有读回校验（标题填完读回来对不上就报异常）、话题同名匹配、定时发布等细节。页面改版时这些选择器会失效，需要持续维护——README 和代码注释都承认这一点。
- 只填写不点发布：适配器流程止于填表/封面/定时，未见点击发布按钮的代码；状态以日志/异常列表呈现。
- cookie：源码中未发现读取 cookie 的代码（grep cookie 无命中），不导出登录态。

## 外传 / 遥测

- **有外传通道，且新版强制账号**：lib/aicopy.js 会向作者站点 https://www.mdldm.club 发请求——设备授权拿 token、「AI 写文案」时把视频素材文字（标题/口播稿等）发到该站生成文案。docs/privacy.md（2026-12-01 更新）明说 0.7.0 起**必须连接知识站账号**才能用，每 7 天向该站核对一次连接；填写过程本身不外传。注意开源仓库 manifest 仍是 0.5.1，商店版更新且源码在会员仓库，开源版与商店版行为不完全一致。
- lib/devbridge.js：轮询 http://127.0.0.1:8765 本地桥接服务（开发调试用），manifest 也申请了 localhost host 权限。普通用户用不到，但它是一个本地指令通道，审计时值得注意。
- 未见第三方统计/遥测 SDK。

## 结论（为什么自研而不是直接装它）

1. 模式本身是对的：只填写、你点发布、不碰 cookie，账号风险低。
2. 但新版强制连作者账号 + AI 文案外传素材，与「数据不出本机」的预期不符；开源版停在 0.5.1 不再更新。
3. 它不支持知乎。
4. `debugger` 权限威力大（可执行任意页面 JS、读页面内容），把这种权限给第三方扩展需要完全信任作者持续更新的代码。

## 本扩展（multi-publish-assistant）权限清单

| 权限 | 用途 | 说明 |
|---|---|---|
| sidePanel | 侧边栏界面 | 选文件、勾平台、看状态卡 |
| scripting | 向上传页注入 content.js | 只在你点「填写」时注入 |
| tabs | 打开各平台上传页、与页面通信 | 不读取浏览历史 |
| storage | 预留保存设置 | MVP 暂未实际写入 |
| host_permissions（5 平台域名） | 允许在这些创作者后台页面注入填写 | 抖音/小红书/B站/知乎/YouTube，不含其他站点 |

刻意**不申请**的权限：`debugger`（不用 CDP，代价是大视频经内存分片、建议 500MB 内）、`cookies`（绝不读登录态）、`<all_urls>`、任何远程服务器域名（零外传、零遥测、无账号）。

## 与麦田的取舍差异

- 填文字：本扩展用 DOM 原生 setter + input/change 事件、contenteditable 用 execCommand insertText；不如 CDP 真实按键「像真人」，个别平台话题联想可能不触发——状态卡会提示核对，标签默认拼进正文兜底。
- 传文件：本扩展把用户在侧边栏选的文件分片传给 content script，用 DataTransfer 赋值给上传框；不如 CDP 交路径省内存，但不需要 debugger 权限、不需要知道文件绝对路径。
- 找字段：多策略兜底（平台选择器 → placeholder/aria-label → 附近标签文案），找不到明确报异常，绝不乱填；同样受页面改版影响，需真机验证后按平台微调选择器。
