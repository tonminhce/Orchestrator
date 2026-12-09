package httpapi

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"agentflow/internal/locale"
	"agentflow/internal/runtime"

	"github.com/gin-gonic/gin"
)

// A CLI install outlives the browser request. Closing the page cancels the
// request context, and the download must keep going on the server.
const cliInstallTimeout = 10 * time.Minute

type cliInstallJob struct {
	done  chan struct{}
	state cliInstallResponse
}

type cliInstallResponse struct {
	Engine    string    `json:"engine"`
	Status    string    `json:"status"`
	Error     string    `json:"error,omitempty"`
	StartedAt time.Time `json:"startedAt,omitzero"`
	UpdatedAt time.Time `json:"updatedAt,omitzero"`
	runtime.CLIInstallProgress
}

var cliInstallHTTPFailure = regexp.MustCompile(`\x{5b89}\x{88c5}\x{811a}\x{672c}\x{4e0b}\x{8f7d}\x{5931}\x{8d25}\x{ff08}HTTP ([0-9]+)\x{ff09}`)

var englishCLIInstallDetails = strings.NewReplacer(
	"\u5b89\u88c5\u811a\u672c\u4e0b\u8f7d\u5fc5\u987b\u4f7f\u7528 HTTPS", "The installation script must be downloaded over HTTPS",
	"\u670d\u52a1\u5668\u4e0a\u6ca1\u6709 bash\uff0c\u65e0\u6cd5\u5b89\u88c5", "The server needs bash to install this CLI",
	"\u670d\u52a1\u5668\u4e0a\u6ca1\u6709 npm\uff0c\u65e0\u6cd5\u5b89\u88c5", "The server needs npm to install this CLI",
	"\u6ca1\u6709\u914d\u7f6e CLI \u5b89\u88c5\u76ee\u5f55", "No CLI installation directory is configured",
	"\u65e0\u6cd5\u786e\u5b9a\u5b89\u88c5\u7528\u6237\u7684\u4e3b\u76ee\u5f55", "Could not locate the installer user's home directory",
	"\u51c6\u5907\u5b89\u88c5\u76ee\u5f55\u5931\u8d25\uff1a", "Could not prepare the installation directory: ",
	"\u4e0b\u8f7d\u5b98\u65b9\u5b89\u88c5\u811a\u672c\u5931\u8d25\uff1a", "Could not download the official installation script: ",
	"\u5b89\u88c5\u540e\u6ca1\u6709\u627e\u5230\u53ef\u6267\u884c\u6587\u4ef6 ", "Executable not found after installation: ",
	"\u542f\u7528\u5b89\u88c5\u7ed3\u679c\u5931\u8d25\uff1a", "Could not activate the installation: ",
	"\u7b49\u5f85\u5b89\u88c5\u8d85\u65f6\u6216\u5df2\u53d6\u6d88\uff1a", "Waiting for installation timed out or was canceled: ",
	"\u5b89\u88c5\u8d85\u65f6\u6216\u5df2\u53d6\u6d88", "Installation timed out or was canceled",
)

// The same server install may be viewed by clients using different languages.
func (state cliInstallResponse) localized(lang locale.Language) cliInstallResponse {
	if lang != locale.English || !locale.ContainsHan(state.Error) {
		return state
	}
	message := state.Error
	if tail, ok := strings.CutPrefix(message, "\u5b89\u88c5 "); ok {
		if engine, cause, ok := strings.Cut(tail, " \u5931\u8d25\uff1a"); ok {
			message = "Could not install " + engine + ": " + cause
		}
	}
	if tail, ok := strings.CutPrefix(message, "\u5b89\u88c5\u7ed3\u675f\u540e\uff0c\u4f1a\u8bdd\u4ecd\u65e0\u6cd5\u627e\u5230 "); ok {
		message = "The executable is still unavailable after installation: " + strings.TrimSuffix(tail, " \u53ef\u6267\u884c\u6587\u4ef6")
	}
	message = englishCLIInstallDetails.Replace(message)
	message = cliInstallHTTPFailure.ReplaceAllString(message, "Could not download the installation script (HTTP $1)")
	if locale.ContainsHan(message) {
		message = "The CLI could not be installed. Try again or ask your administrator to review the installation log."
	}
	state.Error = message
	return state
}

var (
	// The lock protects the job registry and the snapshots served to clients.
	cliInstallJobsMu sync.Mutex
	cliInstallJobs   = map[string]*cliInstallJob{}
)

// installCLI downloads one allowlisted CLI onto this server after a conversation
// failed because it was missing. The body selects an engine id, not a package.
func (h *assistantHandlers) installCLI(c *gin.Context) {
	lang := locale.Request(c.Request)
	if _, ok := h.requestUser(c.Request, true); !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Sign in to install a CLI."})
		return
	}
	var body struct {
		Engine string `json:"engine"`
	}
	if !decode(c, &body) {
		return
	}
	engine := assistantInstallEngine(body.Engine)
	if !runtime.OnDemandInstallable(engine) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "This CLI cannot be installed from a conversation."})
		return
	}
	c.Header("Cache-Control", "private, no-store")
	job := h.startCLIInstall(engine)
	if strings.EqualFold(strings.TrimSpace(c.GetHeader("Prefer")), "respond-async") {
		c.Header("Preference-Applied", "respond-async")
		if job == nil {
			c.JSON(http.StatusOK, cliInstallResponse{Engine: engine, Status: "installed"})
		} else {
			cliInstallJobsMu.Lock()
			state := job.state
			cliInstallJobsMu.Unlock()
			c.JSON(http.StatusAccepted, state.localized(lang))
		}
		return
	}

	// Older clients treat a successful POST as a completed installation.
	if job != nil {
		select {
		case <-job.done:
			if job.state.Error != "" {
				c.JSON(http.StatusBadGateway, gin.H{"error": job.state.localized(lang).Error})
				return
			}
		case <-c.Request.Context().Done():
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"engine": engine, "installed": true})
}

// cliInstallStatus reports an install that continues after the page is closed
// or reloaded. The button reads this instead of remembering the click locally.
func (h *assistantHandlers) cliInstallStatus(c *gin.Context) {
	lang := locale.Request(c.Request)
	if _, ok := h.requestUser(c.Request, true); !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Sign in to check CLI installation status."})
		return
	}
	engine := assistantInstallEngine(c.Query("engine"))
	if !runtime.OnDemandInstallable(engine) && engine != runtime.AgentCLIZCode {
		c.JSON(http.StatusBadRequest, gin.H{"error": "This CLI cannot be installed from a conversation."})
		return
	}
	c.Header("Cache-Control", "private, no-store")
	c.JSON(http.StatusOK, h.cliInstallState(engine).localized(lang))
}

// cliInstallState is what a reloaded page should show for engine.
func (h *assistantHandlers) cliInstallState(engine string) cliInstallResponse {
	state := cliInstallResponse{Engine: engine, Status: "missing"}
	cliInstallJobsMu.Lock()
	if job := cliInstallJobs[engine]; job != nil {
		state = job.state
	}
	cliInstallJobsMu.Unlock()
	if state.Status == "installing" {
		return state
	}
	if _, err := resolveAssistantEngineBin(engine); err == nil {
		if state.Status == "installed" {
			return state
		}
		return cliInstallResponse{Engine: engine, Status: "installed"}
	}
	if state.Status == "failed" {
		return state
	}
	return cliInstallResponse{Engine: engine, Status: "missing"}
}

// startCLIInstall returns the in-flight install for engine, starting one when
// none is running. A finished attempt does not block the next click. The work
// uses a background context, so a disconnected browser does not stop npm or
// the provider installer.
func (h *assistantHandlers) startCLIInstall(engine string) *cliInstallJob {
	cliInstallJobsMu.Lock()
	defer cliInstallJobsMu.Unlock()
	if job := cliInstallJobs[engine]; job != nil && job.state.Status == "installing" {
		return job
	}
	if _, err := resolveAssistantEngineBin(engine); err == nil {
		return nil
	}
	now := time.Now().UTC()
	job := &cliInstallJob{
		done: make(chan struct{}),
		state: cliInstallResponse{
			Engine: engine, Status: "installing", StartedAt: now, UpdatedAt: now,
			CLIInstallProgress: runtime.CLIInstallProgress{Phase: runtime.CLIInstallWaiting},
		},
	}
	cliInstallJobs[engine] = job
	go h.runCLIInstall(engine, job)
	return job
}

func (h *assistantHandlers) runCLIInstall(engine string, job *cliInstallJob) {
	ctx, cancel := context.WithTimeout(context.Background(), cliInstallTimeout)
	defer cancel()
	_, err := runtime.InstallOnDemandCLIWithProgress(ctx, engine, job.report)
	if err == nil {
		job.report(runtime.CLIInstallProgress{Phase: runtime.CLIInstallVerifying})
		if _, resolveErr := resolveAssistantEngineBin(engine); resolveErr != nil {
			err = fmt.Errorf("The %s executable is still unavailable after installation", assistantEngineLabel(engine))
		}
	}
	if err != nil {
		log.Printf("assistant CLI install %s: %v", engine, err)
	} else {
		if engine == assistantEngineCodeBuddy {
			// Discovery before the install cached an empty catalog.
			forgetCLIModels()
		}
		h.noteCLIInstalled(engine)
	}
	cliInstallJobsMu.Lock()
	job.state.Status = "installed"
	job.state.UpdatedAt = time.Now().UTC()
	if err != nil {
		job.state.Status = "failed"
		job.state.Error = err.Error()
	}
	close(job.done)
	cliInstallJobsMu.Unlock()
}

func (job *cliInstallJob) report(progress runtime.CLIInstallProgress) {
	cliInstallJobsMu.Lock()
	defer cliInstallJobsMu.Unlock()
	if job.state.CLIInstallProgress != progress {
		job.state.CLIInstallProgress = progress
		job.state.UpdatedAt = time.Now().UTC()
	}
}

// noteCLIInstalled replaces the failure the conversation stored before the
// CLI existed, including the generic generation message for that engine.
func (h *assistantHandlers) noteCLIInstalled(engine string) {
	if h == nil || h.repo == nil {
		return
	}
	missing := (assistantCLIMissingError{engine: engine}).Error()
	notice := assistantCLIInstalledNotice(engine)
	if err := h.repo.ReplaceInstalledCLIFailure(engine, missing, assistantGenerationFailedMessage, notice); err != nil {
		log.Printf("assistant CLI install notice %s: %v", engine, err)
	}
}

func assistantCLIInstalledNotice(engine string) string {
	return assistantEngineLabel(engine) + " is installed. Please resend your message."
}

func assistantInstallEngine(id string) string {
	switch strings.TrimSpace(id) {
	case "claude", assistantEngineClaude:
		return assistantEngineClaude
	default:
		return strings.TrimSpace(id)
	}
}
