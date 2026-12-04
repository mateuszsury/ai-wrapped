---
name: ai-wrapped
description: Use when someone says "claude wrapped", "codex wrapped", "chatgpt wrapped", "ai wrapped", "/ai-wrapped", "$ai-wrapped", "my year with Claude" or "my year with Codex", or asks for a Spotify Wrapped style recap of how they used Claude Code or Codex. Reads the local Claude Code and Codex history on this computer (plus a claude.ai or ChatGPT export if they give one) and builds one story page with two separate tabs, Claude and ChatGPT / Codex, each with its own slides, music, quiz, personality and 1080x1920 share card. Nothing is uploaded.
argument-hint: [--year 2026] [--name Alex] [--only claude|openai] [--chat <claude.ai export>] [--chatgpt <ChatGPT export>]
---

# Claude & Codex Wrapped

One command turns the person's Claude and Codex history into two Spotify Wrapped style stories in one HTML page. The two never mix: the **Claude** tab counts only Claude Code (and a claude.ai export), the **ChatGPT / Codex** tab counts only Codex (and a ChatGPT export). A tab bar at the top switches between them. Works the same from Claude Code (`/ai-wrapped`) and from Codex (`$ai-wrapped`).

## What it reads

| Tab | Where | What it gets |
|---|---|---|
| Claude | `~/.claude/projects/**.jsonl`, `~/.claude/history.jsonl` (or `CLAUDE_CONFIG_DIR`) | prompts, hours, models, tokens, tools, skills, projects |
| Claude | `--chat <claude.ai export zip>` | Claude app chats, artifacts |
| ChatGPT / Codex | `~/.codex/state_5.sqlite`, `~/.codex/thread_history_1.sqlite` (or `CODEX_HOME`) | prompts, hours, models, tokens, tools, projects |
| ChatGPT / Codex | `--chatgpt <ChatGPT export zip>` | ChatGPT chats, models |

Jobs that scripts or another AI started (`claude -p`, `codex exec`, MCP threads) add to tokens and tools, never to the person's prompts, hours or receipts.

## Run it

1. Check Node 22.5 or newer: `node --version` (it reads Codex's SQLite with Node's built-in driver). If it's missing or older, tell them to install Node LTS from nodejs.org and stop.
2. Build it. Big histories take a minute or two, so run it in the background if the harness allows and say it's scanning.

   ```bash
   node "<this skill folder>/scripts/wrapped.mjs"
   ```

   - Exports: pass `--chat <claude.ai zip>` or `--chatgpt <ChatGPT zip>` only when the person gives a path. If they say they downloaded one, find the newest matching zip in Downloads, name it, and confirm before using it: it holds their private chats.
   - `--only claude` or `--only openai` builds just one tab. `--year 2025`, `--name Alex`, `--out <dir>` (default `~/ai-wrapped-output`), `--no-open`.
   - A tab with no history that year is left out; if both are empty the script exits 2 with a message.
3. Read `ai-wrapped-<year>.json` next to the page (`tabs[].data`) and give a short teaser per tab without spoiling the reveals: hours and that a personality waits at the end. Give the page path and tell them to turn the sound on and use the tabs at the top.
4. If a tab's `coverage.partial` is true, say in one line why. Claude: Claude Code deletes sessions after 30 days by default and `"cleanupPeriodDays": 400` in `~/.claude/settings.json` keeps a full year. Codex: history before the first Codex session on this computer isn't there. Don't change settings for them.

## Page controls

Tap right to go forward, left to go back, hold to pause. Arrow keys, space, `p`, `m`. `?tab=claude` or `?tab=openai` opens a tab directly, `?mute=1` starts muted, `?demo=1` shows sample data.

## Privacy

Everything runs on this computer. The page shows the first prompt of the year, project folder names and app names. The share cards leave out prompts, projects and chat titles, so they're safe to post.

## Estimates

- Hours are wall-clock minutes with the person's own sessions active, gaps over 10 minutes cut, parallel sessions counted once (per tab).
- Value: Claude at Anthropic list prices on exact token counts; Codex at OpenAI list prices (in `scripts/sources/codex.mjs`). "Top %" is Claude only.

## Files

- `scripts/wrapped.mjs`: reads both histories, builds one story per tab (`buildStory`), writes the JSON and the page.
- `scripts/sources/claude-code.mjs`, `claude-worker.mjs`: Claude Code reader (worker threads).
- `scripts/sources/codex.mjs`, `sqlite.mjs`: Codex reader (read-only SQLite).
- `scripts/sources/claude-export.mjs`, `chatgpt-export.mjs`: export readers.
- `scripts/common.mjs`: AI colors, genres, receipts, minute maps.
- `assets/template.html`: story player, tab bar, music engine and share card; the data is inlined so the page is one file.
