---
name: go-standards
description: OpsKore's Go engineering standards. Use whenever writing, changing, refactoring or reviewing Go code in this repo (services/*, shared/), and before opening an MR that touches Go - idiomatic, readable, testable, secure, performant and extensible code, validated with gofmt, vet, race-enabled tests and build. Applies together with the enterprise-standards skill.
---

# Go engineering standards

All Go code is production-grade and built for an enterprise platform. Don't write code merely to make a feature work. Write code that is readable, maintainable, testable, secure, performant and extensible. Use Go's strengths and conventions, and prefer simple, explicit, composable code over patterns carried over from other languages.

## 1. Go best practices
- Follow Effective Go, the official conventions and established community practice. Everything is formatted with `gofmt`.
- Use meaningful names for packages, functions, interfaces and variables.
- Prefer simplicity and idiomatic Go to abstractions you don't need.
- No oversized files or functions, and no god objects. A function does one thing.

## 2. Architecture and organization
- Separate the delivery layer (handlers, gRPC), application services, domain and business logic, and infrastructure (repositories, clients).
- Keep package boundaries clear, with no circular dependencies or tight coupling.
- Use interfaces where they abstract something meaningful, especially at integration boundaries. Define them on the consumer side and keep them small.
- Don't add interfaces you don't need, and don't overengineer.
- Keep business logic independent of infrastructure wherever practical.

## 3. Error handling
- Never ignore an error. A deliberate `_ =` needs a comment saying why.
- Wrap with `%w` and add context. Use domain errors (`var ErrX = errors.New(...)`, typed errors) where callers branch on them.
- Don't `panic` for normal errors. Panics are for programmer errors only, such as init-time invariants.
- Add enough context to an error without leaking secrets, tokens or internal details.
- Handle errors at the right boundary: map them to HTTP/gRPC status there, and log once.

## 4. Concurrency and performance
- Every goroutine has a defined way to stop (context, done channel, `errgroup`). No leaks.
- Pass `context.Context` as the first parameter and through every I/O call, with deadlines and timeouts on external calls.
- Use `sync` primitives correctly, and run `-race` on concurrent code.
- Avoid needless allocations, but optimize only after profiling.
- Shut down gracefully: drain servers, stop workers and flush producers on SIGTERM.

## 5. API and service design
- Version APIs and keep them consistent (`/api/v1`, versioned protos). Keep backward compatibility wherever possible.
- Validate every request (size limits, required fields, formats) at the boundary.
- Use structured logging and a consistent response and error format.
- Use timeouts, retries with backoff, circuit breakers and rate limiting where they fit.
- Never expose internals (stack traces, SQL errors, internal IDs or hosts) through public APIs.

## 6. Security
- Never hard-code credentials, secrets, tokens or environment-specific values. Configuration is externalized and validated.
- Validate and sanitize untrusted input. Use parameterized queries only.
- Apply least privilege, and scope every query and call by tenant.
- Guard against injection, unauthorized access and data leakage.
- Pin dependencies, keep them current, and check them with `govulncheck`.

## 7. Testing and quality
- Unit tests cover business logic. Integration tests cover infrastructure and external integrations.
- Cover edge cases and failure paths. Use table-driven tests where they fit.
- Run `go test ./...`, `go vet ./...` and `go test -race ./...` where concurrency is involved.
- Coverage should be meaningful. Don't write tests just to raise a percentage.

## 8. Observability
- Use structured logs (`log/slog` or the service's logger) with no sensitive data.
- Add tracing and metrics where they fit. Carry request, correlation and trace IDs across service boundaries.
- Errors and operational failures must be observable through logs, metrics and events.

## 9. Dependencies and configuration
- Prefer the standard library when it's enough.
- Evaluate a third-party dependency before adding it: why it's needed, its license, maintenance and size. Ask the user first, and don't duplicate what's already there.
- Configuration is externalized, validated at startup and independent of environment. Never hard-code URLs, ports, resource limits or timeouts.

## 10. Review and delivery
- Review the existing code before adding to it, and refactor poorly structured code you touch.
- No TODO-based incomplete implementations in production paths.
- Document complex logic and exported APIs (doc comments say "why").
- Before considering work complete, run these in each module you touched:

```sh
gofmt -l .            # must print nothing
go vet ./...
go build ./...
go test -race ./...
govulncheck ./...     # when available
staticcheck ./...     # or golangci-lint, when available
```

Report what ran and its result. Say plainly if a check was skipped or failed.
