package domain

import (
	"strings"
	"testing"
)

func TestValidateNotificationTemplate(t *testing.T) {
	for _, tc := range []struct {
		name, template, want string
	}{
		{"empty", "", ""},
		{"plain text", "Workflow finished", ""},
		{"all supported variables", "{{project}} {{ workflow }} {{node}} {{status}} {{url}} {{issue.title}} {{issue.id}} {{input}} {{result}} {{error}} {{task.name}} {{ai.summary}} {{ai.title}} {{ai.body}}", ""},
		{"unknown variable", "{{status}} {{secret}}", "notification template contains unsupported variable: secret"},
		{"unfinished placeholder", "{{unfinished", "invalid variable syntax in notification template"},
		{"stray closing braces", "done }}", "invalid variable syntax in notification template"},
		{"invalid variable name", "{{ 1abc }}", "invalid variable syntax in notification template"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assertNotificationError(t, validateNotificationTemplate(tc.template), tc.want)
		})
	}
}

func TestValidateNotificationEvents(t *testing.T) {
	for _, tc := range []struct {
		name   string
		events []string
		scope  string
		want   string
	}{
		{"single node event", []string{"succeeded"}, "", ""},
		{"all node events", []string{"succeeded", "failed", "waiting"}, "node", ""},
		{"run without waiting", []string{"succeeded", "failed"}, "run", ""},
		{"empty", nil, "", "select 1 to 3 notification trigger events"},
		{"more than three", []string{"succeeded", "failed", "waiting", "succeeded"}, "", "select 1 to 3 notification trigger events"},
		{"duplicate", []string{"failed", "failed"}, "", "unsupported notification trigger event"},
		{"unknown", []string{"started"}, "", "unsupported notification trigger event"},
		{"run waiting", []string{"succeeded", "waiting"}, "run", "unsupported notification trigger event"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assertNotificationError(t, validateNotificationEvents(tc.events, tc.scope), tc.want)
		})
	}
}

func TestValidateNotificationBindingCheckOrder(t *testing.T) {
	for _, tc := range []struct {
		name    string
		binding NotificationBinding
		want    string
	}{
		{"valid", NotificationBinding{Events: []string{"succeeded"}, Template: "{{status}}"}, ""},
		{"scope before template", NotificationBinding{Scope: "bad", Template: "{{secret}}"}, "invalid notification scope"},
		{"template length before variables", NotificationBinding{Template: strings.Repeat("{{secret}}", 1201)}, "notification template cannot exceed 12000 bytes"},
		{"instruction length before variables", NotificationBinding{AIInstruction: strings.Repeat("x", 4001), Template: "{{secret}}"}, "AI notification instruction cannot exceed 4000 bytes"},
		{"template before events", NotificationBinding{Template: "{{secret}}"}, "notification template contains unsupported variable: secret"},
		{"events last", NotificationBinding{Template: "{{status}}", Scope: "run", Events: []string{"waiting"}}, "unsupported notification trigger event"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assertNotificationError(t, ValidateNotificationBinding(tc.binding), tc.want)
		})
	}
}

func assertNotificationError(t *testing.T, err error, want string) {
	t.Helper()
	if want == "" {
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		return
	}
	if err == nil || err.Error() != want {
		t.Fatalf("error = %v, want %q", err, want)
	}
}
