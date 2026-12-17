package oauthlogin

import "testing"

func TestGoogleParty(t *testing.T) {
	t.Setenv("GOOGLE_NATIVE_CLIENT_IDS", "android, ios")
	p := provider{clientID: "web"}
	for _, v := range []string{"android", "web", "ios"} {
		if !p.allowedParty(v, 1) {
			t.Fatal(v)
		}
	}
	if p.allowedParty("other", 1) || p.allowedParty("", 2) || !p.allowedParty("", 1) {
		t.Fatal("invalid azp policy")
	}
}
