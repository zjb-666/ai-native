package main

import (
	"bytes"
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/nats-io/nats.go"
	"github.com/redis/go-redis/v9"
)

type Envelope map[string]any

type botConn struct {
	conn *websocket.Conn
	mu   sync.Mutex
}

type Hub struct {
	mu       sync.RWMutex
	bots     map[string]*botConn
	users    map[string]map[*websocket.Conn]struct{}
	redis    *redis.Client
	apiURL   string
	instance string
}

func main() {
	addr := env("LISTEN_ADDR", ":8090")
	redisURL := env("REDIS_URL", "redis://localhost:6379")
	natsURL := env("NATS_URL", "nats://localhost:4222")
	apiURL := env("API_INTERNAL_URL", "http://localhost:8080")
	instance := env("GATEWAY_INSTANCE", "gw1")

	opt, err := redis.ParseURL(redisURL)
	if err != nil {
		log.Fatal(err)
	}
	rdb := redis.NewClient(opt)
	nc, err := nats.Connect(natsURL)
	if err != nil {
		log.Fatal(err)
	}
	hub := &Hub{
		bots:     map[string]*botConn{},
		users:    map[string]map[*websocket.Conn]struct{}{},
		redis:    rdb,
		apiURL:   apiURL,
		instance: instance,
	}

	_, _ = nc.Subscribe("no.message.route", func(msg *nats.Msg) {
		var payload struct {
			BotID    string   `json:"botId"`
			Envelope Envelope `json:"envelope"`
		}
		if err := json.Unmarshal(msg.Data, &payload); err != nil {
			return
		}
		hub.deliverBot(payload.BotID, payload.Envelope)
	})
	_, _ = nc.Subscribe("no.event.conversation", func(msg *nats.Msg) {
		var payload map[string]any
		if err := json.Unmarshal(msg.Data, &payload); err != nil {
			return
		}
		if cid, ok := payload["conversationId"].(string); ok {
			hub.broadcast("conversation:"+cid, payload)
		}
	})
	_, _ = nc.Subscribe("no.approval.requested", func(msg *nats.Msg) {
		var payload map[string]any
		if err := json.Unmarshal(msg.Data, &payload); err != nil {
			return
		}
		if ids, ok := payload["notifyUserIds"].([]any); ok {
			for _, id := range ids {
				if s, ok := id.(string); ok {
					hub.broadcast("user:"+s, payload)
				}
			}
		}
	})

	upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
	http.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte(`{"ok":true,"service":"gateway"}`))
	})
	http.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		go hub.serve(conn)
	})
	log.Printf("gateway listening on %s", addr)
	log.Fatal(http.ListenAndServe(addr, nil))
}

func (h *Hub) serve(conn *websocket.Conn) {
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	conn.SetPongHandler(func(string) error {
		_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))
		return nil
	})

	var role string
	var botID string
	var userID string

	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			break
		}
		var env Envelope
		if err := json.Unmarshal(data, &env); err != nil {
			continue
		}
		// Both browser and bridge clients send JSON heartbeats, not control pongs.
		_ = conn.SetReadDeadline(time.Now().Add(60 * time.Second))
		typ, _ := env["type"].(string)
		if role == "bot" && typ != "ping" {
			log.Printf("bot frame bot=%s type=%s run=%v", botID, typ, env["run_id"])
		}
		switch typ {
		case "auth":
			payload, _ := env["payload"].(map[string]any)
			if bid, ok := payload["bot_id"].(string); ok {
				key, _ := payload["bot_key"].(string)
				if !h.authBot(bid, key) {
					_ = conn.WriteJSON(map[string]any{"type": "auth_fail"})
					return
				}
				role = "bot"
				botID = bid
				h.registerBot(botID, conn)
				_ = h.writeBot(botID, map[string]any{"type": "auth_ok", "role": "bot"})
				h.presence(botID, true)
				go h.drainOutbox(botID)
			} else if token, ok := payload["token"].(string); ok {
				// user token accepted opaquely; client also sends user_id for subscribe demos
				role = "user"
				if uid, ok := payload["user_id"].(string); ok {
					userID = uid
					h.registerUser(userID, conn)
				}
				_ = token
				_ = conn.WriteJSON(map[string]any{"type": "auth_ok", "role": "user"})
			}
		case "subscribe":
			if role != "user" {
				continue
			}
			payload, _ := env["payload"].(map[string]any)
			if ch, ok := payload["channel"].(string); ok {
				h.registerChannel(ch, conn)
			}
		case "ping":
			if role == "bot" && botID != "" {
				_ = h.writeBot(botID, map[string]any{"type": "pong", "ts": time.Now().UTC().Format(time.RFC3339)})
			} else {
				_ = conn.WriteJSON(map[string]any{"type": "pong", "ts": time.Now().UTC().Format(time.RFC3339)})
			}
		case "stream_partial", "stream_final", "approval_request", "tool_event", "error":
			if role != "bot" {
				continue
			}
			// Do not block the read loop on API latency — otherwise bot WS writes stall.
			go h.forwardToAPI(typ, botID, env)
		}
	}

	if role == "bot" && botID != "" {
		h.unregisterBot(botID, conn)
		h.presence(botID, false)
	}
	if role == "user" && userID != "" {
		h.unregisterUser(userID, conn)
	}
}

func (h *Hub) authBot(botID, botKey string) bool {
	body, _ := json.Marshal(map[string]string{"botId": botID, "botKey": botKey})
	resp, err := http.Post(h.apiURL+"/api/v1/internal/agents/auth", "application/json", bytes.NewReader(body))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == 200
}

func (h *Hub) presence(botID string, online bool) {
	body, _ := json.Marshal(map[string]any{"botId": botID, "online": online, "pluginVersion": "0.1.0"})
	_, _ = http.Post(h.apiURL+"/api/v1/internal/agents/presence", "application/json", bytes.NewReader(body))
}

func (h *Hub) registerBot(botID string, conn *websocket.Conn) {
	h.mu.Lock()
	h.bots[botID] = &botConn{conn: conn}
	h.mu.Unlock()
	ctx := context.Background()
	_ = h.redis.Set(ctx, "bot:"+botID, h.instance, 0).Err()
}

func (h *Hub) unregisterBot(botID string, conn *websocket.Conn) {
	h.mu.Lock()
	if bc, ok := h.bots[botID]; ok && bc.conn == conn {
		delete(h.bots, botID)
	}
	h.mu.Unlock()
}

func (h *Hub) registerUser(userID string, conn *websocket.Conn) {
	h.registerChannel("user:"+userID, conn)
}

func (h *Hub) unregisterUser(userID string, conn *websocket.Conn) {
	h.mu.Lock()
	if set, ok := h.users["user:"+userID]; ok {
		delete(set, conn)
	}
	h.mu.Unlock()
}

func (h *Hub) registerChannel(ch string, conn *websocket.Conn) {
	h.mu.Lock()
	if h.users[ch] == nil {
		h.users[ch] = map[*websocket.Conn]struct{}{}
	}
	h.users[ch][conn] = struct{}{}
	h.mu.Unlock()
}

func (h *Hub) writeBot(botID string, v any) error {
	h.mu.RLock()
	bc := h.bots[botID]
	h.mu.RUnlock()
	if bc == nil {
		return errBotOffline
	}
	bc.mu.Lock()
	defer bc.mu.Unlock()
	return bc.conn.WriteJSON(v)
}

var errBotOffline = &hubError{"bot offline"}

type hubError struct{ s string }

func (e *hubError) Error() string { return e.s }

func (h *Hub) deliverBot(botID string, env Envelope) {
	if err := h.writeBot(botID, env); err != nil {
		log.Printf("deliverBot write failed bot=%s err=%v", botID, err)
		return
	}
	if runID, ok := env["run_id"].(string); ok && runID != "" {
		go h.markOutboxDelivered(runID)
	}
}

func (h *Hub) drainOutbox(botID string) {
	resp, err := http.Get(h.apiURL + "/api/v1/internal/outbox/" + botID)
	if err != nil {
		log.Printf("drainOutbox fetch failed bot=%s err=%v", botID, err)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return
	}
	var rows []struct {
		RunID   string          `json:"runId"`
		Payload json.RawMessage `json:"payload"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&rows); err != nil {
		log.Printf("drainOutbox decode failed bot=%s err=%v", botID, err)
		return
	}
	for _, row := range rows {
		var env Envelope
		if err := json.Unmarshal(row.Payload, &env); err != nil {
			continue
		}
		h.deliverBot(botID, env)
	}
	log.Printf("drainOutbox bot=%s count=%d", botID, len(rows))
}

func (h *Hub) markOutboxDelivered(runID string) {
	body, _ := json.Marshal(map[string]string{"runId": runID, "status": "delivered"})
	resp, err := http.Post(h.apiURL+"/api/v1/internal/outbox/ack", "application/json", bytes.NewReader(body))
	if err != nil {
		return
	}
	resp.Body.Close()
}

func (h *Hub) broadcast(channel string, payload any) {
	h.mu.RLock()
	set := h.users[channel]
	h.mu.RUnlock()
	for c := range set {
		_ = c.WriteJSON(payload)
	}
}

func (h *Hub) forwardToAPI(typ, botID string, env Envelope) {
	payload, _ := env["payload"].(map[string]any)
	if payload == nil {
		payload = map[string]any{}
	}
	var (
		url  string
		body []byte
	)
	switch typ {
	case "stream_partial":
		url = h.apiURL + "/api/v1/internal/gateway/stream-partial"
		partial := map[string]any{
			"runId":          env["run_id"],
			"conversationId": payload["conversation_id"],
			"tenantId":       env["tenant_id"],
			"botId":          botID,
			"textDelta":      payload["text_delta"],
		}
		if thinking, ok := payload["thinking"].(bool); ok {
			partial["thinking"] = thinking
		}
		body, _ = json.Marshal(partial)
	case "stream_final":
		url = h.apiURL + "/api/v1/internal/gateway/stream-final"
		finalBody := map[string]any{
			"runId":          env["run_id"],
			"conversationId": payload["conversation_id"],
			"tenantId":       env["tenant_id"],
			"botId":          botID,
			"text":           payload["text"],
		}
		if fileIDs, ok := payload["file_ids"].([]any); ok {
			finalBody["fileIds"] = fileIDs
		}
		body, _ = json.Marshal(finalBody)
	case "approval_request":
		url = h.apiURL + "/api/v1/internal/approvals"
		body, _ = json.Marshal(map[string]any{
			"botId":          botID,
			"conversationId": env["session_id"],
			"runId":          env["run_id"],
			"actionType":     payload["action_type"],
			"actionSummary":  payload["action_summary"],
			"impact":         payload["impact"],
			"suggestedLevel": payload["suggested_level"],
			"command":        payload["command"],
			"paths":          payload["paths"],
		})
	default:
		return
	}
	resp, err := http.Post(url, "application/json", bytes.NewReader(body))
	if err != nil {
		log.Printf("forwardToAPI %s bot=%s err=%v", typ, botID, err)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		buf := make([]byte, 512)
		n, _ := resp.Body.Read(buf)
		log.Printf("forwardToAPI %s bot=%s status=%d body=%s", typ, botID, resp.StatusCode, string(buf[:n]))
	} else if typ == "stream_final" {
		log.Printf("forwardToAPI stream_final ok bot=%s run=%v", botID, env["run_id"])
	}
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}
