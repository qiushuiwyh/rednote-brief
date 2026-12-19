# 半刻的 Mac 工具

想独立运行半刻，请直接[下载并安装 Mac 预览版](desktop/README.md)。以下脚本适用于网页版和 Chrome 扩展。

## 桌面快捷方式

只想试用时，直接[打开网页版](https://qiushuiwyh.github.io/rednote-brief/)。要在桌面放一个图标，解压[完整安装包](https://github.com/qiushuiwyh/rednote-brief/releases/latest/download/rednote-brief.zip)，在 Finder 中双击 `mac/create-shortcut.command`。脚本会在本机创建「半刻.app」，不会覆盖同名文件。

- 安装过[本机助手](../bridge/README.md)时，快捷方式会打开 Chrome 扩展版的关联搜索。请使用已安装半刻的 Chrome 用户配置，并保留加载扩展的目录。
- 尚未安装助手时，快捷方式会用默认浏览器打开网页版。若已装扩展但不使用助手，可以在项目根目录的终端执行 `./mac/create-shortcut.command --extension-id 扩展ID`。请将「扩展ID」替换成 `chrome://extensions` 显示的半刻 ID。
- 希望始终打开网页版时，可执行 `./mac/create-shortcut.command --web`。更换入口或扩展 ID 时，先移走原来的快捷方式再创建。移除快捷方式不会卸载扩展或清空设置。

快捷方式只记录目标地址，不包含登录信息。请勿分享本机生成的扩展版快捷方式，其他人的扩展 ID 可能不同。

## 截图速读

将自己选定的多张截图整理成一份 Markdown 阅读稿。需要 macOS 13 或更高版本的系统组件 Apple Vision 和 `osascript`，无需下载模型、安装开发工具或设置 API 密钥。

1. 把手机截图传到 Mac，先裁掉私信、通知和账号信息。
2. 在 Finder 双击 `capture.command`，选择一张或多张图片，再选择新文件名和保存位置。请将本目录中的两个脚本保存在一起。
3. 检查文件内容和敏感信息，再把阅读稿发给 ChatGPT。文件开头已包含总结要求。想核对有疑问的图表或数字时，可附上对应原图。

脚本仅运行本机文字识别，不访问小红书，不登录账号，不主动联网。若存放在云盘同步目录，文件仍可能被系统同步。建议选择本地文件夹。

### 命令行

在本目录运行以下命令。可以将图片从 Finder 拖到终端输入路径。需要固定截图顺序时按顺序指定路径。

```sh
./capture.command --output "阅读稿.md" "截图 1.jpg" "截图 2.png"
```

如文件名已存在，工具会停止。没有可识别文字时不会生成文件。部分图片识别失败时会按序号注明。若下载后执行权限丢失，可检查脚本后在本目录运行 `chmod +x capture.command`。

识别稿只包含可读文字，可能混入界面按钮和评论。不要把识别结果当作完整原帖，尤其要复核分数、论文题目和多栏表格。
