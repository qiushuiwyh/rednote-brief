# 半刻 · Mac 预览版

**[下载 Mac 版 v0.11.0 ↓](https://github.com/qiushuiwyh/rednote-brief/releases/download/v0.11.0/Halftick-0.11.0-arm64.dmg)**　·　[发布记录](https://github.com/qiushuiwyh/rednote-brief/releases/tag/v0.11.0)　·　[打开网页版](https://qiushuiwyh.github.io/rednote-brief/)

适用于 Apple 芯片的 Mac，最低部署目标为 macOS 14。可以从苹果菜单的「关于本机」查看芯片和系统版本。Intel Mac 或不希望安装预览软件的用户可直接使用网页版。

## 安装与首次打开

1. 下载上述磁盘映像（7.9 MiB），双击打开，将「半刻」拖到「应用程序」。不需要解压源代码或安装开发工具。
2. 推出磁盘映像，从「应用程序」中打开「半刻」。普通搜索只需要网络连接。
3. 试搜「KV Cache 是什么？」。点来源数量切换平台，点标题查看原文，点「导出」保存简报。

**本版只有本机临时签名，尚未使用 Developer ID 签名或经 Apple 公证。** macOS 可能阻止首次打开。如果系统提示无法验证开发者，请先确认文件来自本仓库的 [GitHub Releases](https://github.com/qiushuiwyh/rednote-brief/releases/tag/v0.11.0)，核对下面的校验值。只有在确认来源可信、理解风险且设备允许时，才按 [Apple 官方指引](https://support.apple.com/zh-cn/102445)前往「系统设置 → 隐私与安全性」，找到半刻并选择「仍要打开」。如果文件已损坏、校验不符或系统报告恶意软件，请停止安装。

<details>
<summary>可选 · 如何核对安装包</summary>

假设文件保存在「下载」文件夹，在终端运行

```sh
shasum -a 256 ~/Downloads/Halftick-0.11.0-arm64.dmg
```

比对输出开头的 SHA-256 值。它能帮你核对文件是否与此版本一致，无法确认开发者身份。

```text
0dfc7ff7a9eec2dee90927cee8de17276d42ffaaf69ffacc5a9d2a87353f857a
```

</details>

## 更新与卸载

本预览版没有自动更新。请先退出半刻，再从 GitHub 下载新版本并替换应用。若有之前的同名 Chrome 快捷方式，可改名保留。卸载时退出半刻并移除「应用程序」中的半刻，已导出的文件仍会保留。

## 使用

打开后直接搜索。默认从 GitHub、Hacker News 和维基百科中精选最多 5 条。点来源数量可以增加 Stack Overflow 或 Google。

搜索社交内容时先选小红书、知乎或 X，再在「社交平台」旁选择 Google 或 Bing。只有选中的引擎收到限定网站和检索词。另行勾选 Google 时还会在 Google 上检索普通网页。系统只接受匹配目标站点的公开摘要，可能漏收。显示 0 条代表没有获得匹配的公开结果。点原文会打开系统默认浏览器。

普通搜索不需要 Chrome、Python 或 Codex。要使用深读，在本机安装并登录支持的 Codex 客户端，再打开「Codex 深读」。一次搜索通常会调用两次模型。只传入话题和精选摘录，主动勾选后也会传入关注点。模型、来源等偏好独立保存。应用不导入浏览器登录信息。

## 从源码构建

构建机需要 Apple 芯片、匹配的 Swift 和 macOS SDK、Python 3、uv。在仓库根目录运行以下命令，使用一个新的输出目录。

```sh
mac/desktop/build.sh /tmp/halftick-release
```

可用 SDKROOT 指定本机与 Swift 版本匹配的 SDK。构建会将单独的 Python 运行环境与原有的 Codex 接口一起打包。仅本地应用页面能访问原生接口，独立搜索视图使用临时存储。

开发验证可设置 CHECK=1 并另选输出目录，启动该检查版会发起公开样例搜索并自动退出。只有另设 TEST_READ=1 时才会请求一次本地 Codex 短解读。请勿分发检查版。
