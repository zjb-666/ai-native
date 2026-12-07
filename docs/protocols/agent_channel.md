# Agent Channel Protocol

独立可实现：任意 Runtime Sidecar 只要遵守本协议即可接入。

## 入站（平台 → 插件）

- `inbound_user`
- `approval_result`
- `cancel`

## 出站（插件 → 平台）

- `stream_partial`（仅扇出；API 500ms 节流落快照）
- `stream_final`（正式落库）
- `tool_event`
- `approval_request`
- `error`
- `file_ref`

## 字段

见 `@nativeoffice/protocol` 的 `Envelope`。

## Git 凭据

禁止把 PAT 写入聊天。使用 `secretRefId` 调 `POST /api/v1/internal/credentials/resolve`。
