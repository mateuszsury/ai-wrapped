# AI Wrapped: Claude + ChatGPT/Codex

Your year with Claude and ChatGPT / Codex in one Spotify Wrapped style story. One command, one HTML page: the story covers both, and the lineup, token and bill slides break it down per AI, with hours, prompts, tokens and the estimated API-price cost of each.

Built on [AI Wrapped](https://github.com/M1w234/ai-wrapped) by M1w234 and [Claude Wrapped](https://github.com/nateherkai/claude-wrapped) by Nate Herk (both MIT). An unofficial fan project, not affiliated with Anthropic, OpenAI or Spotify.

## What it reads

| AI | Source | Where |
|---|---|---|
| Claude | Claude Code (CLI, desktop app, IDE) | `~/.claude/projects`, `~/.claude/history.jsonl` |
| Claude | claude.ai chats (optional) | export zip passed with `--chat` |
| OpenAI | Codex (CLI and app) | `~/.codex/state_5.sqlite`, `~/.codex/thread_history_1.sqlite`, `~/.codex/history.jsonl` |
| OpenAI | ChatGPT chats (optional) | export zip passed with `--chatgpt` |

Everything runs locally. Nothing is uploaded.

## Install

Needs Node 22.5 or newer (`node --version`).

Claude Code:

```powershell
git clone https://github.com/mateuszsury/ai-wrapped "$env:USERPROFILE\.claude\skills\ai-wrapped"
```

Codex:

```powershell
git clone https://github.com/mateuszsury/ai-wrapped "$env:USERPROFILE\.codex\skills\ai-wrapped"
```

## Run

In Claude Code type `/ai-wrapped`, in Codex type `$ai-wrapped`, or run it yourself:

```powershell
node scripts/wrapped.mjs
```

Options: `--year 2025`, `--name Alex`, `--chat <claude.ai export>`, `--chatgpt <ChatGPT export>`, `--out <folder>`, `--no-open`.

The page is written to `~/ai-wrapped-output/ai-wrapped-<year>.html` with the data in `ai-wrapped-<year>.json`.

## How the numbers work

- **Hours**: wall-clock minutes with your own sessions active, gaps over 10 minutes cut, parallel sessions counted once.
- **Tokens and cost per AI**: shown on the lineup cards and on the token slide; the bill slide splits the total into Claude and Codex.
- **Claude tokens and value**: exact token counts from Claude Code logs at Anthropic list prices.
- **Codex tokens and value**: each thread's token total from Codex's database, priced at OpenAI list prices with the input/cached/output split measured from Codex's detailed logs.
- **Codex token ceiling**: a Codex thread calls the model one request at a time, so no thread is counted above 50,000 tokens per second it was alive (the fastest thread over 10 minutes long in real rollout logs ran at about 19,000). Some subagent rows in Codex's database report counts no thread could reach (for example 12.8B tokens in a thread that lived 190 seconds). Where the detailed rollout logs still exist, the database totals match them exactly (the same per-request deltas [ccusage](https://github.com/ryoppippi/ccusage) uses, about 18k tokens per second in practice), so the ceiling only cuts the impossible rows. The run log says how many threads and tokens were cut.
- **Deleted Codex chats**: Codex removes old threads from its database, but `~/.codex/history.jsonl` keeps every prompt. Sessions found only there count their prompts, days and hours (from prompt times), and their tokens are estimated as prompts times the prompt-weighted median tokens per prompt of the chats that survive. The token slide shows how much of the Codex total is this estimate.

## License

MIT. See [LICENSE](LICENSE). AI logos come from [LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT) and belong to their companies; see [assets/logos/NOTICE.md](assets/logos/NOTICE.md).
