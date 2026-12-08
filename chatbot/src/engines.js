import { uiText } from "./display-copy.js";

// CLIs that AI Chat can run on. The list comes from GET /api/assistant/models
// (`engines`); models without `engine` run on CodeBuddy.
export const defaultEngine = "codebuddy";

// Main Bot can run on any configured agent CLI.
export const EXECUTORS = [
  { id: "codebuddy", icon: "sparkles", label: "CodeBuddy", detail: "Runs on the shared models the platform enables, or configure your own CodeBuddy API key." },
  { id: "codex", icon: "terminal", label: "Codex", detail: "Uses the Codex CLI with your personal Codex API key." },
  { id: "claude-code", icon: "brain", label: "Claude Code", detail: "Uses the Claude Code CLI with your personal Claude Code API key." },
  { id: "opencode", icon: "terminal", label: "OpenCode", detail: "Uses OpenCode with your personal API key." },
  { id: "cursor", icon: "terminal", label: "Cursor", detail: "Uses the Cursor CLI with your personal API key." },
  { id: "agy", icon: "sparkles", label: "Antigravity", detail: "Uses Antigravity with your personal API key." },
  { id: "kimi", icon: "sparkles", label: "Kimi Code", detail: "Uses Kimi Code with your personal API key." },
  { id: "pi", icon: "terminal", label: "Pi", detail: "Uses Pi with your personal API key." },
  { id: "dsh", icon: "terminal", label: "DeepSeek Harness", detail: "Uses DeepSeek Harness with your personal API key." },
  { id: "zcode", icon: "terminal", label: "ZCode", detail: "Uses ZCode with your personal API key." },
];

// Bundled logo per CLI; an unknown CLI falls back to its model's brand.
const brands = {
  codebuddy: "codebuddy", codex: "codex", "claude-code": "claude",
  opencode: "opencode", cursor: "cursor", agy: "antigravity", kimi: "kimi-code", pi: "pi", dsh: "deepseek", zcode: "zhipu",
};
export const engineBrand = (id) => Object.hasOwn(brands, id) ? brands[id] : "";

export function personalEngineConfigured(user, engine) {
  switch (engine) {
    case "codebuddy": return Boolean(user?.codeBuddyApiKeyConfigured);
    case "codex": return Boolean(user?.codexApiKeyConfigured);
    case "claude-code": return Boolean(user?.claudeCodeApiKeyConfigured);
    default: return Boolean(user?.agentCliCredentials?.[engine]?.apiKeyConfigured);
  }
}

export const modelEngine = (model) => model?.engine || defaultEngine;

const modelEnginePrefix = (id) => /^([a-z][a-z0-9-]*):./.exec(id || "")?.[1];

/** The CLI an ID runs on: the catalog entry, else the "cli:model" prefix. */
export function engineOfModel(id, models = []) {
  const listed = models.find((m) => m.id === id);
  if (listed) return modelEngine(listed);
  return modelEnginePrefix(id) || defaultEngine;
}

export const concreteModel = (model, engine = modelEngine(model)) =>
  !!model?.id && model.id !== "default" && model.id !== `${engine}:default` &&
  (engine !== "codebuddy" || (model.id !== "default-model" && model.id !== "codebuddy:default-model"));

// Match assistantValidEngineModel and reserve the platform default sentinel.
export function validCustomModelID(id) {
  return !!id && id !== "default" && new TextEncoder().encode(id).length <= 128 &&
    !id.startsWith("-") && !/[\x00-\x20\x7f"'\x60\\]/u.test(id);
}

export const engineModels = (models, engine) =>
  (models || []).filter((m) => modelEngine(m) === engine && concreteModel(m, engine));

// Mirrors assistantEngineMissingKey in internal/httpapi/assistant_engines.go;
// credentialHint turns it into a "Configure" button.
export function engineMissingKeyMessage(engine) {
  if (engine.id === defaultEngine) return uiText("Set your own CodeBuddy API key in Personal settings first", "Configure your CodeBuddy API Key in Personal settings first");
  return uiText(`Configure your ${engine.name} API Key in Personal settings before using ${engine.name} models`, `Configure your ${engine.name} API Key in Personal settings before using ${engine.name} models`);
}

const executorLabels = new Map(EXECUTORS.map(({ id, label }) => [id, label]));

function legacyEngine(id) {
  id = String(id ?? "").trim().toLowerCase();
  if (id === "claude") return "claude-code";
  return id !== defaultEngine && executorLabels.has(id) ? id : "";
}

/** CLI label for a saved reply, including messages from before model prefixes. */
export function replyEngineLabel(model, legacyExecutor, speakerAgentId) {
  const label = executorLabels.get(modelEnginePrefix(model));
  if (label) return label;
  if (!model || speakerAgentId) return "";
  return executorLabels.get(legacyEngine(legacyExecutor) || defaultEngine);
}

/**
 * The CLI that wrote a conversation's latest own reply, "" before the first.
 * Mirrors assistantConversationEngine: a conversation stays on that CLI,
 * because its native session holds tool calls another CLI cannot resume.
 * An unprefixed model falls back to the session's stored executor.
 */
export function conversationEngine(messages, models = [], legacyExecutor = "") {
  for (let i = (messages?.length || 0) - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== "assistant" || m.speakerAgentId || !m.model) continue;
    if (executorLabels.has(modelEnginePrefix(m.model))) return engineOfModel(m.model, models);
    const legacy = legacyEngine(legacyExecutor);
    if (legacy) return legacy;
    return engineOfModel(m.model, models);
  }
  return "";
}

export function engineDetail(engine, models) {
  if (!engine.configured) return uiText(`No ${engine.name} API Key configured — select to set it in Personal settings`, `No ${engine.name} API Key configured — select to set it in Personal settings`);
  const count = engineModels(models, engine.id).length;
  return count ? uiText(`${count} available ${count === 1 ? "model" : "models"}`, `${count} available ${count === 1 ? "model" : "models"}`) : uiText("No models available", "No available models");
}
