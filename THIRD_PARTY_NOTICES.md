# Third-Party Notices

## Superpowers

Portions of the following paths are derived from the Superpowers project:

- `local/.codebuddy/skills/brainstorming/`
- `local/.codebuddy/skills/writing-plans/`
- `local/.codex/skills/superpowers/brainstorming/`
- `local/.cursor/skills/brainstorming/`
- `local/.cursor/skills/writing-plans/`
- `local/.claude/skills/brainstorming/`
- `local/.claude/skills/writing-plans/`

Reviewed upstream version: `v5.1.0`

Upstream project: <https://github.com/obra/superpowers>

The local copies are vendored and may contain compatibility adaptations for this workflow.

MIT License

Copyright (c) 2025 Jesse Vincent

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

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
