# E&S Copilot

[English](../README.md) · [首次使用](START.zh-CN.md) · [隐私与恢复](../SECURITY.md) · [使用许可](../LICENSE)

开英文会时，边听边看中文，遇到不确定的地方，选一句合适的英语追问。由澳大利亚 **Emily&Steve** 开发，适用于 Windows 上的面对面会议和线上通话。

**[直接下载 Windows x64 便携版 · v0.1.0 · 255 MiB](https://github.com/qiushans/ESCopilot/releases/download/v0.1.0/ESCopilot-0.1.0-win-x64-portable.zip)**

[最新版本](https://github.com/qiushans/ESCopilot/releases/latest) · [SHA-256 校验文件](https://github.com/qiushans/ESCopilot/releases/download/v0.1.0/SHA256SUMS.txt) · [FFmpeg 源码与许可](FFMPEG.md)

完整解压后双击 `ESCopilot.exe`，主程序无需另装 Node.js 或 .NET。**当前版本未签名，仅限非商业用途。AI 服务需自行配置。**

## 报价里含加急运费吗？

供应商说周五可以按计划发布，但随后补了一句：加急运费不在报价里。看一遍这段对话，试试在批准订单前怎样问清楚总价。

![30 秒中英双语演示：看译文、核对漏项、选英文回复、查看待办](meeting.gif)

> “Could you confirm the total including express delivery?”
>
> 能否确认一下包含加急运费的总价？

*演示来自桌面软件，使用虚构对话，30 秒为演示时长，并非处理速度。* [实时会议全图](live.png) · [会后复盘全图](summary.png)

## 先不录音，试一句话

1. 打开 **Live → Add manual transcript**，粘贴下面的虚构例句，点 **Add**。手动输入不需要语音识别服务，但已配置的 AI 可能自动收到文本。
   > I'll send the proof today. Express delivery is not included in the quote.
2. 按[首次使用指南](START.zh-CN.md)接入推理服务。左侧看逐段译文，中间 **Current Meaning** 保留大意时间线，也可点 **Refresh** 手动更新。
3. 点 **Generate AI replies**，按 **Alt+1** 到 **Alt+6** 复制对应建议。软件不会替你发送。

需要实时字幕时，[配置语音识别并检查音源](START.zh-CN.md)。中文发言跳过重复翻译。听错了可以「记录更正」，想让建议聚焦某个问题可以「引导 AI」，原始转写仍保留。

## 会后核对：谁来做，什么时候完成？

在 **Summary** 切换中英文，对照完整转写核实决议、任务、负责人、期限和未决问题。可以导出 Markdown、HTML、TXT 或时间线 CSV，也可以去「写作」修改草稿。

<details>
<summary>展开查看会后复盘示例</summary>

![会议总结、明确决议、待办任务、实时大意时间线和完整转写](summary.png)

</details>

## 数据去了哪里？

| 操作 | 数据去向 |
|---|---|
| 使用 Groq 或 OpenAI 转写 | 选定的语音服务接收音频片段。 |
| 翻译、分析、辅助写作 | 配置的模型服务可能收到文字、相关上下文、更正及草稿。 |
| 复盘、导出 | 历史记录存入本机 SQLite。导出文件为可读明文，不是加密备份。 |

录音或把内容交给第三方前，请先取得与会者同意。本地保存不代表全程离线。AI 可能出错，重要事项要核对原话。软件不附带密钥、模型或订阅，服务商可能另行收费。[密钥保护及换机恢复](START.zh-CN.md#保存与换机)

## 源码与授权

[从源码构建](../README.md#build-from-source) · [打包说明](PACKAGING.md) · [第三方组件与声明](DISTRIBUTION.md)

采用 [PolyForm Noncommercial 1.0.0](../LICENSE)，允许按条款进行非商业使用、修改和分发，商业用途须另获 Emily&Steve 授权。咨询授权可开 Issue，请勿附上个人信息或真实会议资料。

Required Notice: E&S Copilot by Emily&Steve, Australia.
