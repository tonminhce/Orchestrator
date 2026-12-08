# Third-Party Notices

## Platform editor distributions

- `web/monaco/`: Monaco Editor, MIT, Microsoft. The original `LICENSE` and `ThirdPartyNotices.txt` are included.
- `web/vscode-web/`: Code-OSS web distribution from `vscode-web@1.91.1`, based on Microsoft Visual Studio Code. The Code-OSS MIT license and upstream third-party notices are included in that directory. This is not the proprietary Microsoft-branded Visual Studio Code distribution.
- `web/fonts/`: Bundled web typography — **Instrument Serif** (Rodrigo Fuenzalida), **Inter Tight** (Rasmus Andersson), and **Geist Mono** (Vercel) — distributed under the SIL Open Font License 1.1 (`OFL-1.1`).
- `go.mod` / `go.sum`: Go dependencies; complete original module licenses and notices are bundled in `third_party/go/THIRD_PARTY_NOTICES.txt`. Refresh with `python3 scripts/collect-go-notices.py --write` after reviewing dependency changes. Binary distributions must retain this bundle.

## Executor CLI packages

The Docker build installs Codex (`@openai/codex`), Claude Code (`@anthropic-ai/claude-code`), and Pi (`@earendil-works/pi-coding-agent`) packages from npm (`https://registry.npmjs.org`). When a conversation or workflow requests another optional CLI (such as OpenCode), the platform downloads its package into the installation's data directory. Cursor CLI and Antigravity are installed with their providers' installers. A LOOP sandbox installs the requested CLI package on first use. These packages and their bundled dependencies retain the licenses/notices shipped by their providers and are subject to those providers' terms; they are not relicensed under Orqestra's MIT license. Provider accounts, credentials and service terms apply separately. The installed packages retain their original license/readme files.

### Bundled Pi Provider Extension

- `internal/runtime/pi_provider_qoder/`: Vendored distribution bundle (`package.json`, `dist/index.js`) of `pi-provider-qoder@0.6.16` (<https://github.com/simonsmh/pi-provider-qoder>), distributed under the MIT License (`internal/runtime/pi_provider_qoder/LICENSE`).

The platform source was contributed by the repository owner and is distributed under the root MIT license.
