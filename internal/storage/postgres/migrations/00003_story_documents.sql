-- +goose Up

-- Story documents (logline, synopsis and the like) sit beside screenplays.
ALTER TABLE documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE documents ADD CONSTRAINT documents_kind_check CHECK (kind IN ('screenplay', 'story'));

-- +goose Down
DELETE FROM documents WHERE kind <> 'screenplay';
ALTER TABLE documents DROP CONSTRAINT documents_kind_check;
ALTER TABLE documents ADD CONSTRAINT documents_kind_check CHECK (kind IN ('screenplay'));
