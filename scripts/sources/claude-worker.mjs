// AI Wrapped: scans a batch of Claude Code session transcripts (.jsonl) and returns mergeable
// aggregates. Runs in a worker thread. Read-only. Based on Claude Wrapped's scan-worker (MIT).
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { GAP_CAP_MS, categorize, dayKey, inc, newAgg, scorePrompt, scoreReply, langOf, projectName, minuteMap } from '../common.mjs';

const { files, year, skip } = workerData;
const SKIP = new Set(skip || []);

const BUILTIN_SLASH = new Set(['/clear', '/compact', '/model', '/config', '/help', '/resume', '/login', '/logout', '/cost', '/status',
  '/exit', '/quit', '/memory', '/permissions', '/doctor', '/init', '/mcp', '/hooks', '/agents', '/context', '/usage', '/rewind',
  '/effort', '/fast', '/vim', '/theme', '/terminal-setup', '/ide', '/add-dir', '/export', '/bug', '/feedback', '/release-notes',
  '/statusline', '/upgrade', '/plugin', '/plugins', '/output-style', '/todos', '/tasks', '/bashes', '/privacy-settings', '/rename',
  '/stats', '/insights', '/goal', '/loop', '/sandbox', '/btw', '/copy', '/skills', '/remote-control', '/install-github-app']);

// Where a session was started, from its entrypoint. sdk-* sessions are one-shot jobs a script or another AI started.
const APP = { 'claude-desktop': 'Claude desktop app', 't3-code': 'T3 Code', cli: 'Claude Code CLI', 'claude-vscode': 'VS Code', 'claude-jetbrains': 'JetBrains' };
const appOf = ep => APP[ep] || (/^sdk/.test(ep || '') ? 'Scripts & other AIs' : 'Claude Code (other)');

const MAIN = newAgg(), DELE = newAgg();
let A = MAIN;
const minutes = minuteMap(year); // wall-clock minutes with any of your own sessions active
const seenMsgIds = new Set();
const seenPrompts = new Set();
const fileSet = new Set();
const ids = [];

const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });

function humanText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const parts = [];
  for (const b of content) {
    if (!b) continue;
    if (b.type === 'tool_result') return null;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  if (!parts.length) return null;
  const human = parts.filter(t => !t.trimStart().startsWith('<system-reminder>'));
  return human.length ? human.join('\n') : null;
}

// Reads the first 64 KB to find the session's entrypoint before counting anything.
function peekEntrypoint(file) {
  try {
    // The first lines can be huge (pasted images), so look further in until the entrypoint shows up.
    const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(1 << 20);
    try {
      for (let pos = 0; pos < 16 << 20; pos += b.length - 200) {
        const n = fs.readSync(fd, b, 0, b.length, pos); if (n <= 0) break;
        const m = b.subarray(0, n).toString('latin1').match(/"entrypoint":"([^"]+)"/);
        if (m) return m[1];
        if (n < b.length) break;
      }
    } finally { fs.closeSync(fd); }
    return null;
  } catch { return null; }
}

function processFile(file) {
  const isSub = /[\\/]subagents[\\/]/.test(file);
  const sessionId = isSub ? path.basename(path.dirname(path.dirname(file))) : path.basename(file, '.jsonl');
  if (SKIP.has(sessionId)) return;
  const project = file.split(/[\\/]projects[\\/]/)[1]?.split(/[\\/]/)[0] || 'unknown';
  let stat;
  try { stat = fs.statSync(file); } catch { return; }
  const ep = peekEntrypoint(file);
  const delegated = /^sdk/.test(ep || '');
  A = delegated ? DELE : MAIN;
  A.files++; A.bytes += stat.size;
  if (isSub) A.subagentFiles++;

  const S = {
    id: sessionId, project, cwd: null, start: 0, end: 0, activeMs: 0, prompts: 0, msgs: 0, tokens: 0,
    entry: ep, text: '', textPrompts: 0, last: 0, days: new Set(), models: {},
  };

  const touch = (ts, kind) => {
    if (!ts) return;
    const d = new Date(ts);
    if (d.getFullYear() !== year) return false;
    if (!S.start || ts < S.start) S.start = ts;
    if (ts > S.end) S.end = ts;
    if (S.last && ts > S.last) {
      const add = Math.min(ts - S.last, GAP_CAP_MS);
      S.activeMs += add;
      if (!isSub && !delegated) { day(dayKey(d)).minutes += add / 60000; minutes.mark(ts - add, ts); }
    }
    if (ts > S.last) S.last = ts;
    if (!isSub && kind) S.days.add(dayKey(d));
    return true;
  };

  const fd = fs.openSync(file, 'r');
  const CHUNK = 1 << 22;
  const buf = Buffer.allocUnsafe(CHUNK);
  let carry = null, pos = 0;
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK, pos);
      if (n <= 0) break;
      pos += n;
      let data = buf.subarray(0, n);
      if (carry) { data = Buffer.concat([carry, data]); carry = null; }
      let start = 0;
      for (;;) {
        const nl = data.indexOf(10, start);
        if (nl === -1) { carry = Buffer.from(data.subarray(start)); break; }
        if (nl > start) handleLine(data.subarray(start, nl), S, isSub, delegated, touch);
        start = nl + 1;
      }
    }
    if (carry && carry.length) handleLine(carry, S, isSub, delegated, touch);
  } finally { fs.closeSync(fd); }

  if (isSub || !S.start) return;
  ids.push(sessionId);
  if (!delegated) for (const k of S.days) day(k).sessions++;
  const topModel = Object.entries(S.models).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  A.sessions.push({
    id: sessionId, ai: 'claude', app: appOf(ep), delegated,
    project: projectName(S.cwd) || S.project, start: S.start, end: S.end,
    activeMin: Math.round(S.activeMs / 60000), prompts: S.prompts, msgs: S.msgs, tokens: S.tokens,
    model: topModel, cat: categorize(S.text), weekday: new Date(S.start).getDay(),
  });
}

const PREFIX = Buffer.from('{"type":"');

function handleLine(line, S, isSub, delegated, touch) {
  if (line.length > 12 && line.compare(PREFIX, 0, PREFIX.length, 0, PREFIX.length) === 0) {
    const head = line.subarray(9, 24).toString('latin1');
    if (!head.startsWith('user"') && !head.startsWith('assistant"')) return;
  }
  const s = line.toString('utf8');
  if (s.includes('"tool_result"') && !s.includes('"type":"assistant"')) {
    const i = s.lastIndexOf('"timestamp":"');
    if (i !== -1) touch(Date.parse(s.slice(i + 13, i + 37)), null);
    if (s.includes('[Request interrupted by user')) A.interrupts++;
    return;
  }
  let o;
  try { o = JSON.parse(s); } catch { return; }
  if (o.type !== 'user' && o.type !== 'assistant') return;
  const ts = Date.parse(o.timestamp);
  if (!ts) return;
  if (!S.cwd && o.cwd) S.cwd = o.cwd;
  const ok = touch(ts, o.type === 'user' ? 'prompt' : 'msg');
  if (!ok) return;
  const d = new Date(ts);
  const dk = dayKey(d);
  if (o.version && !isSub) A.versions[o.version] = 1;

  if (o.type === 'assistant') {
    const m = o.message || {};
    const model = m.model;
    if (!model || model === '<synthetic>') return;
    const id = m.id || o.uuid;
    const first = !seenMsgIds.has(id);
    if (first) {
      seenMsgIds.add(id);
      const u = m.usage || {};
      const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      mm.msgs++;
      mm.input += u.input_tokens || 0;
      mm.output += u.output_tokens || 0;
      mm.cacheRead += u.cache_read_input_tokens || 0;
      mm.cacheWrite += u.cache_creation_input_tokens || 0;
      const tok = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      S.tokens += tok; A.tokensTotal += tok;
      inc(S.models, model);
      if (!delegated) day(dk).tokens += tok;
      A.webSearches += u.server_tool_use?.web_search_requests || 0;
      if (!isSub) { A.assistantTurns++; S.msgs++; if (!delegated) day(dk).msgs++; }
    }
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b.type === 'text' && typeof b.text === 'string') {
        if (!first && b.text.length < 5) continue;
        scoreReply(A, b.text);
      } else if (b.type === 'tool_use') {
        const name = b.name || 'unknown';
        const inp = b.input || {};
        if (name.startsWith('mcp__')) { inc(A.mcp, name.split('__')[1] || 'mcp'); inc(A.tools, 'MCP'); }
        else inc(A.tools, name);
        if (name === 'Skill' && inp.skill) inc(A.skills, String(inp.skill).replace(/^\//, ''));
        if (name === 'Task' || name === 'Agent') { A.subagentsSpawned++; inc(A.agentTypes, inp.subagent_type || 'general-purpose'); }
        if (name === 'WebFetch') A.webFetches++;
        if (name === 'WebSearch') A.webSearches++;
        if (name === 'TodoWrite') A.todoUpdates++;
        if (name === 'Bash' && typeof inp.command === 'string') {
          if (/\bgit\b[^\n]*\bcommit\b/.test(inp.command)) A.gitCommits++;
          if (/\bgit\b[^\n]*\bpush\b/.test(inp.command)) A.gitPushes++;
          if (/\bcodex\s+(exec|e)\b|['"]codex['"],\s*['"](exec|e)['"]/.test(inp.command)) inc(A.entrypoints, 'handoff:codex');
        }
        if (name.startsWith('mcp__codex')) inc(A.entrypoints, 'handoff:codex');
        const fp = inp.file_path || inp.notebook_path || inp.path;
        if (typeof fp === 'string' && /^(Edit|Write|MultiEdit|NotebookEdit|Read)$/.test(name)) {
          const lang = langOf(fp);
          if (lang) inc(A.langs, lang, name === 'Read' ? 1 : 3);
          if (name !== 'Read' && fileSet.size < 200000) fileSet.add(fp);
        }
        if (name === 'Write' && typeof inp.content === 'string') A.linesWritten += inp.content.split('\n').length;
        if (name === 'Edit' && typeof inp.new_string === 'string') A.linesWritten += inp.new_string.split('\n').length;
      }
    }
    return;
  }

  // user
  if (isSub || o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly) return;
  const text = humanText(o.message?.content);
  if (text == null) return;
  const t = text.trim();
  if (!t) return;
  if (t.startsWith('[Request interrupted by user')) { A.interrupts++; return; }
  if (t.startsWith('<local-command') || t.startsWith('Caveat:') || t.startsWith('<task-notification') ||
      t.startsWith('<bash-') || t.startsWith('<user-memory') || t.startsWith('This session is being continued') ||
      t.startsWith('<side-sessions-event') || t.startsWith('<ci-monitor-event')) return;
  const pid = o.promptId || o.uuid;
  if (pid && seenPrompts.has(pid + ':' + t.length)) return;
  if (pid) seenPrompts.add(pid + ':' + t.length);

  let prompt = t;
  const cmd = t.match(/<command-name>\s*(\/?[^<\s]+)\s*<\/command-name>/);
  if (cmd) {
    const name = cmd[1].startsWith('/') ? cmd[1] : '/' + cmd[1];
    A.slashPrompts++;
    if (!BUILTIN_SLASH.has(name)) inc(A.slash, name.slice(1));
    const args = t.match(/<command-args>([\s\S]*?)<\/command-args>/);
    prompt = args ? args[1].trim() : '';
    if (!prompt) prompt = name;
  } else if (t.startsWith('<')) return;

  S.prompts++;
  if (S.textPrompts < 3) { S.text += ' ' + prompt.slice(0, 1500); S.textPrompts++; }
  if (delegated) return; // a script or another AI wrote it: not one of your prompts
  A.prompts++;
  day(dk).prompts++;
  A.hours[d.getHours()]++;
  A.weekdays[d.getDay()]++;
  if (o.entrypoint) inc(A.entrypoints, o.entrypoint);
  const words = scorePrompt(A, prompt);
  const snippet = prompt.replace(/\s+/g, ' ').slice(0, 160);
  if ((!A.firstPrompt || ts < A.firstPrompt.ts) && words >= 3) A.firstPrompt = { ts, text: snippet, project: projectName(S.cwd), ai: 'claude' };
  if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
}

for (const f of files) {
  try { processFile(f); } catch { /* skip unreadable file */ }
  parentPort.postMessage({ progress: 1 });
}
MAIN.filesTouched = fileSet.size; // only the count leaves the worker, never the paths
parentPort.postMessage({ done: { main: MAIN, dele: DELE, ids }, minuteMap: minutes });
