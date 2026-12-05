package workspace

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/bharathkandra9/scenara/internal/screenplay"
)

// rejectingStore fails the test if the service reaches it: every case here
// must be refused by validation first. Storage behaviour is covered by the
// integration tests in internal/storage/sqlite.
type rejectingStore struct {
	Store // nil; calling any method panics, which fails the test
}

func newTestService() *Service {
	return NewService(rejectingStore{}, []int{1}, func() time.Time { return time.Unix(0, 0) })
}

const validUUID = "0190f3c4-0000-7000-8000-000000000000"

func TestValidationRejectsBeforeStorage(t *testing.T) {
	s := newTestService()
	ctx := context.Background()
	valid := screenplay.Screenplay{Elements: []screenplay.Element{}}
	tests := []struct {
		name string
		call func() error
		want error
	}{
		{"empty title", func() error { _, err := s.CreateProject(ctx, "   "); return err }, ErrInvalid},
		{"long title", func() error { _, err := s.CreateProject(ctx, strings.Repeat("é", MaxTitleLength+1)); return err }, ErrInvalid},
		{"control character", func() error { _, err := s.CreateProject(ctx, "a\x07b"); return err }, ErrInvalid},
		{"invalid UTF-8", func() error { _, err := s.CreateProject(ctx, "a\xffb"); return err }, ErrInvalid},
		{"malformed project id", func() error { _, err := s.GetProject(ctx, "nope"); return err }, ErrNotFound},
		{"non-canonical id", func() error { _, err := s.GetProject(ctx, strings.ToUpper(validUUID)); return err }, ErrNotFound},
		{"unknown kind", func() error { _, err := s.CreateDocument(ctx, validUUID, "novel", "x"); return err }, ErrInvalid},
		{"empty update", func() error { _, err := s.AppendUpdate(ctx, validUUID, nil); return err }, ErrInvalid},
		{"negative cursor", func() error { _, err := s.SyncState(ctx, validUUID, -1); return err }, ErrInvalid},
		{"zero seqThrough", func() error { return s.Compact(ctx, validUUID, 0, []byte("s")) }, ErrInvalid},
		{"empty state", func() error { return s.Compact(ctx, validUUID, 1, nil) }, ErrInvalid},
		{"unsupported format", func() error {
			return s.PutProjection(ctx, validUUID, Projection{FormatVersion: 2, Screenplay: valid})
		}, ErrInvalid},
		{"invalid screenplay", func() error {
			bad := screenplay.Screenplay{Elements: []screenplay.Element{{Type: "song", Text: "la"}}}
			return s.PutProjection(ctx, validUUID, Projection{FormatVersion: 1, Screenplay: bad})
		}, ErrInvalid},
		{"negative projection seq", func() error {
			return s.PutProjection(ctx, validUUID, Projection{SeqThrough: -1, FormatVersion: 1, Screenplay: valid})
		}, ErrInvalid},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := tt.call(); !errors.Is(err, tt.want) {
				t.Errorf("err = %v, want %v", err, tt.want)
			}
		})
	}
}
