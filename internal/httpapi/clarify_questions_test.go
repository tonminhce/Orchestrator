package httpapi

import (
	"encoding/json"
	"strings"
	"testing"

	"agentflow/internal/locale"
)

func TestSubmitClarificationQuestionTypes(t *testing.T) {
	for _, tc := range []struct {
		name, question, wantError string
	}{
		{"choice", `{"id":"q1","question":"How should the ID be entered?","options":["CLI","File"]}`, ""},
		{"multi choice", `{"id":"q1","question":"Which fields should be updated?","options":["push_time","retry"],"multiSelect":true}`, ""},
		{"missing options", `{"id":"q1","question":"How should the ID be entered?"}`, "at least two distinct options"},
		{"empty options", `{"id":"q1","question":"How should the ID be entered?","options":[]}`, "at least two distinct options"},
		{"blank options", `{"id":"q1","question":"How should the ID be entered?","options":[" ",""]}`, "at least two distinct options"},
		{"duplicate options", `{"id":"q1","question":"How should the ID be entered?","options":["File"," File "]}`, "at least two distinct options"},
		{"free text", `{"id":"q1","question":"What is the file path?","options":[],"freeText":true}`, ""},
		{"free text with choices", `{"id":"q1","question":"What is the file path?","options":["A","B"],"freeText":true}`, "options=[]"},
		{"free text multi", `{"id":"q1","question":"What is the file path?","options":[],"freeText":true,"multiSelect":true}`, "multiSelect=false"},
		{"missing question text", `{"id":"q1","question":"","options":["A","B"]}`, "Question text is empty"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := json.RawMessage(`{"summary":"User confirmation required","ready":false,"questions":[` + tc.question + `]}`)
			_, err := parseSubmitClarificationArgs(locale.English, raw)
			if tc.wantError == "" {
				if err != nil {
					t.Fatal(err)
				}
			} else if err == nil || !strings.Contains(err.Error(), tc.wantError) {
				t.Fatalf("want error containing %q, got %v", tc.wantError, err)
			}
		})
	}
	if _, err := parseSubmitClarificationArgs(locale.English, json.RawMessage(`{"summary":"All information is complete; ready to start","ready":true,"questions":[]}`)); err != nil {
		t.Fatalf("ready result does not need questions: %v", err)
	}
}

func TestInvalidClarificationCanBeCorrectedInSameSession(t *testing.T) {
	session := &AgentToolSession{Mode: AgentToolClarify, Final: make(chan AgentTerminalResult, 1)}
	gateway := &agentToolGateway{}
	invalid := json.RawMessage(`{"summary":"Business reason is unclear","ready":false,"questions":[],"assessment":{"missing":["Business reason is unclear"]}}`)
	result, err := gateway.callTerminal(session, submitClarificationTool, invalid)
	if err != nil || result["isError"] != true {
		t.Fatalf("validation must be a recoverable tool error: %v %v", result, err)
	}
	if session.finished() {
		t.Fatal("invalid submission must not finish the session")
	}
	if _, ok := session.takeFinal(); ok {
		t.Fatal("invalid submission must not produce a UI result")
	}
	corrected := json.RawMessage(`{"summary":"Need to confirm the fix goal","ready":false,"questions":[{"id":"q1","question":"What is the goal of this fix?","options":["Update local status only","Resend billing invoice"],"multiSelect":false}]}`)
	result, err = gateway.callTerminal(session, submitClarificationTool, corrected)
	if err != nil || result["isError"] == true {
		t.Fatalf("corrected submission failed: %v %v", result, err)
	}
	final, ok := session.takeFinal()
	if !ok || final.Clarification == nil || len(final.Clarification.Questions) != 1 || len(final.Clarification.Questions[0].Options) != 2 {
		t.Fatalf("corrected questions must reach the UI: %+v", final)
	}
}
