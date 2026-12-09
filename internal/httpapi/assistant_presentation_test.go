package httpapi

import "testing"

func TestAssistantPresentationPageCountIncludesCover(t *testing.T) {
	slides := "```slides\n# Cover\n\n---\n\n# Preparation\n\n---\n\n# Approach\n\n---\n\n# Notes\n```"
	for _, request := range []string{"Create a three slides presentation", "3 pages total, without an extra cover"} {
		want, got := assistantPresentationPageMismatch(slides, request)
		if want != 3 || got != 4 {
			t.Fatalf("page mismatch lost: %d %d", want, got)
		}
	}
	if want, _ := assistantPresentationPageMismatch(slides, "Make 4 slides"); want != 0 {
		t.Fatal("valid pages rejected")
	}
	if want, _ := assistantPresentationPageMismatch("```html\n<p>3 pages</p>\n```", "Build a 3-page webpage"); want != 0 {
		t.Fatal("HTML was treated as slides")
	}
	for _, request := range []string{"Edit the title on page 2", "Replace slide two with an image", "Update slide 2 without changing anything else", "Edit the 2nd page title"} {
		if want, _ := assistantPresentationPageMismatch(slides, request); want != 0 {
			t.Fatal("editing a page was treated as changing the page count")
		}
	}
	if want, _ := assistantPresentationPageMismatch(slides, "Reduce from 5 slides to 4 slides, and update page 2 title"); want != 0 {
		t.Fatal("the revised total page count was ignored")
	}
}
