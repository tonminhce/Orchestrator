package runtime

import (
	_ "embed"
	"errors"
	"os"
	"strings"

	"agentflow/internal/domain"
)

const (
	AgentCLIProtocolQoder   = domain.AgentCLIProtocolQoder
	AgentCLIProtocolQoderCN = domain.AgentCLIProtocolQoderCN
)

// IsPiQoderProtocol reports whether protocol uses the embedded pi-provider-qoder extension.
func IsPiQoderProtocol(protocol string) bool {
	return domain.IsPiQoderProtocol(protocol)
}

//go:embed pi_provider_qoder/package.json
var piProviderQoderPackageJSON []byte

//go:embed pi_provider_qoder/dist/index.js
var piProviderQoderIndexJS []byte

const (
	piProviderQoderPackagePath = ".pi/agent/extensions/pi-provider-qoder/package.json"
	piProviderQoderEntryPath   = ".pi/agent/extensions/pi-provider-qoder/dist/index.js"
)

var (
	piQoderGlobalModelIDs = []string{
		"Auto",
		"Ultimate",
		"Fast",
		"Efficient",
		"Sonus",
		"Qwen4-Max",
		"Qwen3.8-Max",
		"Qwen3.8-Flash",
		"Kimi-K3.1-Pro",
		"Kimi-K2.8-Preview",
		"GLM-5.4",
		"GLM-5.3",
		"GLM-5.3-Flash",
		"DeepSeek-V4-Pro",
		"DeepSeek-Flash",
		"MiniMax-M3.1-Flash",
	}
	piQoderCNModelIDs = []string{
		"Auto",
		"Qwen3.7-Max",
		"Qwen3.7-Plus",
		"Qwen3.6-Flash",
		"DeepSeek-V4-Pro",
		"DeepSeek-V4-Flash",
		"GLM-5.2",
		"Kimi-K2.7-Code",
		"MiniMax-M2.7",
	}
)

// PiQoderModels returns the built-in model catalog for the given Qoder protocol.
func PiQoderModels(protocol string) []domain.CLIModel {
	var ids []string
	switch strings.TrimSpace(protocol) {
	case AgentCLIProtocolQoder:
		ids = piQoderGlobalModelIDs
	case AgentCLIProtocolQoderCN:
		ids = piQoderCNModelIDs
	default:
		return nil
	}
	out := make([]domain.CLIModel, 0, len(ids))
	for _, id := range ids {
		out = append(out, domain.CLIModel{ID: id})
	}
	return out
}

func piQoderModelArg(protocol, model string) string {
	trimmed := strings.TrimSpace(model)
	for _, prefix := range []string{"agentflow/", AgentCLIProtocolQoder + "/", AgentCLIProtocolQoderCN + "/"} {
		if stripped, ok := strings.CutPrefix(trimmed, prefix); ok {
			trimmed = stripped
			break
		}
	}
	return protocol + "/" + trimmed
}

func writePiQoderExtension(home AgentCLIHome) error {
	if err := writeAgentCLIFile(home, piProviderQoderPackagePath, piProviderQoderPackageJSON); err != nil {
		return err
	}
	return writeAgentCLIFile(home, piProviderQoderEntryPath, piProviderQoderIndexJS)
}

func removePiQoderExtension(home AgentCLIHome) error {
	root, err := openAgentCLIHome(home)
	if err != nil {
		return err
	}
	defer root.Close()
	for _, rel := range []string{piProviderQoderEntryPath, piProviderQoderPackagePath} {
		if err := root.Remove(rel); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}
