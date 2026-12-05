package oidctest

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestSignInForm(t *testing.T) {
	p, err := New(Options{Issuer: "http://idp", ClientID: "c", ClientSecret: "s", RedirectURIs: []string{"http://app/cb"}})
	if err != nil {
		t.Fatal(err)
	}
	q := url.Values{
		"client_id": {"c"}, "redirect_uri": {"http://app/cb"}, "response_type": {"code"}, "scope": {"openid email"},
		"state": {"st<ate"}, "nonce": {"n"}, "code_challenge": {"x"}, "code_challenge_method": {"S256"},
	}

	rec := httptest.NewRecorder()
	p.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/authorize?"+q.Encode(), nil))
	body, _ := io.ReadAll(rec.Body)
	page := string(body)
	if rec.Code != http.StatusOK || !strings.Contains(page, "ana@example.com") || !strings.Contains(page, "Ben Carter") {
		t.Fatalf("form: status %d, test accounts missing", rec.Code)
	}
	if strings.Contains(page, "st<ate") || !strings.Contains(page, "st&lt;ate") {
		t.Error("request parameters are not escaped in the form")
	}

	q.Set("email", "ben@example.com")
	q.Set("name", "Ben Carter")
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/authorize", strings.NewReader(q.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	p.ServeHTTP(rec, req)
	back, err := url.Parse(rec.Header().Get("Location"))
	if rec.Code != http.StatusFound || err != nil || back.Query().Get("code") == "" || back.Query().Get("state") != "st<ate" {
		t.Errorf("sign-in: status %d, location %q", rec.Code, rec.Header().Get("Location"))
	}
}
