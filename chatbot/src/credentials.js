import { EXECUTORS, personalEngineConfigured } from "./engines.js";
import { uiText } from "./display-copy.js";

// Personal credentials configured under Personal settings -> Personal credentials. Field names match
// the inputs there so the parent page can scroll to and focus the right card.
// Keep the rules in sync with credentialHint in web/app/access.js.
const agentCLIFields = EXECUTORS.filter(({ id }) => !["codebuddy", "codex", "claude-code"].includes(id))
  .map(({ id, label }) => [`agentCli.${id}`, id === "cursor" ? "Cursor CLI" : label]);

export const CREDENTIALS = {
  executors: "Executor",
  ...Object.fromEntries(agentCLIFields.map(([field, name]) => [field, `${name} API Key`])),
  codeBuddyApiKey: "CodeBuddy API Key",
  codexApiKey: "Codex API Key",
  claudeCodeApiKey: "Claude Code API Key",
  gitToken: "GitHub Git Token",
  gitSshKey: "Git SSH keys",
  gitHttpCredentials: "Git access tokens",
};

export function credentialFieldForEngine(engine) {
  if (engine === "codebuddy") return "codeBuddyApiKey";
  if (engine === "codex") return "codexApiKey";
  if (engine === "claude-code") return "claudeCodeApiKey";
  const field = `agentCli.${engine}`;
  return Object.hasOwn(CREDENTIALS, field) ? field : "executors";
}

// A CodeBuddy key only works on the edition that issued it, and the CLI
// treats an unrecognized environment as International. Keep in sync with
// CODEBUDDY_ENVIRONMENTS in web/app/workbench.js and
// domain.NormalizeCodeBuddyInternetEnvironment.
export const CODEBUDDY_ENVIRONMENTS = [
  {
    value: "",
    label: "International",
    site: "codebuddy.ai",
    keyUrl: "https://www.codebuddy.ai/profile/keys",
  },
  {
    value: "internal",
    label: "China",
    site: "copilot.tencent.com",
    keyUrl: "https://copilot.tencent.com/profile/",
  },
  {
    value: "ioa",
    label: "iOA",
    site: "tencent.sso.copilot.tencent.com",
    keyUrl: "https://tencent.sso.copilot.tencent.com/profile/keys",
  },
];

const CODEBUDDY_ENVIRONMENT_ALIASES = new Map([
  ["public", ""],
  ["intl", ""],
  ["international", ""],
  ["International", ""],
  ["china", "internal"],
  ["cn", "internal"],
  ["China", "internal"],
]);

// codeBuddyEnvironment returns null for a value the CLI would not recognize.
// The CLI receives the stored text as-is, so only the exact values count.
export function codeBuddyEnvironment(value) {
  const key = String(value || "").trim();
  return CODEBUDDY_ENVIRONMENTS.find((env) => env.value === key) || null;
}

// codeBuddyEnvironmentIntent guesses what an old free-text value meant
// (china -> China) so the fix can be preselected.
export function codeBuddyEnvironmentIntent(value) {
  const key = String(value || "").trim().toLowerCase();
  const normalized = CODEBUDDY_ENVIRONMENT_ALIASES.has(key)
    ? CODEBUDDY_ENVIRONMENT_ALIASES.get(key)
    : key;
  return CODEBUDDY_ENVIRONMENTS.find((env) => env.value === normalized) || null;
}

// codeBuddyEnvironmentLegacy is true for a stored value the CLI does not take
// as written; it connects to International until the value is saved again.
export function codeBuddyEnvironmentLegacy(value) {
  const raw = String(value || "").trim();
  return !!raw && !codeBuddyEnvironment(raw);
}

export function codeBuddyKeyURL(value) {
  return (codeBuddyEnvironmentIntent(value) || CODEBUDDY_ENVIRONMENTS[0])
    .keyUrl;
}

// Advisory only: a third-party model key is accepted but CodeBuddy answers it
// with 401.
export function codeBuddyKeyWarning(key) {
  const text = String(key || "").trim();
  if (!text || text.startsWith("ck_")) return "";
  return /^sk-/i.test(text)
    ? "This looks like a key for a third-party model such as DeepSeek or OpenAI, which CodeBuddy rejects. Put third-party keys in the Claude Code or Codex credential under Personal settings and set a base URL."
    : "CodeBuddy API keys usually start with ck_; make sure you copied a CodeBuddy key";
}

// Where and how to get each credential. Keep in sync with
// assistantCredentialRules in internal/httpapi/assistant_run_view.go.
export const CREDENTIAL_GUIDES = {
  gitSshKey: {
    steps: [
      "Add the dedicated public key to your hosting account and grant repository write access if needed",
      "Under Personal settings → Git SSH keys, add a passphrase-free private key for this host. Repositories on the same host share it. Ask a platform admin to register the host public key under Platform admin → Git host trust.",
      "Come back here and retry",
    ],
  },
  gitHttpCredentials: {
    steps: [
      "Create a repository-scoped, least-privilege personal access token on your Git host",
      "Under Personal settings → Git access tokens, add a token for this HTTPS host and turn on Provide to workspaces",
      "Come back here and retry",
    ],
  },
  gitToken: {
    url: "/#/settings",
    link: "Connect GitHub",
    steps: [
      "Under Personal settings, click Connect GitHub, copy the device code, and authorize it on GitHub",
      "When adding a repository, click Choose one of my GitHub repositories, then pick the repository and default branch",
      "If an admin has not configured GitHub authorization, you can also paste a PAT with read and write access to Contents and Pull requests",
      "Come back here and click Retry step",
    ],
  },
  codeBuddyApiKey: {
    url: CODEBUDDY_ENVIRONMENTS[0].keyUrl,
    link: "Open CodeBuddy to create a key",
    steps: [
      "Create an API key on the site your CodeBuddy account uses (International, China, or iOA) and copy it",
      "Under Personal settings → CodeBuddy API Key, select the same network, paste the key, and save. Keys for third-party models such as DeepSeek do not work here.",
      "Come back here and click Retry step",
    ],
  },
  codexApiKey: {
    steps: [
      "Under Personal settings → Codex API Key, enter the key and base URL and save, or switch the runner back to local sign-in",
      "Come back here and click Retry step",
    ],
  },
  claudeCodeApiKey: {
    steps: [
      "Under Personal settings → Claude Code API Key, enter the key and base URL and save, or switch the runner back to local sign-in",
      "Come back here and click Retry step",
    ],
  },
};

// credentialGuide points the CodeBuddy link at the key page of the edition
// the credential owner has selected.
export function credentialGuide(field, owner) {
  if (field === "executors") return { steps: [uiText("Add the executor you want in Personal settings, then retry", "Add an executor in Personal settings and retry")] };
  if (field?.startsWith("agentCli.") && Object.hasOwn(CREDENTIALS, field)) {
    return { steps: [uiText(`Open Personal settings → ${CREDENTIALS[field]} to check your credentials, save, and retry`, `Open Personal settings → ${CREDENTIALS[field]} to check your credentials, save, and retry`)] };
  }
  const guide = CREDENTIAL_GUIDES[field];
  if (!guide || field !== "codeBuddyApiKey") return guide || null;
  if (owner?.codeBuddyBaseUrl) {
    return { steps: [uiText("In Personal settings, check the base URL, key, and model permissions for the custom CodeBuddy gateway", "Check the custom CodeBuddy gateway Base URL, API key, and model permissions in Personal settings"), uiText("Use Test connection to check the gateway, then come back and retry", "Use “Test connection” to verify the gateway, then return and retry")] };
  }
  const env =
    codeBuddyEnvironmentIntent(owner?.codeBuddyInternetEnvironment) ||
    CODEBUDDY_ENVIRONMENTS[0];
  return { ...guide, url: env.keyUrl, link: uiText(`Open CodeBuddy ${env.label} to create a key`, `Open CodeBuddy ${env.label} to create a key`) };
}

export function credentialFieldConfigured(user, field) {
  if (field === "executors") return EXECUTORS.some(({ id }) => personalEngineConfigured(user, id));
  if (field.startsWith("agentCli.")) return personalEngineConfigured(user, field.slice("agentCli.".length));
  return Boolean(user?.[`${field}Configured`]);
}

const RULES = [
  ["executors", /configure credentials for at least one CLI|select an executor with personal credentials configured/i],
  ...agentCLIFields.map(([field, name]) => [field, new RegExp(`\\b${name}[^.\\n]{0,20}API Key`, "i")]),
  ["codexApiKey", /Codex[^.\n]{0,64}(?:API Key|\b40[13]\b)|\b40[13]\b[^.\n]{0,64}Codex/i],
  ["claudeCodeApiKey", /Claude Code[^.\n]{0,16}API Key/i],
  [
    "codeBuddyApiKey",
    /CodeBuddy[^.\n]{0,20}(API Key|Key|credentials)/i,
  ],
  [
    "gitSshKey",
    /Git SSH (?:key|private key)/i,
  ],
  [
    "gitToken",
    /Git Token|Git access token|could not read Username|Authentication failed|HTTP Basic: Access denied|terminal prompts disabled|requested URL returned error: 40[13]/i,
  ],
];

// credentialHint recognizes errors caused by a missing or rejected personal
// credential. owner is true when the message says the credential belongs to
// the responsible user (LOOP runs use their credentials, not the viewer's).
export function credentialHint(text) {
  const message = String(text || "");
  if (!message) return null;
  for (const [field, rule] of RULES)
    if (rule.test(message))
      return {
        field,
        label: CREDENTIALS[field],
        owner: /owner|responsible|assignee|that account/i.test(message),
      };
  return null;
}

export function openCredentialSettings(field, sshRemote, { returnToQuickAccess = false } = {}) {
  const credential = field === "executors" || Object.hasOwn(CREDENTIALS, field) ? field : "";
  const resume = credential === "executors" && returnToQuickAccess;
  if (window.parent !== window) {
    window.parent.postMessage(
      {
        type: "agentflow-chat-open-view", view: "settings", credential,
        ...(credential === "gitSshKey" && sshRemote ? { sshRemote } : {}),
        ...(resume ? { returnToQuickAccess: true } : {}),
      },
      location.origin,
    );
  } else if (resume) {
    const current = new URL(location.href);
    current.searchParams.set("quickAccess", "1");
    history.replaceState(history.state, "", current);
    const settings = new URL("/", location.origin);
    for (const [key, source] of [["projectId", "projectId"], ["chatSession", "session"]]) {
      const value = current.searchParams.get(source);
      if (value) settings.searchParams.set(key, value);
    }
    settings.hash = "/settings/executors/quick-access";
    location.assign(settings);
  } else {
    location.href = credential === "executors" ? "/#/settings/executors" : credential ? `/#/settings/credential/${encodeURIComponent(credential)}` : "/#/settings";
  }
}
