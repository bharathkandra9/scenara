package imagetest

import (
	"testing"

	"github.com/bharathkandra9/scenara/internal/workspace"
)

func TestMemory(t *testing.T) {
	Run(t, func(*testing.T) workspace.ImageStore { return NewMemory() })
}
