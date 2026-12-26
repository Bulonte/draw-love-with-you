package server

import (
	_ "embed"
	"strings"
)

//go:embed prompts/reaction-v1.txt
var reactionPromptV1 string

// reactionSystemPrompt returns the system prompt for POST /api/character-reaction.
// The embedded file carries a version header and change log; the prompt body is everything after
// the "Change log:" section.
func reactionSystemPrompt() string {
	raw := reactionPromptV1
	if index := strings.Index(raw, "You are"); index >= 0 {
		return strings.TrimSpace(raw[index:])
	}
	return strings.TrimSpace(raw)
}
