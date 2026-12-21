package routing

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestMapboxReusesWholeBurst(t *testing.T) {
	const width = 6
	peers := make(chan string, 2*width)
	release := make(chan struct{}, 2*width)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		peers <- r.RemoteAddr
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		_, _ = w.Write([]byte(`{"code":"Ok"}`))
		w.(http.Flusher).Flush()
		// The decoder can return before the trailing chunk has been consumed.
		_, _ = w.Write([]byte(strings.Repeat(" ", 8192)))
	}))
	defer server.Close()
	c := testMapbox(server)
	defer c.http.CloseIdleConnections()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	seen := map[string]bool{}
	for wave := 0; wave < 2; wave++ {
		done := make(chan error, width)
		for range width {
			go func() { var out any; done <- c.get(ctx, "/matrix", url.Values{}, &out) }()
		}
		for range width {
			select {
			case addr := <-peers:
				seen[addr] = true
			case <-ctx.Done():
				t.Fatal("incomplete burst")
			}
		}
		for range width {
			release <- struct{}{}
		}
		for range width {
			if err := <-done; err != nil {
				t.Fatal(err)
			}
		}
	}
	if len(seen) != width {
		t.Fatalf("two bursts opened %d connections, want %d", len(seen), width)
	}
}

func TestMapboxResumesTLSAfterPeerClose(t *testing.T) {
	resumed := make(chan bool, 2)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		resumed <- r.TLS.DidResume
		w.Header().Set("Connection", "close")
		_, _ = w.Write([]byte(`{"code":"Ok"}`))
	}))
	defer server.Close()
	c := testMapbox(server)
	tr := c.http.Transport.(*http.Transport)
	tr.TLSClientConfig.RootCAs = server.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs
	for _, want := range []bool{false, true} {
		var out any
		if err := c.get(context.Background(), "/matrix", url.Values{}, &out); err != nil {
			t.Fatal(err)
		}
		if got := <-resumed; got != want {
			t.Fatalf("TLS resumed=%v, want %v", got, want)
		}
	}
}

func TestPreconnectOnceAndCustomEndpoint(t *testing.T) {
	c := NewMapboxClient("https://example.org", "test", time.Second)
	if c.warm != nil {
		t.Fatal("unexpected external dial")
	}
	calls := make(chan struct{}, 10)
	c.warm = func(context.Context) { calls <- struct{}{} }
	for range 10 {
		c.Preconnect(context.Background())
	}
	select {
	case <-calls:
	case <-time.After(time.Second):
		t.Fatal("no preconnect")
	}
	select {
	case <-calls:
		t.Fatal("duplicate preconnect")
	case <-time.After(30 * time.Millisecond):
	}
}
