import { test } from "vitest";
import assert from "node:assert/strict";
import {
  CREDENTIAL_GUIDES,
  codeBuddyEnvironment,
  codeBuddyEnvironmentIntent,
  codeBuddyEnvironmentLegacy,
  codeBuddyKeyURL,
  codeBuddyKeyWarning,
  credentialGuide,
  credentialFieldConfigured,
  credentialHint,
} from "../src/credentials.js";

test("CodeBuddy key links follow the selected network environment", () => {
  assert.equal(codeBuddyKeyURL(""), "https://www.codebuddy.ai/profile/keys");
  assert.equal(codeBuddyKeyURL("internal"), "https://copilot.tencent.com/profile/");
  assert.equal(
    codeBuddyKeyURL(" iOA "),
    "https://tencent.sso.copilot.tencent.com/profile/keys",
  );
  assert.equal(codeBuddyKeyURL("typo"), "https://www.codebuddy.ai/profile/keys");
  assert.equal(codeBuddyKeyURL("china"), "https://copilot.tencent.com/profile/");
  // The CLI gets the stored text as-is, so only exact values are recognized.
  assert.equal(codeBuddyEnvironment(" internal ")?.value, "internal");
  for (const raw of ["china", "public", "iOA", "private-net"])
    assert.equal(codeBuddyEnvironment(raw), null, raw);
  assert.equal(codeBuddyEnvironmentIntent("china")?.value, "internal");
  assert.equal(codeBuddyEnvironmentIntent("public")?.value, "");
  assert.equal(codeBuddyEnvironmentIntent(" iOA ")?.value, "ioa");
  assert.equal(codeBuddyEnvironmentIntent("private-net"), null);
  assert.deepEqual(
    ["", "internal", "ioa", "china", "iOA", "private-net"].map(
      codeBuddyEnvironmentLegacy,
    ),
    [false, false, false, true, true, true],
  );
  assert.match(
    credentialGuide("codeBuddyApiKey", { codeBuddyInternetEnvironment: "china" })
      .link,
    /China/,
  );

  const intl = credentialGuide("codeBuddyApiKey", {});
  assert.equal(intl.url, "https://www.codebuddy.ai/profile/keys");
  const china = credentialGuide("codeBuddyApiKey", {
    codeBuddyInternetEnvironment: "internal",
  });
  assert.equal(china.url, "https://copilot.tencent.com/profile/");
  assert.match(china.link, /China/);
  assert.deepEqual(china.steps, CREDENTIAL_GUIDES.codeBuddyApiKey.steps);
  assert.equal(credentialGuide("gitToken", {}), CREDENTIAL_GUIDES.gitToken);
  assert.equal(credentialGuide("unknown", {}), null);
});

test("third-party model keys are flagged before CodeBuddy rejects them", () => {
  assert.equal(codeBuddyKeyWarning(""), "");
  assert.equal(codeBuddyKeyWarning("ck_abc"), "");
  assert.match(codeBuddyKeyWarning("sk-abc"), /third-party/);
  assert.match(codeBuddyKeyWarning("abc"), /ck_/);
});

test("credential errors from the platform link to the right setting", () => {
  const cases = [
    ["Platform-shared CodeBuddy supports these models (flash). To use another model, select an executor with personal credentials configured", "executors", false],
    ["Set your own CodeBuddy API key in Personal settings first", "codeBuddyApiKey", false],
    ["Set your personal CodeBuddy API key first", "codeBuddyApiKey", false],
    [
      "CodeBuddy rejected your API Key (401/403): under Personal settings -> CodeBuddy API Key, verify the network matches where the key was created and that it is a CodeBuddy key rather than a third-party key like DeepSeek or OpenAI",
      "codeBuddyApiKey",
      false,
    ],
    [
      "The current owner has not configured a CodeBuddy API Key: configure it in Personal settings first",
      "codeBuddyApiKey",
      true,
    ],
    [
      "The current assignee has not configured a Codex API Key: configure it in Personal settings first, or switch the runner auth back to local login",
      "codexApiKey",
      true,
    ],
    [
      "The requirement assignee has not configured a Claude Code API Key; configure it in Personal settings",
      "claudeCodeApiKey",
      true,
    ],
    [
      "git clone https://github.com/a/b.git: exit status 128 (fatal: could not read Username for 'https://github.com': terminal prompts disabled)",
      "gitToken",
      false,
    ],
    [
      "The project owner has not configured a Gongfeng Git Token (uses project owner when unassigned); ask that account to fill it in under Personal settings -> Personal credentials",
      "gitToken",
      true,
    ],
    [
      "git clone https://git.example.com/a/b.git: exit status 128 (fatal: could not read Username for 'https://git.example.com': terminal prompts disabled)",
      "gitToken",
      false,
    ],
    [
      "git clone: exit status 128: remote: HTTP Basic: Access denied\nfatal: Authentication failed for 'https://git.example.com/a/b.git/'",
      "gitToken",
      false,
    ],
    [
      "Configured with a Gongfeng personal Git access token, which only works for APIs and cannot clone or push repositories",
      "gitToken",
      false,
    ],
  ];
  for (const [message, field, owner] of cases) {
    const hint = credentialHint(message);
    assert.equal(hint?.field, field, message);
    assert.equal(hint.owner, owner, message);
  }
});

test("unknown credential errors do not point at a hidden credential", () => {
  assert.equal(credentialHint("The current owner has not configured a personal token: configure it in Personal credentials first"), null);
});

test("MCP calls missing a GitHub token point at the Git token", () => {
  assert.equal(credentialHint("MCP GitHub requires a GitHub Git Token: configure it in Personal credentials first")?.field, "gitToken");
});

test("the Git token guide opens the GitHub connection settings", () => {
  const hint = credentialHint("git clone: exit status 128: Authentication failed");
  assert.equal(hint.label, "GitHub Git Token");
  assert.equal(CREDENTIAL_GUIDES.gitToken.url, "/#/settings");
});

test("unrelated errors do not suggest personal credentials", () => {
  for (const message of [
    "",
    null,
    "The connection dropped. Reconnecting…",
    "Group collaboration is temporarily unavailable: AGENTFLOW_PLATFORM_MCP_URL is not configured on the server",
    "Cloud execution pool is not configured; cannot assign a runner for this run",
    "git clone: fatal: unable to access 'https://git.example.com/': Could not resolve host",
    "TAPD sync is not configured",
    "executor reported an error: 401 Unauthorized",
  ])
    assert.equal(credentialHint(message), null, String(message));
});


test("each agent CLI rejection links to its own credential and retry guide", () => {
  for (const [id, label] of Object.entries({cursor: "Cursor CLI", opencode: "OpenCode", agy: "Antigravity", kimi: "Kimi Code", pi: "Pi", dsh: "DeepSeek Harness", zcode: "ZCode"})) {
    const hint = credentialHint(`${label} API Key was rejected (401/403)`);
    assert.equal(hint?.field, `agentCli.${id}`);
    assert.ok(credentialGuide(hint.field).steps[0].includes(label));
    assert.ok(credentialFieldConfigured({agentCliCredentials: {[id]: {apiKeyConfigured: true}}}, hint.field));
  }
  assert.equal(credentialHint("API Key was rejected"), null);
});
