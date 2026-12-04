---
name: ai-wrapped
description: Use when someone says "ai wrapped", "/ai-wrapped", "$ai-wrapped", "claude wrapped", "codex wrapped", "chatgpt wrapped", "my year with AI", "my year with Claude" or "my year with Codex", or asks for a Spotify Wrapped style recap of how they used Claude Code and Codex. Reads the local Claude Code and Codex history on this computer (plus a claude.ai or ChatGPT export if they give one) and builds one AI Wrapped story page with music, a quiz, a lineup, a per-AI breakdown of hours, tokens and API-price cost, a personality and a 1080x1920 share card. Nothing is uploaded.
argument-hint: [--year 2026] [--name Alex] [--chat <claude.ai export>] [--chatgpt <ChatGPT export>]
---

# AI Wrapped (Claude + ChatGPT/Codex)

One command turns the person's Claude and Codex history into one Spotify Wrapped style story. The story is shared, and the lineup, token and bill slides break it down per AI: hours, prompts, tokens and the estimated API-price cost of each. Works the same from Claude Code (`/ai-wrapped`) and from Codex (`$ai-wrapped`).

## What it reads

| AI | Where | What it gets |
|---|---|---|
| Claude Code | `~/.claude/projects/**.jsonl`, `~/.claude/history.jsonl` (or `CLAUDE_CONFIG_DIR`) | prompts, hours, models, tokens, tools, skills, projects |
| Claude app | `--chat <claude.ai export zip>` | chats, artifacts |
| Codex | `~/.codex/state_5.sqlite`, `~/.codex/thread_history_1.sqlite`, `~/.codex/history.jsonl` (or `CODEX_HOME`) | prompts, hours, models, tokens, tools, projects |
| ChatGPT | `--chatgpt <ChatGPT export zip>` | chats, models |

Jobs that scripts or another AI started (`claude -p`, `codex exec`, MCP threads) add to tokens and tools, never to the person's prompts, hours or receipts.

## Run it

1. Check Node 22.5 or newer: `node --version` (Codex's SQLite is read with Node's built-in driver). If it's missing or older, tell them to install Node LTS from nodejs.org and stop.
2. Build it. Big histories take a minute or two, so run it in the background if the harness allows and say it's scanning.

   ```bash
   node "<this skill folder>/scripts/wrapped.mjs"
   ```

   - Exports: pass `--chat <claude.ai zip>` or `--chatgpt <ChatGPT zip>` only when the person gives a path. If they say they downloaded one, find the newest matching zip in Downloads, name it, and confirm before using it: it holds their private chats.
   - `--year 2025`, `--name Alex`, `--out <dir>` (default `~/ai-wrapped-output`), `--no-open`.
   - Exits 2 with a message when there's no history for that year.
3. The run log ends with one line per AI (hours, tokens, estimated cost). Read `ai-wrapped-<year>.json` for more and give a short teaser without spoiling the reveals: total hours, how many AIs, and that a top AI and a personality wait inside. Give the page path and tell them to turn the sound on.
4. If `coverage.partial` is true, say in one line that Claude Code deletes sessions after 30 days by default and `"cleanupPeriodDays": 400` in `~/.claude/settings.json` keeps a full year. Don't change settings for them.
5. If the log says Codex threads were capped, explain it in one line when they ask about tokens (see Estimates).

## The story

Cover, intro, lineup (each AI with hours, prompts, tokens and cost), first prompt, days active, hours quiz, hours, prompts and words, top AI, month by month, crossovers, top model, projects, apps, AIs hiring AIs, skills, toolbox, genres, languages, AI clock, biggest day, receipts, **the token count** (total tokens, per-AI bars, per-AI cost), the bill (API-price value, split Claude/Codex), top percent (Claude only), personality, share card.

Controls: tap right to go forward, left to go back, hold to pause. Arrow keys, space, `p`, `m`. `?mute=1` starts muted, `?demo=1` shows sample data.

## Privacy

Everything runs on this computer. The page shows the first prompt of the year, project folder names and app names. The share card leaves out prompts, projects and chat titles, so it's safe to post.

## Estimates

- Hours are wall-clock minutes with any of the person's own sessions active, gaps over 10 minutes cut, parallel sessions counted once.
- Claude cost: Anthropic list prices on exact token counts. Codex cost: OpenAI list prices (in `scripts/sources/codex.mjs`) on each thread's token total, split into fresh, cached and output tokens as measured in Codex's detailed logs.
- Codex token ceiling: one Codex thread calls the model one request at a time, so no thread counts above 50,000 tokens per second it was alive (`MAX_TOK_PER_S`; the fastest real thread over 10 minutes ran at about 19,000). Some subagent rows in Codex's database report impossible totals (12.8B tokens in a thread alive 190 s); where rollout logs survive, database totals match the per-request deltas ccusage uses (about 18k tokens/s), so the ceiling only cuts impossible rows.
- Deleted Codex chats: sessions that survive only in `~/.codex/history.jsonl` add prompts, days and hours, plus an estimate of tokens (prompts times the prompt-weighted median tokens per prompt of surviving chats). The run log and the token slide say how much is estimated.
- Tokens include cached context re-read on every request; costs are API-price estimates, not what a subscription cost.

## Files

- `scripts/wrapped.mjs`: reads both histories, builds the story (`buildStory`), writes the JSON and the page.
- `scripts/sources/claude-code.mjs`, `claude-worker.mjs`: Claude Code reader (worker threads).
- `scripts/sources/codex.mjs`, `sqlite.mjs`: Codex reader (read-only SQLite) and Codex prices.
- `scripts/sources/claude-export.mjs`, `chatgpt-export.mjs`: export readers.
- `scripts/common.mjs`: AI colors, genres, receipts, minute maps.
- `assets/template.html`: story player, music engine and share card; the data is inlined so the page is one file.
