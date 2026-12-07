# Cursor Bridge

把 NativeOffice 智能体接到本机 **Cursor Agent**（`@cursor/sdk`），不是桌面 `cursor.exe`（那个只能开窗口，不能对话）。

## 认证（二选一）

1. **API Key**：在 [Cursor Dashboard → Integrations](https://cursor.com/dashboard/integrations) 创建，写入环境变量 `CURSOR_API_KEY`。
2. **浏览器登录**（写入 `~/.cursor/sdk/auth.json`）：

```bash
node plugins/cursor/dist/login.js
```

## 启动

```powershell
$env:NATIVEOFFICE_WS_URL='ws://127.0.0.1:8090/ws'
$env:NATIVEOFFICE_BOT_ID='bot_xxx'
$env:NATIVEOFFICE_BOT_KEY='key_xxx'
$env:CURSOR_CWD='E:\ai-native'          # Agent 工作区
$env:CURSOR_MODEL='composer-2.5'
$env:CURSOR_REPLY_MODE='auto'           # sdk → llm → echo
node E:\ai-native\plugins\cursor\dist\bridge.js
```

Web 通讯录创建类型为 **Cursor** 的智能体 → 点「发消息」即可。

## 回复优先级

1. Cursor SDK Agent（需登录或 `CURSOR_API_KEY`）
2. 可选 OpenAI 兼容 `CURSOR_LLM_*`
3. 本地 echo 兜底
