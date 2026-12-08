package runtime

import (
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

// CodeBuddyCredentialRejectionMessage identifies the attempted issuing site
// without repeating provider text or any part of the credential.
func CodeBuddyCredentialRejectionMessage(credential CodeBuddyCredential, status int) string {
	if strings.TrimSpace(credential.BaseURL) != "" {
		return fmt.Sprintf("The custom gateway rejected the CodeBuddy API Key (HTTP %d). Check the gateway Base URL, key, and model permissions, then test the connection again.", status)
	}
	site := "International"
	switch strings.TrimSpace(credential.InternetEnvironment) {
	case "internal":
		site = "China"
	case "ioa":
		site = "iOA"
	}
	if credential.Sponsored {
		return fmt.Sprintf("%s rejected the platform shared CodeBuddy API Key (HTTP %d). Contact an administrator to check the issuing site and model permissions.", site, status)
	}
	detail := "authentication failed"
	if status == http.StatusForbidden {
		detail = "access denied; please also check the key's model permissions"
	}
	return fmt.Sprintf("CodeBuddy API Key %s on %s (HTTP %d). A key is only valid on the site where it was issued. Check the site and key in Personal settings, then test the connection again.", detail, site, status)
}

var codeBuddyCredentialStatus = regexp.MustCompile(`(?i)\b(?:HTTP(?:/[0-9.]+)?\s+|status(?:\s+code)?[\s:=]+)(40[13])\b`)

// ExplainCodeBuddyCredentialRejection normalizes a terminal authentication
// error from a node's CLI. A successful report may cite an HTTP error as
// evidence, so only a bare rejection frame is recognized outside an error.
func ExplainCodeBuddyCredentialRejection(credential CodeBuddyCredential, output string, err error) error {
	status := ""
	if err != nil {
		text := strings.ToLower(err.Error())
		if strings.Contains(text, "codebuddy") || strings.Contains(text, "api key") || strings.Contains(text, "model service") {
			if match := codeBuddyCredentialStatus.FindStringSubmatch(text); len(match) > 1 {
				status = match[1]
			}
		}
	}
	if status == "" {
		text := strings.TrimSpace(output)
		code, _, _ := strings.Cut(text, " ")
		if len(text) < 120 && !strings.ContainsAny(text, "\r\n") && (code == "401" || code == "403") {
			status = code
		}
	}
	if status == "" {
		return err
	}
	code, _ := strconv.Atoi(status)
	return errors.New(CodeBuddyCredentialRejectionMessage(credential, code))
}
