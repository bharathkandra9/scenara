package server

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func validEnv() map[string]string {
	return map[string]string{
		EnvPublicURL:        "https://Scenara.example/",
		EnvDatabaseURL:      "postgres://u:p@db/scenara",
		EnvOIDCIssuer:       "https://idp.example",
		EnvOIDCClientID:     "scenara",
		EnvOIDCClientSecret: "s3cret",
	}
}

func load(env map[string]string) (Config, error) {
	return LoadConfig(func(k string) string { return env[k] }, os.ReadFile)
}

func TestLoadConfigDefaults(t *testing.T) {
	cfg, err := load(validEnv())
	if err != nil {
		t.Fatal(err)
	}
	if cfg.PublicURL.String() != "https://scenara.example" || cfg.ListenAddr != ":8080" || !cfg.Migrate ||
		!cfg.RequireVerifiedEmail || cfg.SessionTTL != 7*24*time.Hour || strings.Join(cfg.OIDCScopes, " ") != "openid email profile" {
		t.Errorf("defaults: %+v", cfg)
	}
}

func TestClientSecretFromFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "secret")
	if err := os.WriteFile(path, []byte("from-file\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	env := validEnv()
	delete(env, EnvOIDCClientSecret)
	env[EnvOIDCClientSecretFile] = path
	cfg, err := load(env)
	if err != nil || cfg.OIDCClientSecret != "from-file" {
		t.Errorf("secret %q, %v", cfg.OIDCClientSecret, err)
	}
	env[EnvOIDCClientSecret] = "also"
	if _, err := load(env); err == nil {
		t.Error("both secret sources accepted")
	}
}

func TestSignInSettings(t *testing.T) {
	env := validEnv()
	env[EnvOIDCProviderName] = "Google"
	env[EnvAllowedEmailDomains] = " Studio.Example, @example.com ,"
	cfg, err := load(env)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.OIDCProviderName != "Google" || strings.Join(cfg.AllowedEmailDomains, " ") != "studio.example example.com" {
		t.Errorf("provider %q, domains %q", cfg.OIDCProviderName, cfg.AllowedEmailDomains)
	}
}

func TestGoogleIsRecognised(t *testing.T) {
	env := validEnv()
	env[EnvOIDCIssuer] = "https://accounts.google.com"
	cfg, err := load(env)
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Google() || cfg.OIDCProviderName != "Google" {
		t.Errorf("google %v, provider name %q", cfg.Google(), cfg.OIDCProviderName)
	}
	if cfg, _ := load(validEnv()); cfg.Google() || cfg.OIDCProviderName != "" {
		t.Errorf("another issuer taken for Google: %q", cfg.OIDCProviderName)
	}
}

func TestLoadConfigRejects(t *testing.T) {
	for name, edit := range map[string]func(map[string]string){
		"no public URL":               func(e map[string]string) { delete(e, EnvPublicURL) },
		"public URL path":             func(e map[string]string) { e[EnvPublicURL] = "https://scenara.example/app" },
		"public URL scheme":           func(e map[string]string) { e[EnvPublicURL] = "ftp://scenara.example" },
		"no database":                 func(e map[string]string) { delete(e, EnvDatabaseURL) },
		"one connection":              func(e map[string]string) { e[EnvDatabaseMaxConns] = "1" },
		"no issuer":                   func(e map[string]string) { delete(e, EnvOIDCIssuer) },
		"no client":                   func(e map[string]string) { delete(e, EnvOIDCClientID) },
		"no secret":                   func(e map[string]string) { delete(e, EnvOIDCClientSecret) },
		"missing secret file":         func(e map[string]string) { delete(e, EnvOIDCClientSecret); e[EnvOIDCClientSecretFile] = "/nope/secret" },
		"no email scope":              func(e map[string]string) { e[EnvOIDCScopes] = "openid profile" },
		"relative web dir":            func(e map[string]string) { e[EnvWebDir] = "web/dist" },
		"bad duration":                func(e map[string]string) { e[EnvSessionTTL] = "a week" },
		"zero duration":               func(e map[string]string) { e[EnvLiveMaxDuration] = "0s" },
		"bad email domain":            func(e map[string]string) { e[EnvAllowedEmailDomains] = "example.com, not a domain" },
		"long provider name":          func(e map[string]string) { e[EnvOIDCProviderName] = strings.Repeat("x", 41) },
		"plain http on a public host": func(e map[string]string) { e[EnvPublicURL] = "http://scenara.example" },
		"update over the body limit":  func(e map[string]string) { e[EnvMaxUpdateBytes] = "32000000" },
		"zero log limit":              func(e map[string]string) { e[EnvMaxLogBytes] = "0" },
		"domains without verified email": func(e map[string]string) {
			e[EnvAllowedEmailDomains] = "example.com"
			e[EnvRequireVerifiedEmail] = "false"
		},
	} {
		env := validEnv()
		edit(env)
		if _, err := load(env); !errors.Is(err, ErrInvalidConfig) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

func TestPlainHTTPOnlyForThisComputer(t *testing.T) {
	for _, u := range []string{"http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080"} {
		env := validEnv()
		env[EnvPublicURL] = u
		if _, err := load(env); err != nil {
			t.Errorf("%s: %v", u, err)
		}
	}
}

func TestConfigErrorsDoNotLeakTheDatabasePassword(t *testing.T) {
	env := validEnv()
	env[EnvDatabaseMaxConns] = "x"
	_, err := load(env)
	if err == nil || strings.Contains(err.Error(), "u:p@") {
		t.Errorf("err = %v", err)
	}
}

func TestImagesAreOptional(t *testing.T) {
	cfg, err := load(validEnv())
	if err != nil || cfg.Images != nil {
		t.Fatalf("images %+v, %v; want none", cfg.Images, err)
	}
	if cfg.MaxImageBytes != 5<<20 || cfg.MaxProjectImageBytes != 1<<30 {
		t.Errorf("image limits %d, %d", cfg.MaxImageBytes, cfg.MaxProjectImageBytes)
	}
}

func TestImageStorage(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s3-secret")
	if err := os.WriteFile(path, []byte("from-file\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	env := validEnv()
	env[EnvImagesEndpoint] = "s3.eu-west-1.amazonaws.com"
	env[EnvImagesBucket] = "scenara-images"
	env[EnvImagesPrefix] = "prod"
	env[EnvImagesAccessKeyID] = "AKIA"
	env[EnvImagesSecretKeyFile] = path
	cfg, err := load(env)
	if err != nil {
		t.Fatal(err)
	}
	if i := cfg.Images; i == nil || i.Bucket != "scenara-images" || i.Prefix != "prod/" || i.SecretAccessKey != "from-file" || i.Insecure {
		t.Errorf("images %+v", cfg.Images)
	}
}

func TestImageStorageMistakes(t *testing.T) {
	full := func() map[string]string {
		env := validEnv()
		env[EnvImagesEndpoint] = "minio.internal:9000"
		env[EnvImagesBucket] = "b"
		env[EnvImagesAccessKeyID] = "id"
		env[EnvImagesSecretKey] = "secret"
		return env
	}
	tests := []struct {
		name   string
		change func(map[string]string)
		want   string
	}{
		{"a bucket without an endpoint", func(e map[string]string) { delete(e, EnvImagesEndpoint) }, "partly configured"},
		{"a URL for an endpoint", func(e map[string]string) { e[EnvImagesEndpoint] = "https://minio.internal" }, "no scheme or path"},
		{"no bucket", func(e map[string]string) { delete(e, EnvImagesBucket) }, EnvImagesBucket},
		{"no secret", func(e map[string]string) { delete(e, EnvImagesSecretKey) }, EnvImagesSecretKey},
		{"an image bigger than a body", func(e map[string]string) { e[EnvMaxImageBytes] = "17000000" }, EnvMaxImageBytes},
		{"an image bigger than a project", func(e map[string]string) { e[EnvMaxProjectImageBytes] = "1000" }, EnvMaxImageBytes},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := full()
			tt.change(env)
			_, err := load(env)
			if !errors.Is(err, ErrInvalidConfig) || !strings.Contains(err.Error(), tt.want) {
				t.Errorf("err = %v, want one mentioning %q", err, tt.want)
			}
			if err != nil && strings.Contains(err.Error(), "secret") && strings.Contains(err.Error(), "=secret") {
				t.Error("the error shows the secret")
			}
		})
	}
}
