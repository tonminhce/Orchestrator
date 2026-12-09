package httpapi

import "testing"

func TestHasSOPPreferenceNoteAcceptsBothWordings(t *testing.T) {
	for _, summary := range []string{
		"LOOP optimization priorities: Tokens",
		"\u3010LOOP \u4f18\u5316\u4f18\u5148\u7ea7\uff1aToken\u3011\u8fd1 3 \u6b21\u8fd0\u884c",
		"\u3010SOP \u4f18\u5316\u4f18\u5148\u7ea7\uff1aToken\u3011\u8fd1 3 \u6b21\u8fd0\u884c",
		"LOOP \u4f18\u5316\u504f\u597d\u5df2\u66f4\u65b0",
		"SOP \u4f18\u5316\u504f\u597d\u5df2\u66f4\u65b0",
	} {
		if !hasSOPPreferenceNote(summary) {
			t.Errorf("hasSOPPreferenceNote(%q) = false, want true", summary)
		}
	}
	for _, summary := range []string{"", "Node failed 2 times"} {
		if hasSOPPreferenceNote(summary) {
			t.Errorf("hasSOPPreferenceNote(%q) = true, want false", summary)
		}
	}
}
