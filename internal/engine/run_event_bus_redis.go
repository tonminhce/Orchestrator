package engine

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	defaultRedisSSEChannel = "agentflow:run_updates"
	redisPubTimeout        = 2 * time.Second
	redisMaxPendingRuns    = 8192
)

// RedisRunEventBus implements RunEventBus over a stdlib RESP2 TCP/TLS client
// using Redis PUBLISH/SUBSCRIBE without external third-party dependencies.
type RedisRunEventBus struct {
	addr     string
	useTLS   bool
	username string
	password string
	db       int
	channel  string

	closed   atomic.Bool
	healthy  atomic.Bool
	stopOnce sync.Once
	stopCh   chan struct{}

	queueMu        sync.Mutex
	pending        map[string]RunUpdateEvent
	pubKick        chan struct{}
	pubLoopStarted bool
	pubLoopDone    chan struct{}

	pubMu         sync.Mutex
	pubConn       net.Conn
	pubReader     *bufio.Reader
	pubWriter     *bufio.Writer
	activePubMu   sync.Mutex
	activePubConn net.Conn

	subConnMu sync.Mutex
	subConn   net.Conn
}

// NewRedisRunEventBus parses redis:// or rediss:// URLs and prepares a
// stdlib RESP2 pub-sub bus targeting channel (default "agentflow:run_updates").
func NewRedisRunEventBus(redisURL, channel string) (*RedisRunEventBus, error) {
	raw := strings.TrimSpace(redisURL)
	if raw == "" {
		return nil, errors.New("redis URL is required")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("parse redis URL: %w", err)
	}
	var useTLS bool
	switch strings.ToLower(u.Scheme) {
	case "redis":
		useTLS = false
	case "rediss":
		useTLS = true
	default:
		return nil, fmt.Errorf("unsupported redis scheme %q", u.Scheme)
	}
	host := u.Hostname()
	if host == "" {
		return nil, errors.New("redis host is required")
	}
	port := u.Port()
	if port == "" {
		port = "6379"
	}
	var username, password string
	if u.User != nil {
		username = u.User.Username()
		password, _ = u.User.Password()
	}
	db := 0
	if p := strings.Trim(u.Path, "/"); p != "" {
		parsed, err := strconv.Atoi(p)
		if err != nil || parsed < 0 {
			return nil, fmt.Errorf("invalid redis db %q", p)
		}
		db = parsed
	}
	ch := strings.TrimSpace(channel)
	if ch == "" {
		ch = defaultRedisSSEChannel
	}
	return &RedisRunEventBus{
		addr:        net.JoinHostPort(host, port),
		useTLS:      useTLS,
		username:    username,
		password:    password,
		db:          db,
		channel:     ch,
		stopCh:      make(chan struct{}),
		pending:     map[string]RunUpdateEvent{},
		pubKick:     make(chan struct{}, 1),
		pubLoopDone: make(chan struct{}),
	}, nil
}

func (b *RedisRunEventBus) dial(ctx context.Context) (net.Conn, *bufio.Reader, *bufio.Writer, error) {
	dialer := net.Dialer{Timeout: redisPubTimeout}
	var conn net.Conn
	var err error
	if b.useTLS {
		host, _, _ := net.SplitHostPort(b.addr)
		tlsDialer := tls.Dialer{
			NetDialer: &dialer,
			Config:    &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12},
		}
		conn, err = tlsDialer.DialContext(ctx, "tcp", b.addr)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", b.addr)
	}
	if err != nil {
		return nil, nil, nil, err
	}
	br := bufio.NewReader(conn)
	bw := bufio.NewWriter(conn)
	_ = conn.SetDeadline(time.Now().Add(redisPubTimeout))
	if err := b.handshake(br, bw); err != nil {
		_ = conn.Close()
		return nil, nil, nil, err
	}
	_ = conn.SetDeadline(time.Time{})
	return conn, br, bw, nil
}

func (b *RedisRunEventBus) handshake(br *bufio.Reader, bw *bufio.Writer) error {
	if b.password != "" || b.username != "" {
		var args []string
		if b.username != "" {
			args = []string{"AUTH", b.username, b.password}
		} else {
			args = []string{"AUTH", b.password}
		}
		if err := writeRESPCommand(bw, args...); err != nil {
			return err
		}
		if _, err := readRESPValue(br); err != nil {
			return fmt.Errorf("redis AUTH: %w", err)
		}
	}
	if b.db > 0 {
		if err := writeRESPCommand(bw, "SELECT", strconv.Itoa(b.db)); err != nil {
			return err
		}
		if _, err := readRESPValue(br); err != nil {
			return fmt.Errorf("redis SELECT %d: %w", b.db, err)
		}
	}
	return nil
}

func (b *RedisRunEventBus) PublishRunUpdate(ctx context.Context, ev RunUpdateEvent) error {
	if b.closed.Load() {
		return errors.New("redis event bus closed")
	}
	if ctx != nil {
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	if ev.RunID == "" {
		return nil
	}

	b.queueMu.Lock()
	if b.closed.Load() {
		b.queueMu.Unlock()
		return errors.New("redis event bus closed")
	}
	if !b.pubLoopStarted {
		b.pubLoopStarted = true
		go b.publishLoop()
	}
	prev, exists := b.pending[ev.RunID]
	if !exists || ev.Revision <= 0 || (prev.Revision > 0 && ev.Revision >= prev.Revision) {
		if !exists && len(b.pending) >= redisMaxPendingRuns {
			for k := range b.pending {
				delete(b.pending, k)
				break
			}
		}
		b.pending[ev.RunID] = ev
	}
	b.queueMu.Unlock()

	select {
	case b.pubKick <- struct{}{}:
	default:
	}
	return nil
}

func (b *RedisRunEventBus) publishLoop() {
	defer close(b.pubLoopDone)
	for {
		select {
		case <-b.stopCh:
			return
		case <-b.pubKick:
		}
		for {
			if b.closed.Load() {
				return
			}
			b.queueMu.Lock()
			if len(b.pending) == 0 {
				b.queueMu.Unlock()
				break
			}
			batch := b.pending
			b.pending = make(map[string]RunUpdateEvent, min(len(batch), 64))
			b.queueMu.Unlock()
			b.flushPublishBatch(batch)
		}
	}
}

func (b *RedisRunEventBus) flushPublishBatch(batch map[string]RunUpdateEvent) {
	payloads := make([][]byte, 0, len(batch))
	for _, ev := range batch {
		raw, err := json.Marshal(ev)
		if err != nil {
			continue
		}
		payloads = append(payloads, raw)
	}
	if len(payloads) == 0 {
		return
	}

	b.pubMu.Lock()
	defer b.pubMu.Unlock()

	for attempt := 0; attempt < 2; attempt++ {
		if b.closed.Load() {
			return
		}
		if b.pubConn == nil {
			dialCtx, cancel := context.WithTimeout(context.Background(), redisPubTimeout)
			stopDone := make(chan struct{})
			go func() {
				select {
				case <-b.stopCh:
					cancel()
				case <-stopDone:
				}
			}()
			conn, br, bw, err := b.dial(dialCtx)
			close(stopDone)
			cancel()
			if err != nil {
				continue
			}
			b.pubConn, b.pubReader, b.pubWriter = conn, br, bw
			b.setActivePubConn(conn)
		}

		_ = b.pubConn.SetDeadline(time.Now().Add(redisPubTimeout))
		writeOK := true
		for _, raw := range payloads {
			if err := writeRESPCommandBuffered(b.pubWriter, "PUBLISH", b.channel, string(raw)); err != nil {
				writeOK = false
				break
			}
		}
		if writeOK && b.pubWriter.Flush() == nil {
			readOK := true
			for range payloads {
				if _, err := readRESPValue(b.pubReader); err != nil {
					readOK = false
					break
				}
			}
			if readOK {
				_ = b.pubConn.SetDeadline(time.Time{})
				return
			}
		}
		b.closeActivePubConn()
		b.pubConn, b.pubReader, b.pubWriter = nil, nil, nil
	}
}

func (b *RedisRunEventBus) setActivePubConn(conn net.Conn) {
	b.activePubMu.Lock()
	b.activePubConn = conn
	b.activePubMu.Unlock()
}

func (b *RedisRunEventBus) closeActivePubConn() {
	b.activePubMu.Lock()
	conn := b.activePubConn
	b.activePubConn = nil
	b.activePubMu.Unlock()
	if conn != nil {
		_ = conn.Close()
	}
}

func (b *RedisRunEventBus) SubscribeRunUpdates(ctx context.Context, handler func(RunUpdateEvent), onReconnect func()) error {
	if ctx == nil {
		ctx = context.Background()
	}
	doneCh := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			b.closeSubConn()
		case <-b.stopCh:
			b.closeSubConn()
		case <-doneCh:
		}
	}()
	defer close(doneCh)

	backoff := 50 * time.Millisecond
	everConnected := false
	for !b.closed.Load() && ctx.Err() == nil {
		conn, br, bw, err := b.dial(ctx)
		if err != nil {
			b.healthy.Store(false)
			if !b.sleepBackoff(ctx, backoff) {
				return nil
			}
			backoff = min(backoff*2, time.Second)
			continue
		}
		b.setSubConn(conn)
		_ = conn.SetDeadline(time.Now().Add(redisPubTimeout))
		err = writeRESPCommand(bw, "SUBSCRIBE", b.channel)
		if err == nil {
			_, err = readRESPValue(br)
		}
		if err != nil {
			b.healthy.Store(false)
			b.closeSubConn()
			if !b.sleepBackoff(ctx, backoff) {
				return nil
			}
			backoff = min(backoff*2, time.Second)
			continue
		}
		_ = conn.SetDeadline(time.Time{})
		backoff = 50 * time.Millisecond
		b.healthy.Store(true)
		if everConnected && onReconnect != nil {
			onReconnect()
		}
		everConnected = true

		for !b.closed.Load() && ctx.Err() == nil {
			val, err := readRESPValue(br)
			if err != nil {
				break
			}
			arr, ok := val.([]any)
			if !ok || len(arr) < 3 {
				continue
			}
			kind, _ := arr[0].(string)
			if !strings.EqualFold(kind, "message") {
				continue
			}
			raw, _ := arr[2].(string)
			if raw == "" || handler == nil {
				continue
			}
			var ev RunUpdateEvent
			if json.Unmarshal([]byte(raw), &ev) == nil && ev.RunID != "" {
				handler(ev)
			}
		}
		b.healthy.Store(false)
		b.closeSubConn()
	}
	return nil
}

func (b *RedisRunEventBus) sleepBackoff(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-b.stopCh:
		return false
	case <-timer.C:
		return true
	}
}

func (b *RedisRunEventBus) setSubConn(conn net.Conn) {
	b.subConnMu.Lock()
	if b.subConn != nil {
		_ = b.subConn.Close()
	}
	b.subConn = conn
	b.subConnMu.Unlock()
}

func (b *RedisRunEventBus) closeSubConn() {
	b.subConnMu.Lock()
	conn := b.subConn
	b.subConn = nil
	b.subConnMu.Unlock()
	if conn != nil {
		_ = conn.Close()
	}
}

func (b *RedisRunEventBus) Healthy() bool {
	return !b.closed.Load() && b.healthy.Load()
}

func (b *RedisRunEventBus) Close() error {
	b.closed.Store(true)
	b.healthy.Store(false)
	b.stopOnce.Do(func() { close(b.stopCh) })
	b.closeSubConn()
	b.closeActivePubConn()

	b.queueMu.Lock()
	started := b.pubLoopStarted
	done := b.pubLoopDone
	clear(b.pending)
	b.queueMu.Unlock()

	if started {
		select {
		case <-done:
		case <-time.After(500 * time.Millisecond):
		}
	}
	b.pubMu.Lock()
	if b.pubConn != nil {
		_ = b.pubConn.Close()
		b.pubConn, b.pubReader, b.pubWriter = nil, nil, nil
	}
	b.pubMu.Unlock()
	return nil
}

func writeRESPCommandBuffered(w *bufio.Writer, args ...string) error {
	if _, err := fmt.Fprintf(w, "*%d\r\n", len(args)); err != nil {
		return err
	}
	for _, arg := range args {
		if _, err := fmt.Fprintf(w, "$%d\r\n%s\r\n", len(arg), arg); err != nil {
			return err
		}
	}
	return nil
}

func writeRESPCommand(w *bufio.Writer, args ...string) error {
	if err := writeRESPCommandBuffered(w, args...); err != nil {
		return err
	}
	return w.Flush()
}

func readRESPValue(r *bufio.Reader) (any, error) {
	line, err := r.ReadString('\n')
	if err != nil {
		return nil, err
	}
	if len(line) < 3 || line[len(line)-2] != '\r' {
		return nil, fmt.Errorf("malformed RESP line %q", line)
	}
	body := line[:len(line)-2]
	switch body[0] {
	case '+':
		return body[1:], nil
	case '-':
		return nil, errors.New(body[1:])
	case ':':
		return strconv.ParseInt(body[1:], 10, 64)
	case '$':
		n, err := strconv.Atoi(body[1:])
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, nil
		}
		buf := make([]byte, n+2)
		if _, err := io.ReadFull(r, buf); err != nil {
			return nil, err
		}
		return string(buf[:n]), nil
	case '*':
		n, err := strconv.Atoi(body[1:])
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, nil
		}
		arr := make([]any, n)
		for i := 0; i < n; i++ {
			v, err := readRESPValue(r)
			if err != nil {
				return nil, err
			}
			arr[i] = v
		}
		return arr, nil
	default:
		return nil, fmt.Errorf("unexpected RESP prefix %q", body[0])
	}
}
