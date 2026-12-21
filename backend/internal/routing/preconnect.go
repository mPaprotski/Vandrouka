package routing

import (
	"context"
	"crypto/tls"
	"net"
	"net/http"
	"time"
)

// Overlap the first TCP/TLS handshake with PostgreSQL. Never send an HTTP
// request here. A failed or late dial leaves the regular transport available.
func (c *MapboxClient) Preconnect(ctx context.Context) {
	if c.warm != nil {
		c.once.Do(func() { go c.warm(ctx) })
	}
}

func (c *MapboxClient) enablePreconnect(tr *http.Transport) {
	const addr = "api.mapbox.com:443"
	if c.baseURL != "https://api.mapbox.com" || c.token == "" || tr.DialTLSContext != nil || tr.DialTLS != nil {
		return
	}
	req, _ := http.NewRequest("GET", c.baseURL, nil)
	if tr.Proxy != nil {
		if proxy, err := tr.Proxy(req); err != nil || proxy != nil {
			return
		}
	}
	cfg := tr.TLSClientConfig.Clone()
	cfg.NextProtos = []string{"h2", "http/1.1"}
	dialer := tls.Dialer{Config: cfg, NetDialer: &net.Dialer{Timeout: 10 * time.Second}}
	ready := make(chan net.Conn)
	c.warm = func(ctx context.Context) {
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		conn, err := dialer.DialContext(ctx, "tcp", addr)
		if err != nil {
			return
		}
		select {
		case ready <- conn:
		case <-ctx.Done():
			conn.Close()
		}
	}
	tr.DialTLSContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		if address == addr && network == "tcp" {
			select {
			case conn := <-ready:
				return conn, nil
			default:
			}
		}
		return dialer.DialContext(ctx, network, address)
	}
}
