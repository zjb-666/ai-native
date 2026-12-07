# Hermes 插件安装

```bash
pnpm --filter @nativeoffice/plugin-hermes build
export NATIVEOFFICE_WS_URL=wss://your-host/ws
export NATIVEOFFICE_BOT_ID=...
export NATIVEOFFICE_BOT_KEY=...
node plugins/hermes/dist/bridge.js
```

正式环境可将本桥接包装为 `hermes plugins install` 目标；通道协议见 `docs/protocols/agent_channel.md`。
