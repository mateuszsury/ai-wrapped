// AI Wrapped: helpers every reader shares (genres, receipts, word counts, the AI lineup, minute maps).
// Based on Claude Wrapped by Nate Herk (MIT), extended to cover more than one AI.

export const GAP_CAP_MS = 10 * 60 * 1000; // idle gaps longer than this do not count as active time
export const MINUTES = 367 * 1440;        // one slot per minute of the year

// The AIs this can read, and how each one looks on the page. Colors only, never logos.
export const AIS = {
  claude:      { name: 'Claude Code', maker: 'Anthropic',   color: '#E2653A', fg: '#161412' },
  codex:       { name: 'Codex',       maker: 'OpenAI',      color: '#C8F43A', fg: '#161412' },
  antigravity: { name: 'Antigravity', maker: 'Google',      color: '#55C6F5', fg: '#161412' },
  kimi:        { name: 'Kimi',        maker: 'Moonshot AI', color: '#6C4BFF', fg: '#FFF8EE' },
  muse:        { name: 'Muse',        maker: 'Meta',        color: '#FF7AB8', fg: '#161412' },
  chatgpt:     { name: 'ChatGPT',     maker: 'OpenAI',      color: '#A3F0C4', fg: '#161412' },
  grok:        { name: 'Grok Bot',    maker: 'xAI',         color: '#A9B4C8', fg: '#161412', recentOnly: true },
  perplexity:  { name: 'Perplexity',  maker: 'Perplexity',  color: '#0F3B2D', fg: '#A3F0C4' },
};

// Use-case "genres", scored from the first prompts of each session or chat.
export const CATEGORIES = [
  ['Building apps & sites', /\b(build|app|website|site|landing page|component|frontend|front-end|react|next\.?js|ui|page|feature|implement|dashboard|game|prototype|mvp|extension)\b/g],
  ['Fixing bugs', /\b(bug|bugs|error|errors|fix|fixing|broken|crash|crashing|failing|fails|doesn'?t work|not working|issue|traceback|exception|stack trace|debug)\b/g],
  ['Automation & agents', /\b(automate|automation|workflow|n8n|zapier|make\.com|agent|agents|cron|schedule|scheduled|webhook|integration|mcp|pipeline|bot|scrape|scraper)\b/g],
  ['Writing & content', /\b(write|writing|rewrite|script|post|linkedin|email|copy|blog|article|caption|newsletter|youtube|outline|tweet|thread|hook|title|description|proposal|listing)\b/g],
  ['Data & analysis', /\b(data|analy[sz]e|analysis|csv|spreadsheet|sheet|excel|chart|report|metrics|sql|database|numbers|stats|dashboard|forecast)\b/g],
  ['Research & learning', /\b(research|explain|what is|how does|how do|learn|compare|summari[sz]e|understand|teach|why does|find out)\b/g],
  ['Design & media', /\b(design|logo|thumbnail|image|images|video|animation|animate|color|font|style|brand|branding|figma|render|edit|photo|music|reel)\b/g],
  ['DevOps & setup', /\b(deploy|deployment|install|setup|set up|config|configure|server|docker|git|github|vercel|netlify|env|ssh|vps|aws|domain|dns|ci)\b/g],
  ['Refactoring & cleanup', /\b(refactor|clean ?up|organi[sz]e|rename|simplify|restructure|reorgani[sz]e|migrate|migration|tidy)\b/g],
  ['Testing & review', /\b(test|tests|testing|review|audit|verify|check|qa|lint|coverage)\b/g],
];

export function categorize(text) {
  if (!text) return 'Everything else';
  const t = text.toLowerCase();
  let cat = null, best = 0;
  for (const [name, re] of CATEGORIES) { const m = t.match(re); if (m && m.length > best) { best = m.length; cat = name; } }
  return cat || 'Everything else';
}

export const LANGS = {
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', ipynb: 'Python', rb: 'Ruby', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', swift: 'Swift',
  c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++', cs: 'C#', php: 'PHP', scala: 'Scala', dart: 'Dart',
  lua: 'Lua', r: 'R', jl: 'Julia', ex: 'Elixir', exs: 'Elixir', sol: 'Solidity', zig: 'Zig', vue: 'Vue', svelte: 'Svelte',
  html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'CSS', sass: 'CSS', less: 'CSS',
  md: 'Markdown', mdx: 'Markdown', txt: 'Plain text', rst: 'Plain text',
  json: 'JSON', jsonl: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', xml: 'XML', csv: 'CSV', tsv: 'CSV',
  sql: 'SQL', sh: 'Shell', bash: 'Shell', zsh: 'Shell', ps1: 'PowerShell', bat: 'Shell', dockerfile: 'Docker',
  svg: 'SVG', tf: 'Terraform', prisma: 'Prisma', graphql: 'GraphQL', gql: 'GraphQL',
};
export function langOf(file) {
  const base = String(file).split(/[\\/]/).pop().toLowerCase();
  const ext = base === 'dockerfile' ? 'dockerfile' : base.includes('.') ? base.split('.').pop() : '';
  return LANGS[ext] || null;
}

export const pad = n => (n < 10 ? '0' + n : '' + n);
export const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

export function wordCount(s) {
  let n = 0, inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ws = c === 32 || c === 10 || c === 9 || c === 13;
    if (!ws && !inWord) { n++; inWord = true; } else if (ws) inWord = false;
  }
  return n;
}

import os from 'node:os';
const HOME_DIR = os.homedir().replace(/[\\/]+$/, '');

// Worktrees live under <repo>/.claude/worktrees/<name> (or .t3/worktrees, .codex/worktrees); credit the repo.
export function projectName(cwd) {
  if (!cwd) return null;
  const s = String(cwd).replace(/^file:\/\//, '').replace(/[\\/]+$/, '');
  const root = s.split(/[\\/]\.(claude|t3|codex)[\\/]worktrees[\\/]/)[0];
  if (root === HOME_DIR) return 'Home folder';
  const base = root.split(/[\\/]/).filter(Boolean).pop() || '';
  return base.replace(/[-_][0-9a-f]{6,}$/i, '') || null;
}

export function newAgg() {
  return {
    files: 0, bytes: 0, subagentFiles: 0,
    models: {},               // model -> { msgs, input, output, cacheRead, cacheWrite }
    tools: {}, skills: {}, slash: {}, mcp: {}, agentTypes: {}, langs: {},
    hours: new Array(24).fill(0), weekdays: new Array(7).fill(0),
    days: {},                 // YYYY-MM-DD -> { prompts, msgs, minutes, tokens, sessions }
    sessions: [],
    prompts: 0, promptWords: 0, slashPrompts: 0,
    please: 0, thanks: 0, sorry: 0, swears: 0, pushback: 0, allCaps: 0, questions: 0, wow: 0,
    interrupts: 0, absolutelyRight: 0, greatQuestion: 0, claudeWords: 0, assistantTurns: 0,
    gitCommits: 0, gitPushes: 0, webSearches: 0, webFetches: 0, subagentsSpawned: 0, todoUpdates: 0,
    linesWritten: 0, filesTouched: 0, tokensTotal: 0,
    entrypoints: {}, versions: {},
    firstPrompt: null, longestPrompt: null,
  };
}

// Counts one human prompt into the aggregate: words, the receipts, questions, and ALL CAPS.
export function scorePrompt(A, prompt) {
  const words = wordCount(prompt);
  A.promptWords += words;
  const low = prompt.toLowerCase();
  if (/\b(please|pls|plz)\b/.test(low)) A.please++;
  if (/\b(thank you|thanks|thx|ty|appreciate it|mahalo)\b/.test(low)) A.thanks++;
  if (/\b(sorry|my bad|apologies)\b/.test(low)) A.sorry++;
  if (/\b(wtf|wth|ffs|fuck\w*|shit\w*|damn\w*|goddamn|ugh+|bruh)\b/.test(low)) A.swears++;
  if (/\b(that'?s wrong|still (not|broken|doesn'?t|isn'?t)|not what i (asked|wanted)|doesn'?t work|try again|you broke|nope)\b/.test(low)) A.pushback++;
  if (/\b(wow|amazing|incredible|perfect|beautiful|love it|nailed it|awesome|insane)\b/.test(low)) A.wow++;
  if (prompt.includes('?')) A.questions++;
  const letters = prompt.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 12 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.75) A.allCaps++;
  return words;
}

// Counts one AI reply's text: words and the catchphrases.
export function scoreReply(A, text) {
  A.claudeWords += wordCount(text);
  if (/absolutely right/i.test(text)) A.absolutelyRight++;
  if (/great question/i.test(text)) A.greatQuestion++;
}

// Adds aggregate p into acc (numbers sum, arrays add, objects merge, first/longest prompt kept).
export function mergeAgg(acc, p) {
  for (const [k, v] of Object.entries(p || {})) {
    if (typeof v === 'number') acc[k] = (acc[k] || 0) + v;
    else if (Array.isArray(v) && k === 'sessions') acc[k] = (acc[k] || []).concat(v);
    else if (Array.isArray(v)) acc[k] = (acc[k] || new Array(v.length).fill(0)).map((x, i) => x + (v[i] || 0));
    else if (k === 'firstPrompt') { if (v && (!acc[k] || v.ts < acc[k].ts)) acc[k] = v; }
    else if (k === 'longestPrompt') { if (v && (!acc[k] || v.words > acc[k].words)) acc[k] = v; }
    else if (v && typeof v === 'object') {
      acc[k] ||= {};
      for (const [kk, vv] of Object.entries(v)) {
        if (typeof vv === 'number') acc[k][kk] = (acc[k][kk] || 0) + vv;
        else if (vv && typeof vv === 'object') { const t = (acc[k][kk] ||= {}); for (const [a, b] of Object.entries(vv)) if (typeof b === 'number') t[a] = (t[a] || 0) + b; else if (!(a in t)) t[a] = b; }
      }
    }
  }
  return acc;
}

// Only the "AI did work" parts of an aggregate: used for jobs another AI or a script started,
// which add tokens, tools and sessions but not your prompts, hours or receipts.
export function workOnly(D) {
  const keep = ['models', 'tools', 'skills', 'mcp', 'agentTypes', 'langs', 'linesWritten', 'gitCommits', 'gitPushes',
    'webSearches', 'webFetches', 'subagentsSpawned', 'filesTouched', 'tokensTotal', 'claudeWords', 'absolutelyRight', 'greatQuestion', 'sessions', 'files', 'bytes'];
  const out = {}; for (const k of keep) if (D[k] !== undefined) out[k] = D[k];
  return out;
}

// Wall-clock minutes with any session active, for one year.
export function minuteMap(year) {
  const map = new Uint8Array(MINUTES);
  const y0 = new Date(year, 0, 1).getTime();
  map.mark = (from, to) => {
    const a = Math.max(0, Math.floor((from - y0) / 60000)), b = Math.min(MINUTES - 1, Math.floor((to - y0) / 60000));
    for (let i = a; i <= b; i++) map[i] = 1;
  };
  return map;
}
export const mapToIdx = m => { const out = []; for (let i = 0; i < m.length; i++) if (m[i]) out.push(i); return out; };
export const idxToMap = (idx, into) => { const m = into || new Uint8Array(MINUTES); for (const i of idx || []) m[i] = 1; return m; };

// Bucket: everything one AI did, as one aggregate plus its minute map.
export function bucket(year) { return { agg: newAgg(), wall: minuteMap(year) }; }

// Marks active time for a sorted list of timestamps, cutting gaps over GAP_CAP_MS.
// Returns active ms and fills day minutes. `spans` is an optional list of [start,end] work spans.
export function activeFrom(times, wall, dayFn) {
  let ms = 0, last = 0;
  for (const ts of times) {
    if (last && ts > last) {
      const add = Math.min(ts - last, GAP_CAP_MS);
      ms += add; if (wall) wall.mark(ts - add, ts);
      if (dayFn) dayFn(dayKey(new Date(ts))).minutes += add / 60000;
    } else if (wall) wall.mark(ts, ts);
    if (ts > last) last = ts;
  }
  return ms;
}

// Delegated prompts: written by a script or another AI, not typed by a person.
export const looksAutomated = t => /^(<|#\s*AGENTS\.md|You are |\[System|SYSTEM:|The following is the Codex agent history|Automation: |Automation ID:)/.test(t.trimStart());
