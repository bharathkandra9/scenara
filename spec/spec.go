// Package spec holds SCENARA's versioned, declarative specifications.
//
// These files are the single source of truth shared by the Go domain engine
// and the TypeScript editor. Code must read rules from here rather than
// restating them, so both implementations stay in step.
package spec

import (
	"embed"
	"fmt"
)

//go:embed screenplay-format.v*.json
var files embed.FS

// CurrentScreenplayFormatVersion is the format version new documents use.
const CurrentScreenplayFormatVersion = 1

// ScreenplayFormat returns the raw JSON of a screenplay format specification.
func ScreenplayFormat(version int) ([]byte, error) {
	data, err := files.ReadFile(fmt.Sprintf("screenplay-format.v%d.json", version))
	if err != nil {
		return nil, fmt.Errorf("screenplay format v%d: %w", version, err)
	}
	return data, nil
}
