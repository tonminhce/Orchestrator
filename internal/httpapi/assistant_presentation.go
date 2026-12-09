package httpapi

import (
	"regexp"
	"strconv"
	"strings"
)

var assistantRequestedPages = regexp.MustCompile(`(?i)\b([0-9]{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)[\s-]+(?:slides?|pages?)\b`)
var assistantSlidesFence = regexp.MustCompile("(?s)```(?:slides|ppt)\\b[^\\n]*\\n(.*?)```")
var assistantSlideBreak = regexp.MustCompile(`(?m)^\s*---\s*$`)

func assistantPresentationPageMismatch(message, request string) (want, got int) {
	count := ""
	for _, match := range assistantRequestedPages.FindAllStringSubmatchIndex(request, -1) {
		count = strings.ToLower(request[match[2]:match[3]])
	}
	if count == "" {
		return 0, 0
	}
	want, _ = strconv.Atoi(count)
	if want == 0 {
		words := map[string]int{
			"one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
			"six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
		}
		want = words[count]
	}
	if want < 1 || want > 50 {
		return 0, 0
	}
	for _, block := range assistantSlidesFence.FindAllStringSubmatch(message, -1) {
		got = 0
		for _, page := range assistantSlideBreak.Split(block[1], -1) {
			if strings.TrimSpace(page) != "" {
				got++
			}
		}
		if got != want {
			return want, got
		}
	}
	return 0, 0
}
