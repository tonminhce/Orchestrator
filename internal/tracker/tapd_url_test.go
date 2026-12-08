package tracker

import (
	"strings"
	"testing"
)

func TestTAPDConfiguredWebHost(t *testing.T) {
	t.Setenv("AGENTFLOW_TAPD_HOST", "tapd.review.test:8443")
	const detail = "tapd.review.test:8443/tapd_fe/10000000/story/detail/1010000000100001554"
	ref, err := ParseTAPDStoryURL("Test work item\n" + detail)
	if err != nil || ref.WorkspaceID != "10000000" || ref.StoryID != "1010000000100001554" || ref.Kind != "story" {
		t.Fatalf("managed work item = %+v, %v", ref, err)
	}
	if got := tapdWorkItemURL(ref.WorkspaceID, ref.Kind, ref.StoryID); got != "https://"+detail {
		t.Fatalf("managed work item URL = %s", got)
	}
}

func TestParseTAPDStoryURLPastedText(t *testing.T) {
	const storyURL = "https://tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001554"
	want := TAPDStoryRef{WorkspaceID: "10000000", StoryID: "1010000000100001554", Kind: "story"}
	cases := map[string]string{
		"plain URL":                 storyURL,
		"title on preceding line":   "[DP][Intl] Closing package only updates free queue without downgrading or deleting paid queue, leaving stale data\n" + storyURL,
		"single line":               "Close package requirement " + storyURL,
		"CRLF and whitespace":       "  Close package requirement\r\n\t" + storyURL + "  \r\n",
		"markdown link":             "[Close package requirement](" + storyURL + ")",
		"markdown title":            "[Close package requirement](" + storyURL + " \"TAPD\")",
		"angle brackets":            "Close package requirement: <" + storyURL + ">",
		"Chinese parentheses":       "Close package requirement \uff08" + storyURL + "\uff09",
		"Chinese brackets":          "Close package requirement \u3010" + storyURL + "\u3011",
		"trailing punctuation":      "Close package requirement: " + storyURL + "\u3002",
		"inline code":               "Requirement: `" + storyURL + "`",
		"protocol relative":         strings.TrimPrefix(storyURL, "https:"),
		"unicode space":             storyURL + "\u00a0",
		"without scheme":            "Close package requirement\ntapd.example.com/tapd_fe/10000000/story/detail/1010000000100001554",
		"public TAPD":               "https://www.tapd.cn/10000000/prong/stories/view/1010000000100001554",
		"uppercase scheme and host": strings.ToUpper("https://tapd.example.com") + "/tapd_fe/10000000/story/detail/1010000000100001554",
		"HTTP":                      strings.Replace(storyURL, "https://", "http://", 1),
		"duplicate links":           storyURL + "\n[Same requirement](" + storyURL + "?from=share)",
		"same record preview":       storyURL + "\nhttps://tapd.example.com/tapd_fe/10000000/iteration/card/1001?dialog_preview_id=story_1010000000100001554",
		"other reference":           "Repo https://git.example.com/org/repo\nRequirement " + storyURL,
	}
	for name, input := range cases {
		t.Run(name, func(t *testing.T) {
			got, err := ParseTAPDStoryURL(input)
			if err != nil || got != want {
				t.Fatalf("ParseTAPDStoryURL(%q) = %+v, %v; want %+v", input, got, err, want)
			}
		})
	}
}

func TestParseTAPDStoryURLPastedBug(t *testing.T) {
	for _, input := range []string{
		"Fix bug\nhttps://tapd.example.com/tapd_fe/10000000/bug/detail/1010000000100002109",
		"[Bug](https://www.tapd.cn/10000000/bugs/view/1010000000100002109)",
		"Bug: https://tapd.example.com/tapd_fe/10000000/iteration/card/1001?dialog_preview_id=bug_1010000000100002109\u3002",
	} {
		got, err := ParseTAPDStoryURL(input)
		want := TAPDStoryRef{WorkspaceID: "10000000", StoryID: "1010000000100002109", Kind: "bug"}
		if err != nil || got != want {
			t.Fatalf("ParseTAPDStoryURL(%q) = %+v, %v; want %+v", input, got, err, want)
		}
	}
}

func TestParseTAPDStoryURLRejectsAmbiguousPaste(t *testing.T) {
	const storyURL = "https://tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001554"
	for name, other := range map[string]string{
		"another story":     "https://tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001665",
		"another workspace": "https://tapd.example.com/tapd_fe/10132092/story/detail/1010000000100001554",
		"bug instead":       "https://tapd.example.com/tapd_fe/10000000/bug/detail/1010000000100001554",
	} {
		t.Run(name, func(t *testing.T) {
			_, err := ParseTAPDStoryURL("First item\n" + storyURL + "\nSecond item\n" + other)
			if err == nil || !strings.Contains(err.Error(), "multiple different") {
				t.Fatalf("expected explicit ambiguity error, got %v", err)
			}
		})
	}
}

func TestParseTAPDStoryURLRejectsInvalidPaste(t *testing.T) {
	cases := map[string]string{
		"empty":                  " \n ",
		"title only":             "[DP] Close package requirement",
		"foreign host":           "Requirement\nhttps://example.com/tapd_fe/10000000/story/detail/1010000000100001554",
		"host suffix":            "Requirement\nhttps://tapd.example.com.example.com/tapd_fe/10000000/story/detail/1010000000100001554",
		"bare host prefix":       "Requirement\nevil-tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001554",
		"userinfo spoof":         "https://tapd.example.com@example.com/tapd_fe/10000000/story/detail/1010000000100001554",
		"embedded TAPD URL":      "https://example.com/redirect?url=https://tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001554",
		"unsupported scheme":     "ftp://tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001554",
		"no record":              "https://tapd.example.com/tapd_fe/10000000/story/list",
		"iteration is not story": "https://tapd.example.com/tapd_fe/10000000/iteration/card/1010000000100001554",
		"invalid preview":        "https://tapd.example.com/tapd_fe/10000000/iteration/card/1010000000100001554?dialog_preview_id=story_invalid",
		"ID suffix":              "https://tapd.example.com/tapd_fe/10000000/story/detail/1010000000100001554invalid",
		"missing workspace":      "https://tapd.example.com/story/detail/1010000000100001554",
	}
	for name, input := range cases {
		t.Run(name, func(t *testing.T) {
			if got, err := ParseTAPDStoryURL(input); err == nil {
				t.Fatalf("ParseTAPDStoryURL(%q) unexpectedly accepted %+v", input, got)
			}
		})
	}
}
