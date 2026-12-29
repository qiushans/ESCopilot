# 第一次使用 E&S Copilot

[中文首页](README.zh-CN.md) · [English guide](START.md)

## 1. 下载与启动

下载 [Windows x64 便携包](https://github.com/qiushans/ESCopilot/releases/download/v0.1.0/ESCopilot-0.1.0-win-x64-portable.zip) 和 [校验文件](https://github.com/qiushans/ESCopilot/releases/download/v0.1.0/SHA256SUMS.txt)。在下载目录打开 PowerShell，执行：

```powershell
Get-FileHash .\ESCopilot-0.1.0-win-x64-portable.zip -Algorithm SHA256
```

与校验文件中 **portable.zip 对应行**比较，不区分大小写。不一致就不要运行。当前版本未签名，校验值能核对文件完整性，不代表发布者身份已认证。将整个压缩包解压到新文件夹，双击 `ESCopilot.exe`，不要单独移走程序。源码压缩包不是便携版。

只想先看看界面，可在 **Live → Add manual transcript → Add** 输入虚构例句。不需要麦克风或语音密钥。已接入的推理服务可能自动收到文本并翻译。

## 2. 文字和语音分开设置

打开 **Settings → Provider Setup**，按需要选择。服务需自行开通，可能另行收费。

| 需要什么 | 怎样设置 |
|---|---|
| 翻译、大意和回复 | 单独安装官方 Codex 客户端并确认可执行文件可用。在 **New-session provider** 选 **Codex App Server / ChatGPT**。如有改动先点 **Save reasoning settings**，再点 **Sign in with ChatGPT** 和 **Test Reasoning Connection**。核对 **Current session provider** 或新建会话。 |
| 改用自有推理服务器 | 选 **Home Qwen**，填写兼容服务地址、模型名和必要的凭据，点 **Save Settings**。在 **Advanced Diagnostics** 检查连接。 |
| Groq 语音转写 | 填入 **Groq API key**，点 **Save Settings**，再点 **Test Groq API**。在 Live 音频设置选 **Groq turbo**。 |
| 改用 OpenAI 语音转写 | 在 Settings 显示的生效配置文件 `.env` 中设置 `OPENAI_API_KEY`，重启后选 **OpenAI GPT Transcribe**。这与 ChatGPT 登录是两件事。 |

接入后可试试[首页的虚构例句](README.zh-CN.md)。不要在公开提问、截图或录屏里放密钥。

## 3. 开始一次模拟会议

1. 在 **Settings → Audio & Testing** 点 **Check audio devices** 和 **Run readiness check**。
2. 打开 **Live → Audio details** 齿轮。面对面选 **In-person**（麦克风），线上只听电脑声音选 **Video meeting**，两路都要选 **Both**。核对音源勾选、语言和 **Auto analyze**。一支麦克风无法可靠区分说话人。
3. 录音和上传前取得同意。点一次 **Start**，说一段测试英文。字幕分段出现，翻译与大意可能先后完成。**Stop** 停止录音；**End Session** 还会生成会后总结，前往 **Summary** 核对。

## 常见问题

| 现象 | 先检查 |
|---|---|
| 没有文字 | 没有电平时检查音源、Windows 麦克风权限和设备列表。有电平时测试转写服务的密钥。 |
| 有文字但没有译文或建议 | 中文不重复翻译。英文请检查 **Translations**、当前推理服务连接，再点 **Refresh** 更新大意。 |
| 总结为空 | 确认已有有效转写。恢复推理连接后，在 **Summary** 重新生成。 |

## 保存与换机

云端转写服务接收音频片段；远端推理服务可能收到文本、上下文、更正和草稿。调试留存默认关闭，但异常退出可能留下临时音频。

历史记录保存在本机，不在 ZIP 内。只有部分字段加密。默认密钥绑定当前 Windows 账户和电脑，保留数据库旁的密钥文件，不要更换已有的手动密钥。换机前在原电脑从 **Summary** 导出，或运行 `ESCopilot Emergency Export.cmd`。导出文件和 `.env` 都是明文，请单独保护。[隐私与恢复说明](../SECURITY.md)
