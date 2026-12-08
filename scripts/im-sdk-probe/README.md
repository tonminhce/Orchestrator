# IM SDK Probe Module

This directory is a standalone Go module (`agentflow/scripts/im-sdk-probe`) used to pin and verify the third-party SDK versions evaluated in the enterprise IM proposal (see Section 8 of `docs/proposals/enterprise-im.md`). It is not included in the main module's `go.mod`; the main module adds dependencies only when an adapter actually uses an SDK.

```bash
cd scripts/im-sdk-probe
go vet ./... && go test -count=1 -v ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 ./...
```

When upgrading either SDK, update the version here first and re-run; if conclusions change, update Section 8 of the proposal accordingly.

## Feishu `github.com/larksuite/oapi-sdk-go/v3@v3.13.0`

`TestFeishuStartStopsOnContextCancel`: `ws.Client.Start(ctx)` blocks while running and returns `context canceled` when the context is cancelled. In the same file, `feishuSurface` verifies at compile time the interfaces needed in Phase E: message receive event headers (`app_id`, `tenant_key`, `event_id`), `uuid` for Message Reply/Create, and `Query` for `tenant/v2`.

## DingTalk `github.com/open-dingtalk/dingtalk-stream-sdk-go@v0.9.1`

Conclusion: **Do not use `StreamClient`'s connection loop**. Phase F implements a minimal connection layer directly in the main module, reusing only endpoint acquisition, `payload` frame codec, and the `chatbot.BotCallbackDataModel` event model.

### Crash Reproduction

`TestDingTalkPongTimeoutThenFrame` runs `TestDingTalkPongTimeoutChild` in a subprocess and asserts that the subprocess exits with this panic.

1. A local HTTP server mocks `POST /v1.0/gateway/connections/open`, returning an endpoint pointing to a local WebSocket.
2. Point `WithOpenApiHost` to the local server with `WithKeepAlive(3s)` and `WithAutoReconnect(false)`, register a bot callback, and call `Start`.
3. The server swallows pings and sends no pongs. After 3 seconds the SDK sends a ping, and 5 seconds later detects a pong timeout, causing `processLoop` to return.
4. At second 10, the server pushes a text message frame.
5. The process exits with `panic: send on closed channel` (exit status 2).

To inspect the stack trace alone:

```bash
DT_CHILD=1 go test -count=1 -run TestDingTalkPongTimeoutChild -v ./...
```

```text
panic: send on closed channel

goroutine 20 [running]:
github.com/open-dingtalk/dingtalk-stream-sdk-go/client.(*StreamClient).processLoop.func6()
	$GOMODCACHE/github.com/open-dingtalk/dingtalk-stream-sdk-go@v0.9.1/client/client.go:165 +0x9b
created by github.com/open-dingtalk/dingtalk-stream-sdk-go/client.(*StreamClient).processLoop in goroutine 19
	$GOMODCACHE/github.com/open-dingtalk/dingtalk-stream-sdk-go@v0.9.1/client/client.go:156 +0x2c5
```

### Source Locations (`client/client.go`)

| Line | Code | Issue |
| --- | --- | --- |
| 147-149 | `defer close(closeChan)`, `close(pongChan)`, `close(readChan)` | Closes all three channels when `processLoop` returns |
| 156-168 | Read goroutine `for { ReadMessage(); readChan <- message }` | No exit signal; keeps reading while the connection remains open |
| 182-197 | Spawns goroutine after ping; sends `closeChan <- struct{}{}` if no pong within 5s | Timeout only makes the main loop return without closing `cli.conn` |
| 198-199 | `case <-closeChan: return` | Main loop return triggers the closes at lines 147-149 |
| 165 | `readChan <- message` | Connection is still readable, so the next frame writes to a closed channel; panic occurs inside the SDK goroutine, uncaught by `processLoop`'s `recover`, crashing the process |

The same path also has sends to closed channels at line 152 (pong handler) and lines 161 and 194, which also panic.

### Other Reasons Not to Adopt

| Location | Issue |
| --- | --- |
| `Start` (line 74+) | Internal `dialer.Dial` does not accept a context; stopping may hang while connecting |
| `reconnect` (line 275+) | Infinite retries on `context.Background()`; may still reconnect after `Close` |
| `chatbot/chatbot_replier.go` `ReplyMessage` | Default redirect policy, fixed 5-second timeout, does not close body on 200 response |

### Requirements for Self-Implemented Phase F

Follow the official Stream protocol to cover: endpoint authentication (`connections/open` to exchange endpoint and ticket), server `SYSTEM/ping` responses and client WebSocket heartbeat, context cancellation, `SYSTEM/disconnect` and backoff reconnection after disconnect, and acknowledgements after each `CALLBACK` frame is persisted. Tests cover late frames after pong timeout, frames during close, and cancellation during dial and reconnect—all requiring the process not to exit, and the connection loop to terminate cleanly on time and recover.

Implementation location: `internal/botinteraction/channel_dingtalk.go`. Single-process tests `TestDingTalkStream*` (run 3 rounds with `-race`) cover ping/pong, 200/500 acks, persistence timeouts, `disconnect`, late frames after heartbeat timeout, frames during close, and cancellation; multi-process fault test `TestDingTalkFaultMySQL` case D3 reproduces "gateway stops returning pong then pushes a late frame" in a real subprocess, where the receiver process stays alive and reconnects automatically.

This probe will fail once fixed upstream (when the panic no longer reproduces), at which point re-evaluate whether to switch to `StreamClient`.
