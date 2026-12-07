# Gateway WebSocket Protocol

- Path: `/ws`
- Auth: first frame `auth` with JWT (user) or `bot_id`+`bot_key` (agent)
- Heartbeat: `ping`/`pong` every 30s
- Envelope: see `@nativeoffice/protocol`
- Compatibility: `protocol_version` N and N-1

Client roles:

- **user**: may `subscribe` to `user:{id}`, `conversation:{id}`, `task:{id}`
- **bot**: receives `inbound_user`, `approval_result`, `cancel`; sends stream/tool/approval frames
