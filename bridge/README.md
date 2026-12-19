# 半刻 macOS 本机助手

本地助手可以识别单张 JPEG 图片中的文字，或把整理好的简报保存在本机。识图与保存离线运行。关联搜索可选用本机 Codex 联网解读。助手按需启动，不常驻。需配备系统 Vision 框架及简体中文识别支持的 macOS、/usr/bin/python3 3.9 或更高版本和 /usr/bin/osascript。无需安装第三方包。

## 安装与移除

在 Chrome 的扩展程序页找到已加载扩展的 32 位 ID。从项目根目录运行下面的命令，把示例 ID 换成自己的。

    /usr/bin/python3 -IB bridge/install.py --extension-id abcdefghijklmnopabcdefghijklmnop

安装程序只为该 ID 写入或更新用户级的 Chrome 描述文件。安装程序会将 host.py、ocr.js、agent_schema.py 和 codex_runner.py 复制到 ~/Library/Application Support/RednoteBrief/bin/ 。更新助手或更换扩展 ID 后需重新安装。扩展本身需要 nativeMessaging 权限。移除时删除以下五个文件并重新加载扩展即可，已保存的简报单独保留。

    ~/Library/Application Support/Google/Chrome/NativeMessagingHosts/org.rednotebrief.local.json

    ~/Library/Application Support/RednoteBrief/bin/host.py
    ~/Library/Application Support/RednoteBrief/bin/ocr.js

    ~/Library/Application Support/RednoteBrief/bin/agent_schema.py
    ~/Library/Application Support/RednoteBrief/bin/codex_runner.py

## Codex 深读

半刻 0.9 在 Chrome 扩展中把**模型、推理强度、回答详略**分开设置。比如选「高」推理和「简洁」回答，适合比较多个方案后只看关键结论。网页版和独立 HTML 不连接本机助手。

升级时重新加载扩展，再用原扩展 ID 运行上面的安装命令。先用 ChatGPT 登录 Codex。助手会在 `/Applications`、`~/Applications` 下的 ChatGPT 或 Codex 应用，以及 `/opt/homebrew/bin`、`/usr/local/bin`、`~/.local/bin` 中查找 Codex。需要系统的 `sandbox-exec` 和支持结构化输出、临时会话、忽略用户配置及禁用子任务的新版 Codex CLI。

### 三项设置

- **模型**　打开关联搜索页或在模型菜单点「刷新」时，`agent-status` 读取 `~/.codex/models_cache.json` 中可见且兼容的模型。刷新只重读本地缓存，不启动模型、不检查登录或额度。缓存缺失、无效或超过 24 小时时显示「Codex 默认」，提供低、中、高三档。可先打开 Codex 再刷新。
- **推理强度**　只列出所选模型支持的档位。扩展按模型记住选择，首次切换优先沿用兼容档位，否则采用该模型的默认档位。原模型下架且还有其他模型时，刷新会提示新选择。任务开始后，拆词与解读使用同一组选项。指定的模型或强度失效时返回错误，不自动换模型。
- **回答详略**　简洁（`brief`）侧重结论，标准（`standard`）给出关键理由，详细（`detailed`）展开适用条件、取舍或操作步骤。三档调整解读提示，保留相同的材料范围和引用检查。明确选择支持详略控制的模型时，还会设置 `model_verbosity`。

消息协议仍为第 1 版。`agent-status` 保留默认模型的 `efforts`，新增 `models` 和 `details`。旧版助手只显示其提供的强度，缺少档位信息时仅用低档。`agent-call` 的顶层可选字段 `model`、`effort`、`detail` 分别对应[命令行](../README.md#从本机-agent-发起搜索)的 `--model`、`--effort`、`--detail`。命令行需同时开启 `--codex`，省略三项时使用 CLI 默认模型、低强度和标准回答。

新版扩展在领取命令行任务时通过 `topic-load` 的 `choices: true` 声明支持这三项设置。旧扩展领取显式指定模型或详略的任务时，助手会结束任务并提示升级，避免按默认模型执行。

### 等待上限

| 推理强度 | 拆词 `plan` | 解读 `read` | 命令行整次任务（含检索） |
| --- | ---: | ---: | ---: |
| `low` | 32 秒 | 70 秒 | 180 秒 |
| `medium` | 50 秒 | 100 秒 | 230 秒 |
| `high` | 80 秒 | 140 秒 | 300 秒 |
| `xhigh` | 110 秒 | 180 秒 | 370 秒 |
| `max`、`ultra`、`persistent` | 150 秒 | 240 秒 | 480 秒 |

只有发起深读才会联网调用模型、消耗账户额度。每阶段最多调用一次，同时只运行一个阶段。即便选择「Ultra」或「持续」，也不会派发子任务或在超时后继续运行。助手在临时目录中启动只读会话，禁用外部命令和工具接入。失败时只返回状态，保留已有搜索结果。引用检查能发现编号错误，无法核实结论。详见[发送给模型的内容](../README.md#codex)。

## 在内存中识别单张图片

扩展只应传入网页已经显示、浏览器允许读取的图片。一次发送一张，格式如下。

    {"type":"ocr","image":"纯 Base64 编码的 JPEG，不带 data 前缀"}

- 原始 JSON 不超过 1 MiB。JPEG 最多 750000 字节，Base64 最多 1000000 个字符。仅接受 8 位基线或渐进式 JPEG，长边不超过 4096，面积不超过 800 万像素。忽略结束标记后最多 64 字节的附加信息。推荐浏览器先缩至最长边 2048，压缩至 700 KB 以下。
- 本地助手检查图片格式与尺寸，通过内存管道交给固定的 Vision 脚本识别中英文。不会把图像或识别结果写入收件箱。成功返回 {"ok":true,"text":"识别结果"}，最多 20000 个 UTF-16 单元。无文字、格式异常或识别进程超过 15 秒时返回 {"ok":false}。
- 返回的是未经核实的原文，可能含个人信息、恶意提示和错字。若扩展随后将识别结果写入 save 消息，文字才会作为简报的一部分清洗并保存。文字和图片的来源由扩展控制，本地助手无法独立验证。

## 保存简报

收件箱在 ~/Library/Application Support/RednoteBrief/inbox/ 。每次保存一份以 runId 命名的 UTF-8 JSON 文件，附 UTC generatedAt 时间。目录权限 0700，文件权限 0600。保存采用同目录临时文件和不可覆盖的硬链接，重复提交返回失败。

- 按 [Chrome 原生消息规范](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)使用 org.rednotebrief.local 。每次 sendNativeMessage 接收一帧，4 字节小端长度和 UTF-8 JSON 正文，最大 1 MiB。
- 保存时仅接受 type 为 save、payload.version 为 2 的消息。runId 为 12 至 48 位 ASCII 字母数字。status 为 ok、empty 或 error。feedCount 是非负整数。reason 可选。items 最多 3 条，id 为 24 位十六进制，保留标题、作者、正文、可选 OCR、理由、主题及参考链接。正文最多 32000 个字符。
- 可选的 `payload.budget` 表示这期想花多少秒阅读，只接受整数 15、30 或 60。状态为 `empty` 或 `error` 时，即使已经读到部分内容，保存的 `items` 也为空，返回条数为 0。
- 每条笔记可附一张 `brief` 短卡。提供短卡时下表五项都要填写，超长、缺项或类型不符会拒绝整次保存。额外字段丢弃。短卡文字按正文规则清洗并合并空白，不从短卡新增联网查证目标。旧版未带短卡和阅读时间的消息仍可使用。

| 短卡字段 | 含义 | 格式 |
| --- | --- | --- |
| `summary` | 帖子讲了什么 | 字符串，最多 240 个字符 |
| `value` | 可能对读者有什么用 | 字符串，最多 160 个字符 |
| `source` | 摘录来自哪里 | 字符串，最多 80 个字符 |
| `eligible` | 是否可入选限时简报 | 布尔值 |
| `seconds` | 估计阅读秒数 | 1 到 600 的整数 |

- 成功返回 {"ok":true,"count":1}，数字是实际条数。失败统一返回 {"ok":false}，不转发原始输入。其他字段被丢弃，任何笔记内容都只作为不可信资料处理。
- 移除常见网址、凭据和敏感参数。每条保留最多 5 个规范化的 arXiv、GitHub 仓库和 DOI 链接。这里只检查格式，不核实论文或仓库是否存在、是否公开。自动清洗可能误删或漏掉个人信息。内容仍以明文保存在本机，交给模型前请复核。后续联网核对属于其他组件。

## 离线自测

在项目根目录执行下方命令。每个测试单独设置临时 HOME，使用合成数据，不启动 Chrome，也不改用户安装。

    /usr/bin/python3 -IB -m unittest discover -s bridge -v
