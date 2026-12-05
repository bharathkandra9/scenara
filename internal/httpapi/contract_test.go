package httpapi

import (
	"bufio"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// openAPI is the subset of api/openapi.yaml these tests compare with the code.
type openAPI struct {
	operations []string // "METHOD /path"
	errorCodes []string
}

var (
	pathLine   = regexp.MustCompile(`^  (/\S*):\s*$`)
	methodLine = regexp.MustCompile(`^    (get|put|post|delete|patch|head|options):\s*$`)
	enumItem   = regexp.MustCompile(`^        - (\S+)\s*$`)
)

// readOpenAPI scans the spec's layout rather than parsing YAML, to keep the
// module free of a YAML dependency. It relies on two-space indentation.
func readOpenAPI(t *testing.T) openAPI {
	t.Helper()
	f, err := os.Open(filepath.Join("..", "..", "api", "openapi.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := f.Close(); err != nil {
			t.Error(err)
		}
	}()

	var spec openAPI
	var path, section string
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, " ") && strings.HasSuffix(line, ":") {
			section = strings.TrimSuffix(line, ":")
		}
		switch {
		case section == "paths" && pathLine.MatchString(line):
			path = pathLine.FindStringSubmatch(line)[1]
		case section == "paths" && methodLine.MatchString(line):
			method := strings.ToUpper(methodLine.FindStringSubmatch(line)[1])
			spec.operations = append(spec.operations, method+" "+path)
		case line == "    ErrorCode:":
			section = "ErrorCode"
		case section == "ErrorCode" && enumItem.MatchString(line):
			spec.errorCodes = append(spec.errorCodes, enumItem.FindStringSubmatch(line)[1])
		case section == "ErrorCode" && strings.HasPrefix(line, "    ") && !strings.HasPrefix(line, "     "):
			section = "components" // the next schema
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if len(spec.operations) == 0 || len(spec.errorCodes) == 0 {
		t.Fatal("found no operations or error codes in api/openapi.yaml; has its layout changed?")
	}
	return spec
}

func TestRoutesMatchOpenAPI(t *testing.T) {
	spec := readOpenAPI(t)
	var code []string
	for _, rt := range routes {
		code = append(code, rt.method+" "+rt.pattern)
	}
	assertSameSet(t, "operation", code, spec.operations)
}

func TestErrorCodesMatchOpenAPI(t *testing.T) {
	assertSameSet(t, "error code", errorCodes, readOpenAPI(t).errorCodes)
}

func assertSameSet(t *testing.T, what string, code, spec []string) {
	t.Helper()
	for _, c := range code {
		if !slices.Contains(spec, c) {
			t.Errorf("%s %q is in the code but not in api/openapi.yaml", what, c)
		}
	}
	for _, s := range spec {
		if !slices.Contains(code, s) {
			t.Errorf("%s %q is in api/openapi.yaml but not in the code", what, s)
		}
	}
}
