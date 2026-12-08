# Unified GitHub Sign-In and Repository Authorization Proposal

Status: Design proposal; sign-in and account creation logic have not been modified yet.

## User Flow

The sign-in page offers "Continue with GitHub" as the recommended entry point while keeping username/password as an alternative sign-in method. On first GitHub sign-in, if the deployment allows registration, a platform account is created automatically; users with an existing binding enter the workbench directly without separately filling in a username, password, and password confirmation.

After signing in, users can immediately try features that do not require a code repository. When adding a repository, the user connects GitHub repositories on demand and selects a repo. Users should not be forced to grant read/write access to private repositories just to enter the platform.

Users who already have a password account sign in with their existing method first, then explicitly choose "Link GitHub sign-in". After linking, they retain all existing projects, historical runs, permissions, and credentials.

## Boundary Between Sign-In and Code Access

| Purpose | Outcome | Credential Handling |
| --- | --- | --- |
| Sign in to platform | Resolves GitHub user identity, creates or looks up platform account, and issues the platform's own session cookie | Does not write sign-in-only tokens into GitToken; does not overwrite existing repository credentials |
| Link sign-in method | Establishes an association between the currently signed-in, re-verified user and a GitHub identity | Must be explicitly confirmed; must not auto-merge by matching username or email |
| Connect repository | Obtains code access after explicit consent from the current user and lists accessible repositories | Repository token stays in the user credentials domain; capabilities are determined by the actual returned scopes |

Both purposes can use the same GitHub OAuth App and share the OAuth client, device code, and error handling infrastructure; account linking, platform sessions, authorization purpose, and token storage must be handled separately. "Revoking repository authorization" must not be interpreted as deleting the platform account, and unlinking platform sign-in must not implicitly delete repository credentials.

## Choosing Between Web OAuth Redirect and PIN

- Platforms on a fixed domain should prefer web OAuth: click the button, authorize on GitHub, and return to the platform. Registration requires no extra form. The server configures Client ID, Client Secret, and a trusted callback URL, and validates state, PKCE, browser-initiated state, and authorization purpose.
- Self-hosted instances can offer PIN sign-in: no need to configure web callbacks for arbitrary user domains or distribute a Client Secret; reuses existing device code authorization.
- PIN requires displaying, copying, and entering a device code, so it is not a code-free one-click web sign-in. UI copy should clearly say "Sign in with device code" so expectations match the actual flow.
- A single fixed web callback cannot cover all self-hosted domains directly. If a unified sign-in relay service is offered in the future, instance registration, trusted redirects, and session delivery must be designed separately rather than implicitly introduced into the current local authorization flow.
- Current repository connection embeds a public Client ID for a LoopForge app registered by the maintainers so users do not have to create their own app; this does not mean the GitHub sign-up and sign-in proposed here are already implemented. Do not borrow another tool's Client ID or ask users to enter a PAT as a prerequisite for sign-in.

## Areas Requiring Changes in Current Code

1. `internal/httpapi/github_auth.go` currently requires an active login and saves the authorization result directly into the user's GitToken. That flow is for repository connection and cannot be used directly as a sign-up entry point.
2. Existing pending authorization records are keyed by platform user ID. Anonymous sign-in must bind to an independent, short-lived, unpredictable browser-initiated state; anonymous users must not share user ID 0, nor should a platform session be established solely from a browser-submitted GitHub username or flow ID.
3. `internal/httpapi/auth_tokens.go` must explicitly allow GitHub sign-in capability discovery, sign-in start, and callback/polling endpoints; these endpoints validate origin, session state, and authorization purpose themselves. Repository connection still requires login, and auth-related APIs must not be opened wholesale.
4. Add persistent external identity mapping to `UsersRepo`, keyed by provider and the numeric user ID returned by GitHub with a unique constraint. GitHub login, display name, and email must not be used to automatically link existing accounts. Renaming a GitHub account must not create a duplicate platform account.
5. `authSetup` and `authRegister` currently check only `LocalAccountCount()`. Adding GitHub registration directly would cause instances with existing GitHub accounts to still be treated as initial setup, potentially allowing a subsequent password registration to erroneously obtain admin privileges. Unify initialization state and first-admin determination, ensuring only one initial admin is created even under concurrency across sign-in methods and API instances.
6. Automatic GitHub account creation must obey the existing registration toggle. When registration is disabled, already-linked accounts can still sign in, while unknown identities cannot join automatically. Successful GitHub authentication does not equal permission to access that deployment.
7. Reuse existing platform user IDs, project memberships, permissions, and signed cookies. Subsequent GitHub sign-ins must not recreate accounts, reset roles, or overwrite other executor credentials. Username conflicts must be handled explicitly rather than silently taking over a local account with the same name.
8. Handle sign-in authorization and repository token refresh separately. When a repository token is revoked or expired, display "Reconnect repository" rather than invalidating the platform account and local password together. Require setting an alternative sign-in method before unlinking the last available sign-in method.

New models follow `UsersRepo` domain ownership; use only existing incremental DDL mechanisms or explicit SQL, without adding startup data migrations or seeding.

## UI Layout

- Sign-in page: show the recommended button when GitHub config is available; when unconfigured, keep the password entry and clearly note that the administrator has not enabled GitHub sign-in. Never render a primary button that fails with 503 only after clicking.
- Use web OAuth when web callback is configured; show the device code flow with clear instructions when only device code is configured.
- First sign-in: do not force configuring a model Key or repository; provide keyless examples and optional next steps first.
- Personal settings: show "GitHub sign-in linked" and "GitHub repository connected" separately, explaining the impact of switching or unlinking.
- Repository selector: show an authorization prompt when disconnected; allow selecting repositories directly when the required repository permissions are already held to avoid redundant re-authorization. Selecting a GitHub repository only binds the project and does not narrow the OAuth repo scope.

## Acceptance Focus

- A brand-new GitHub identity completes sign-up and sign-in; signing in again with the same identity resolves to the same user; renaming on GitHub does not change the platform user ID.
- A local account with the same username is never merged or taken over; attempting to link a GitHub identity already owned by another user from a local account is explicitly rejected.
- Sign-in authorization does not write low-privilege tokens into GitToken or overwrite existing repository authorization.
- Multiple anonymous browsers, multiple tabs, callback replays, user denials, timeouts, and service restarts all yield deterministic outcomes.
- When registration is disabled, unknown GitHub identities cannot auto-register; already-linked users sign in normally.
- When password sign-up and GitHub sign-up occur concurrently, first-admin determination is correct; GitHub-only deployments no longer show initial password setup.
- Web OAuth and device code share the same identity mapping; repository authorization uses a clearly distinct authorization purpose.
- Once a real Client ID is configured, verify real web sign-in, real PIN sign-in, and real repository selection separately; do not claim live acceptance is complete when unconfigured.

## Official References

- [GitHub OAuth web and device code authorization](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)
- [Creating multiple tokens with different scopes for the same OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#creating-multiple-tokens-for-oauth-apps)
- [OAuth scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)
