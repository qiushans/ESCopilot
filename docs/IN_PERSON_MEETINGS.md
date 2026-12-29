# 面对面会议

普通会议使用 General（自动判断话题）、In-person（麦克风）、Auto（语言）。一支桌面麦克风不能可靠区分说话人，因此不会把整场发言标成“我方”。法院模式仍禁录；敏感会话请在录音前选隐私模式，模型判断话题不能替代隐私授权。

Live → Audio details → ASR provider：默认是 Groq turbo，也可以选择 OpenAI GPT Transcribe。在普通模式下会记住选择。先征得参会者同意再使用云端转写。音频按片段转写，非中文异步翻译成中文；这是分段字幕，不是逐字同声传译。单独导入文件时，OpenAI 入口仅接受可计时的 PCM16 WAV；其他格式仍可用 Groq。

OpenAI 转写需要专用项目的 `OPENAI_API_KEY`。在 Settings 查看实际使用的 .env 路径，在本机配置后重启。不要把 key 放进聊天、日志或分发包。文本翻译和建议继续使用原有 ChatGPT 登录（Codex）或私有模型，不会自动改用这把 key 调用付费文本 API。

本地账本位于 `%APPDATA%\ESCopilot\openai-asr-budget.sqlite`，与会议记录分开。每次上传前按实际 PCM 时长向上取整到分钟，每分钟预留 USD 0.005，跨 UTC 月界的请求保守地在两个月预留。失败和重试不退回预留。超出 USD 100 或账本不可用时不上传，不会自动把音频转发到另一家。Settings 显示预留额，不是发票金额。不要删除账本。

限额仅针对同一 Windows 用户下使用此版本的请求。不包括其他软件、机器、Groq、第三方代理、税费或订阅。本地限额基于 [GPT-Transcribe 定价](https://developers.openai.com/api/docs/models/gpt-transcribe)，不能代替账户账单限制。建议为专用项目设置费用提醒并核对实际账单。
