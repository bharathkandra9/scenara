package screenplay

import (
	"regexp"
	"strconv"
	"strings"
)

// Scene is a scene as listed in the navigator.
type Scene struct {
	ElementIndex int    `json:"elementIndex"`
	Number       string `json:"number"`
	Heading      string `json:"heading"`
}

var leadingNumber = regexp.MustCompile(`^\d+`)

// NumberScenes lists the scenes with their numbers. Explicit numbers (such as
// a locked "12A") are kept; other scenes are numbered consecutively,
// continuing from the last explicit number's numeric part, so a scene after
// "12A" becomes "13".
func NumberScenes(s Screenplay) []Scene {
	var scenes []Scene
	counter := 0
	for i, e := range s.Elements {
		if e.Type != SceneHeading {
			continue
		}
		number := e.SceneNumber
		if number == "" {
			counter++
			number = strconv.Itoa(counter)
		} else if digits := leadingNumber.FindString(number); digits != "" {
			// Digits only, so Atoi can fail only on overflow; keep counting from where we were.
			if n, err := strconv.Atoi(digits); err == nil {
				counter = n
			}
		}
		scenes = append(scenes, Scene{ElementIndex: i, Number: number, Heading: strings.TrimSpace(e.Text)})
	}
	return scenes
}
