package web

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestRunQueueInteraction(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed")
	}
	if out, err := exec.Command(node, "run_queue_test.js", appBundlePath(t)).CombinedOutput(); err != nil {
		t.Fatalf("run queue interaction: %v\n%s", err, out)
	}
}

func TestRunQueueAssets(t *testing.T) {
	for name, want := range map[string]string{
		"index.html":     `data-run-filter="queued">Pending`,
		"product-v4.css": ".info-tip:hover .info-tip-panel",
		"styles.css":     ".status.queued",
		"app.js":         "if(name!=='runs')stopQueuedRunRefresh()",
	} {
		data, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(data), want) {
			t.Fatalf("%s missing %q", name, want)
		}
	}
	page, err := os.ReadFile("index.html")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`<h1>Runs<span class="info-tip" tabindex="0"`, "All projects on the platform share the execution slots", "The default is 10 top-level LOOPs", "A platform admin can change it under Runners", "archives its workspace and frees its slot after 1 hour idle by default"} {
		if !strings.Contains(string(page), want) {
			t.Fatalf("run concurrency hint missing %q", want)
		}
	}
	data, err := os.ReadFile("app/runs.js")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Remove from queue", "host.dataset.controlSignature=runControlSignature(r)", "r.status!=='queued'", "if(r.status==='queued')", "Automatic · Waiting for a machine", "archive and release their slot after 1 hour idle by default"} {
		if !strings.Contains(string(data), want) {
			t.Fatalf("queued run controls missing %q", want)
		}
	}
}
