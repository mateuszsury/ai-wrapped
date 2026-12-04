# Claude & Codex Wrapped

Your year with Claude and your year with ChatGPT / Codex, told like Spotify Wrapped. One command, one HTML page, two separate stories: a **Claude** tab and a **ChatGPT / Codex** tab. Each has its own slides, music, quiz, personality and 1080x1920 share card, and neither tab mixes in the other's numbers.

Built on [AI Wrapped](https://github.com/M1w234/ai-wrapped) by M1w234 and [Claude Wrapped](https://github.com/nateherkai/claude-wrapped) by Nate Herk (both MIT). An unofficial fan project, not affiliated with Anthropic, OpenAI or Spotify.

## What it reads

| Tab | Source | Where |
|---|---|---|
| Claude | Claude Code (CLI, desktop app, IDE) | `~/.claude/projects`, `~/.claude/history.jsonl` |
| Claude | claude.ai chats (optional) | export zip passed with `--chat` |
| ChatGPT / Codex | Codex (CLI and app) | `~/.codex/state_5.sqlite`, `~/.codex/thread_history_1.sqlite` |
| ChatGPT / Codex | ChatGPT chats (optional) | export zip passed with `--chatgpt` |

Everything runs locally. Nothing is uploaded.

## Install

Needs Node 22.5 or newer (`node --version`).

Claude Code:

```powershell
git clone <this repo> "$env:USERPROFILE\.claude\skills\ai-wrapped"
```

Codex:

```powershell
git clone <this repo> "$env:USERPROFILE\.codex\skills\ai-wrapped"
```

## Run

In Claude Code type `/ai-wrapped`, in Codex type `$ai-wrapped`, or run it yourself:

```powershell
node scripts/wrapped.mjs
```

Options: `--year 2025`, `--name Alex`, `--only claude|openai`, `--chat <claude.ai export>`, `--chatgpt <ChatGPT export>`, `--out <folder>`, `--no-open`.

The page is written to `~/ai-wrapped-output/ai-wrapped-<year>.html` with the data in `ai-wrapped-<year>.json`. Switch stories with the tabs at the top, or open one directly with `?tab=claude` or `?tab=openai`.

## How the numbers work

- **Hours**: wall-clock minutes with your own sessions active, gaps over 10 minutes cut, parallel sessions counted once, per tab.
- **Claude tokens and value**: exact token counts from Claude Code logs at Anthropic list prices.
- **Codex tokens and value**: each thread's token total from Codex's database, priced at OpenAI list prices with the input/cached/output split measured from Codex's detailed logs.
- **Codex token ceiling**: a Codex thread calls the model one request at a time, so no thread is counted above 250,000 tokens per second it was alive. Some subagent rows in Codex's database report counts no thread could reach (for example 12.8B tokens in a thread that lived 190 seconds). Where the detailed rollout logs still exist, the database totals match them exactly (the same per-request deltas [ccusage](https://github.com/ryoppippi/ccusage) uses, about 18k tokens per second in practice), so the ceiling only cuts the impossible rows. The run log says how many threads and tokens were cut.

## License

MIT. See [LICENSE](LICENSE). AI logos come from [LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT) and belong to their companies; see [assets/logos/NOTICE.md](assets/logos/NOTICE.md).
