# Universal Agent Client

**English | [Русский](README.ru.md)**

A desktop client for CLI AI agents (**Kimi Code** and **OpenCode**) with automatic English translation, MCP servers, voice input and permission control — all in one clean dark window.

## Why

Models respond better and cheaper in English. The app translates your prompt into English, sends it to the agent, and translates the answer back — with visible token savings and a full history of both language versions.

## Features

- 🌐 **Two-way translation** — prompt → English, response → Russian. Code, commands, paths and diffs are never translated. The English version is always one click away (EN ↗ / EN ↙) and can be edited before sending.
- 💰 **Token savings** — under every prompt you see tokens spent vs. what would have been spent without translation.
- 🤖 **Kimi Code & OpenCode** — switch agent and model on the fly; conversation context is preserved.
- 🔌 **MCP servers** — add, verify connections (real handshake + tool list), enable globally or per conversation. Env secrets are encrypted with the OS keychain (DPAPI).
- 🛡 **Permissions** — file read/write, command execution, network, MCP tools: allow/deny globally, per project or per conversation. Minimal permissions by default.
- 🎤 **Voice input** — offline Vosk recognition (no cloud), Ctrl+M, insertion at cursor, silence auto-stop.
- ⚡ **Slash commands** — `/project`, `/init`, `/agent`, `/clear`, `/export`, `/translate`, `/permissions`, `/stop`, `/help`.
- 💬 **Conversations** — search, pin, rename, date grouping, drafts, Markdown export, message rail.
- 📊 **Limits & usage** — status bar with conversation usage and honest data types (provider / estimate / unavailable).
- ⚙️ **Settings center** — themes (dark/light/system), font size, compact mode, translation, voice, privacy.

## Installation

1. Download from [Releases](https://github.com/veresoki22-debug/token-save/releases):
   - `Universal-Agent-Client-Setup.exe` — installer (recommended),
   - or the `.zip` archive — portable version, just unpack and run.
2. On first launch, complete the short setup wizard: agent, model, working directory.

**Requirements:** Windows 10/11 (x64) and an installed agent CLI — [Kimi Code](https://github.com/MoonshotAI/kimi-cli) and/or [OpenCode](https://opencode.ai).

## Privacy

- All conversations are stored locally (SQLite).
- Audio is never saved or sent anywhere (recognition is local Vosk).
- MCP secrets and API keys are encrypted with the OS keychain and never appear in history, logs or exports.
- Text translation uses cloud services (Google / MyMemory / Lingva / DeepL) — clearly marked in settings; translation can be turned off.

## Development

```bash
npm install
npm run dev        # development mode
npm run check      # prettier + eslint + tsc
npm run build      # production build
npm run dist       # NSIS installer + portable zip in release/
```

Stack: Electron 35 · React 19 · TypeScript · better-sqlite3 · vosk-browser.

## Project layout

```
src/main       — Electron main process (request manager, IPC)
src/main/modules/agents       — Kimi / OpenCode adapters
src/main/modules/translation  — translation, segmenter, streaming, cache
src/main/modules/mcp          — MCP servers, secrets, CLI configs
src/main/modules/storage      — SQLite, migrations, repositories
src/renderer   — React UI
```

## License

MIT
