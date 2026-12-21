<p align="center">
  <img src="apps/web/src/assets/codefly-logo.png" alt="CodeFly logo" width="520" />
</p>

<p align="center">
  English | <a href="README.zh-CN.md">简体中文</a>
</p>

CodeFly is a local-first, single-user AI workspace: a local Node service powers models and tools while the browser provides one interface for chat, coding, paper reading, and schedule planning. Sessions and configuration are stored locally under `data/` by default.

## Features

- **Four modes** with independent sessions and history:
  - **Chat**: talk to the model without binding a workspace.
  - **Code**: bind a local workspace and run a tool-calling loop with command execution, file read/write/edit, web search/fetch, image reading, background jobs, todos, and interactive questions.
  - **Paper**: multi-source academic search across arXiv, Semantic Scholar, OpenAlex and Crossref (conferences and journals included), web search for the latest research news via the configured Search API, download and parse open-access PDFs, read by outline/page/section, manage a global paper library, and export BibTeX/Markdown; includes a Chinese-English translation panel with Picture-in-Picture support.
  - **Schedule**: keep scheduling preferences, fixed events, and tasks; generate a rolling 7-day plan, reschedule unfinished work, export agenda PNGs, or email them to the configured address via SMTP.
- **Models**: works with OpenAI-compatible `/chat/completions` services, streaming responses, multi-turn context, reasoning modes and effort levels, Markdown/GFM/KaTeX rendering, a built-in DeepSeek preset, and custom providers.
- **Sandbox & permissions**: commands run under `bwrap` or Landlock when available, with writes restricted to the workspace and `/tmp`; supports read-only, workspace-write, and full-access modes with one-shot escalation approvals.
- **Run control**: queue or steer messages while a run is active, stop immediately, and inspect token usage, cost, audit logs, and away notifications.
- **Local-first**: binds to `127.0.0.1` by default; API keys and history stay on your machine.

## Installation

Requirements:

- Node.js >= 20.19
- pnpm 11
- Linux (Landlock) or `bwrap` installed

```bash
git clone <repo-url>
cd CodeFly
pnpm install
pnpm dev
```

Open the URL printed in the terminal (default `http://127.0.0.1:5173`). `pnpm dev` starts both the server and the Vite frontend.

Production:

```bash
pnpm build
pnpm start
```

Open `http://127.0.0.1:8787`. To enable token authentication:

```bash
CODEFLY_TOKEN=your-token pnpm dev
# or: node apps/server/dist/index.js --token
```

Then open the URL with `?token=...` printed in the startup log.

## Configuration

1. Open **Settings → Models** in the bottom-left corner.
2. Use the built-in DeepSeek provider, or add a custom OpenAI-compatible provider with its Base URL, API key, and model names.
3. For web search, configure a separate search API under **Settings → Web Search** (compatible with DeepSeek Search `/v1/tools/search`). Both Code `web_search` and the Paper assistant use this endpoint.
4. Switch the active model and reasoning effort from the model menu next to the composer.

Model and search settings are stored locally in `data/llm.json` and `data/search.json`; API keys are never returned to the frontend.

## Usage

1. Pick **Chat**, **Code**, **Paper**, or **Schedule** at the top of the sidebar and create a new session.
2. Code sessions require an existing absolute workspace path; switch the session permission from the composer.
3. In Paper mode, ask for papers by topic, conference/journal (e.g. NeurIPS, ACL, Nature), or latest news; the assistant combines `scholar_search` with `web_search` when configured. Searching or reading a paper keeps it temporary in the session; papers are only saved to the global library when you explicitly ask. You can also add papers by arXiv ID, DOI or paper URL, upload PDFs, and open the global paper library from the top bar; use the **Translate** panel on the right edge for bidirectional translation.
4. In Schedule mode, tell the assistant your working hours, fixed events, and tasks, then review the generated 7-day agenda.
5. The top bar exposes the audit log; the strip below the composer shows context size, tokens, cache hit rate, speed, and cost.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `CODEFLY_HOST` | `127.0.0.1` | Bind address; avoid exposing publicly |
| `CODEFLY_PORT` | `8787` | Listen port |
| `CODEFLY_TOKEN` | none | Enables Bearer token authentication |
| `CODEFLY_DATA_DIR` | `<repo>/data` | Sessions, settings, paper library, and schedule data |
| `CODEFLY_ALLOW_GPU` | `1` | Set to `0` to deny GPU devices, `/dev/shm`, and `/proc` in the sandbox |
| `CODEFLY_SEMANTIC_SCHOLAR_API_KEY` | none | Optional API key for Semantic Scholar (recommended for stable rate limits) |
| `CODEFLY_OPENALEX_API_KEY` | none | Optional API key for OpenAlex |
| `CODEFLY_SCHOLAR_CONTACT` | none | Contact email for OpenAlex/Crossref polite pools (defaults to `CODEFLY_ARXIV_CONTACT`) |

See `apps/server/src/config.ts` for the full list.

## Security Notes

- The server binds to loopback only and disables auth by default; do not expose it to the public internet.
- Landlock / bwrap only restricts **file writes**; reads, networking, and process visibility are not isolated. Do not run untrusted commands.
- **Full access** removes the sandbox and approvals; use it only when you understand the risk.
- Cloud model, search, and web-fetch providers receive the relevant context; local notes and API keys stay under `data/`.

## Development

```bash
pnpm test       # server tests
pnpm typecheck  # type checks
pnpm build      # build protocol, server, and web
```

```text
packages/protocol/  # shared types and zod schemas
apps/server/        # Fastify server: sandbox / tools / llm / paper / schedule
apps/web/           # React + Vite + Tailwind frontend
```

## License

[MIT](LICENSE)
