// AI Wrapped: Codex history, read from Codex's own databases (state_5.sqlite + thread_history_1.sqlite).
// The same reader handles a second Codex home that runs another model (for example ~/.codex-kimi).
import fs from 'node:fs';
import path from 'node:path';
import { GAP_CAP_MS, activeFrom, bucket, categorize, dayKey, inc, scorePrompt, scoreReply, langOf, projectName, looksAutomated } from '../common.mjs';
import { openDb } from './sqlite.mjs';

// OpenAI list prices, USD per 1M tokens: [input, cached input, output]. Standard tier, short context.
// From developers.openai.com/api/docs/pricing, read 12/3/26. Models missing here are left unpriced.
// Ceiling for one thread's token use, per second it was alive (see the thread loop below). The fastest
// thread longer than 10 minutes in real rollout logs ran at about 19k tokens/s; this allows 2.5 times that.
const MAX_TOK_PER_S = 50_000;

const OPENAI = {
  'gpt-5.4': [2.5, 0.25, 15], 'gpt-5.4-mini': [0.75, 0.075, 4.5], 'gpt-5.5': [5, 0.5, 30],
  'gpt-5.6-sol': [5, 0.5, 30], 'gpt-5.6-terra': [2, 0.2, 12], 'gpt-5.6-luna': [0.2, 0.02, 1.2],
  'gpt-6-sol': [2, 0.2, 10], 'gpt-6-astra': [10, 1, 50], 'gpt-6-luna': [0.1, 0.01, 0.5],
  'gpt-6.1-sol': [2, 0.1, 10], 'gpt-6.1-terra': [1, 0.05, 5], 'gpt-6.2-sol': [2, 0.1, 10], 'gpt-6.2-astra': [8, 0.4, 40],
};

function eachLine(file, fn) {
  const fd = fs.openSync(file, 'r'); const buf = Buffer.allocUnsafe(1 << 22); let carry = null, pos = 0;
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos); if (n <= 0) break; pos += n;
      let data = buf.subarray(0, n); if (carry) { data = Buffer.concat([carry, data]); carry = null; }
      let s = 0;
      for (;;) { const nl = data.indexOf(10, s); if (nl === -1) { carry = Buffer.from(data.subarray(s)); break; } fn(data.subarray(s, nl)); s = nl + 1; }
    }
    if (carry && carry.length) fn(carry);
  } finally { fs.closeSync(fd); }
}

// Codex keeps one token total per chat. Its detailed logs (kept only for recent chats) show how that
// total splits into fresh input, cached input and output for each model. That split prices the totals.
function tokenMix(codexHome, budget = 1.5e9) {
  const files = [];
  const walk = d => { let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.jsonl')) { try { const st = fs.statSync(p); files.push({ p, m: st.mtimeMs, s: st.size }); } catch {} } } };
  walk(path.join(codexHome, 'sessions')); walk(path.join(codexHome, 'archived_sessions'));
  files.sort((a, b) => b.m - a.m);
  const per = {}, seen = new Set(); let read = 0;
  for (const f of files) {
    if (read > budget) break; read += f.s;
    let model = null;
    try {
      eachLine(f.p, line => {
        if (line.indexOf('"thread_settings_applied"') !== -1) { const m = line.toString('utf8').match(/"thread_settings":\{"model":"([^"]+)"/); if (m) model = m[1]; return; }
        if (line.indexOf('"token_usage_record"') === -1) return;
        let o; try { o = JSON.parse(line.toString('utf8')); } catch { return; }
        const p = o.payload || {}, u = p.usage || {};
        if (p.response_id && seen.has(p.response_id)) return; if (p.response_id) seen.add(p.response_id);
        for (const k of [model || '_none', '_all']) {
          const t = (per[k] ||= { fresh: 0, cached: 0, out: 0 });
          t.cached += u.cached_input_tokens || 0; t.fresh += Math.max(0, (u.input_tokens || 0) - (u.cached_input_tokens || 0)); t.out += u.output_tokens || 0;
        }
      });
    } catch {}
  }
  const mix = {};
  for (const [k, t] of Object.entries(per)) { const tot = t.fresh + t.cached + t.out; if (tot > 1e6) mix[k] = { fresh: t.fresh / tot, cached: t.cached / tot, out: t.out / tot }; }
  return mix;
}

// Codex starting a one-shot Claude job: `claude -p`, the claude-p wrapper, or a script passing ['claude', '-p'].
const CLAUDE_CALL = /claude-p\b|\bclaude\s+(-p|--print)\b|['"]claude['"],\s*['"](-p|--print)['"]|run-claude|\bclaude\s+--\w[^\n]*\s(-p|--print)\b/;

const TOOL = { commandExecution: 'Bash', fileChange: 'Edit', mcpToolCall: 'MCP', webSearch: 'WebSearch', imageView: 'Read',
  imageGeneration: 'ImageGen', subAgentActivity: 'Agent', collabAgentToolCall: 'Agent', dynamicToolCall: 'Tools', plan: 'Plan' };

function appOf(t, appLabel) {
  if (t.originator === 'T3 Code') return { app: 'T3 Code', delegated: false };
  if (t.originator === 'codex_exec' || t.source === 'exec' || t.source === 'mcp') return { app: 'Scripts & other AIs', delegated: true };
  if (t.source === 'cli') return { app: 'Codex CLI', delegated: false };
  return { app: appLabel || 'Codex app', delegated: false };
}

export function codexIds(codexHome, year) {
  const db = openDb(path.join(codexHome, 'state_5.sqlite'));
  if (!db) return [];
  try {
    const y0 = new Date(year, 0, 1).getTime(), y1 = new Date(year + 1, 0, 1).getTime();
    return db.all(`select id from threads where coalesce(updated_at_ms, updated_at*1000) >= ${y0} and coalesce(created_at_ms, created_at*1000) < ${y1}`).map(r => r.id);
  } catch { return []; } finally { db.close(); }
}

export function scanCodex({ codexHome, year, ai = 'codex', skip = [], log, label = 'Codex', appLabel = null }) {
  const state = openDb(path.join(codexHome, 'state_5.sqlite'));
  const hist = openDb(path.join(codexHome, 'thread_history_1.sqlite'));
  if (!state || !hist) return null;
  const SKIP = new Set(skip);
  const out = bucket(year);
  const A = out.agg;
  const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });
  const y0 = new Date(year, 0, 1).getTime(), y1 = new Date(year + 1, 0, 1).getTime();
  const inYear = ms => ms >= y0 && ms < y1;

  // ---- threads: one per chat. Subagent threads (including automatic reviews) add tokens only.
  const threads = new Map();
  let subTokens = 0, subagents = 0, capped = 0, cappedTokens = 0;
  const subByModel = {}, childTok = {}, allIds = new Set();
  for (const t of state.all('select id, source, originator, model, cwd, tokens_used, updated_at - created_at as life, coalesce(created_at_ms, created_at * 1000) as created from threads')) {
    allIds.add(t.id);
    if (SKIP.has(t.id)) continue;
    // A thread calls the model one request after another, so it can't use more than about MAX_TOK_PER_S
    // tokens per second it was alive. Some subagent rows (seen on real installs: 12.8B tokens in a thread
    // that lived 190 s) carry counts far past that; they are cut down to that ceiling. Threads whose
    // rollout logs survive match their per-call sums, at around 18k tokens/s.
    const ceiling = Math.max(60, t.life || 0) * MAX_TOK_PER_S;
    if ((t.tokens_used || 0) > ceiling) { capped++; cappedTokens += t.tokens_used - ceiling; t.tokens_used = ceiling; }
    if (String(t.source || '').startsWith('{"subagent"')) {
      const tok = t.tokens_used || 0;
      subTokens += tok;
      if (t.model && tok) inc(subByModel, t.model, tok);
      const parent = String(t.source).match(/"parent_thread_id":"([^"]+)"/)?.[1];
      if (parent) inc(childTok, parent, tok);
      if (!/guardian/.test(t.source)) subagents++;
      threads.set(t.id, { sub: true });
      continue;
    }
    const { app, delegated } = appOf(t, appLabel);
    threads.set(t.id, { ...t, app, delegated, turns: [], prompts: 0, text: '', textPrompts: 0, days: new Set(), first: 0, last: 0 });
  }
  state.close();

  // ---- turns: when each piece of work started and finished
  for (const r of hist.all('select thread_id, started_at, completed_at from thread_turns where started_at is not null')) {
    const t = threads.get(r.thread_id);
    if (!t || t.sub) continue;
    const s = r.started_at * 1000, e = Math.max(s, (r.completed_at || r.started_at) * 1000);
    if (!inYear(s)) continue;
    t.turns.push([s, e]);
  }

  // ---- your prompts
  // A prompt's time is the start of the turn it opened. Older turns have no start time, so the item's own
  // time is used, except in bursts no person could type (over 5 prompts in one minute): those are history
  // Codex re-imported in bulk, stamped with the import time, and are left out.
  const userRows = hist.all(`select ti.thread_id, tt.started_at * 1000 as ts, ti.created_at_ms as its,
      (select group_concat(json_extract(value, '$.text'), char(10)) from json_each(ti.item_json, '$.content') where json_extract(value, '$.type') = 'text') as text
    from thread_items ti left join thread_turns tt on tt.turn_id = ti.turn_id and tt.thread_id = ti.thread_id
    where ti.item_type = 'userMessage'`);
  const perMinute = {};
  for (const r of userRows) if (!r.ts && r.its) inc(perMinute, Math.floor(r.its / 60000));
  for (const r of userRows) {
    const t = threads.get(r.thread_id);
    if (!t || t.sub) continue;
    if (!r.ts && r.its && perMinute[Math.floor(r.its / 60000)] <= 5) r.ts = r.its;
    if (!r.ts || !inYear(r.ts)) continue;
    const text = String(r.text || '').trim();
    if (!text || looksAutomated(text)) continue;
    if (t.textPrompts < 3) { t.text += ' ' + text.slice(0, 1500); t.textPrompts++; }
    t.prompts++;
    if (t.delegated) continue;
    const d = new Date(r.ts), dk = dayKey(d);
    A.prompts++; day(dk).prompts++; t.days.add(dk);
    A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
    inc(A.entrypoints, ai + ':' + t.app);
    const words = scorePrompt(A, text);
    if ((!A.firstPrompt || r.ts < A.firstPrompt.ts) && words >= 3) A.firstPrompt = { ts: r.ts, text: text.replace(/\s+/g, ' ').slice(0, 160), project: projectName(t.cwd), ai };
    if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts: r.ts, words };
  }

  // ---- replies
  for (const r of hist.all(`select thread_id, json_extract(item_json, '$.text') as text from thread_items where item_type = 'agentMessage'`)) {
    const t = threads.get(r.thread_id);
    if (!t || t.sub || !r.text) continue;
    scoreReply(A, r.text);
    if (!t.delegated) A.assistantTurns++;
  }

  // ---- tools, connectors, files, commits, skills
  for (const r of hist.all('select thread_id, item_type, count(*) as n from thread_items group by 1, 2')) {
    const t = threads.get(r.thread_id);
    if (!t || t.sub) continue;
    const name = TOOL[r.item_type];
    if (name) inc(A.tools, name, r.n);
    if (r.item_type === 'webSearch') A.webSearches += r.n;
    if (r.item_type === 'subAgentActivity') A.subagentsSpawned += r.n;
  }
  for (const r of hist.all(`select thread_id, json_extract(item_json, '$.server') as s, count(*) as n from thread_items where item_type = 'mcpToolCall' group by 1, 2`)) {
    const t = threads.get(r.thread_id);
    if (t && !t.sub && r.s) inc(A.mcp, r.s, r.n);
  }
  const files = new Set();
  for (const r of hist.all(`select ti.thread_id, json_extract(je.value, '$.path') as p, json_extract(je.value, '$.diff') as diff
      from thread_items ti, json_each(ti.item_json, '$.changes') je where ti.item_type = 'fileChange'`)) {
    const t = threads.get(r.thread_id);
    if (!t || t.sub || !r.p) continue;
    const lang = langOf(r.p); if (lang) inc(A.langs, lang, 3);
    if (files.size < 200000) files.add(r.p);
    if (r.diff) for (const line of String(r.diff).split('\n')) if (line[0] === '+' && !line.startsWith('+++')) A.linesWritten++;
  }
  A.filesTouched += files.size;
  for (const r of hist.all(`select thread_id, json_extract(item_json, '$.command') as c from thread_items where item_type = 'commandExecution'
      and (item_json like '%git%' or item_json like '%SKILL.md%' or item_json like '%claude%')`)) {
    const t = threads.get(r.thread_id);
    if (!t || t.sub || !r.c) continue;
    if (/\bgit\b[^\n]*\bcommit\b/.test(r.c)) A.gitCommits++;
    if (/\bgit\b[^\n]*\bpush\b/.test(r.c)) A.gitPushes++;
    if (CLAUDE_CALL.test(r.c)) inc(A.entrypoints, 'handoff:claude');
    for (const m of r.c.matchAll(/skills\/([\w.-]+)\/SKILL\.md/g)) { (t.skills ||= new Set()).add(m[1]); }
  }
  hist.close();

  // ---- sessions, time, tokens, models
  let handoffs = 0;
  const ids = [];
  for (const [id, t] of threads) {
    if (t.sub || !t.turns.length) continue;
    ids.push(id);
    t.turns.sort((a, b) => a[0] - b[0]);
    let activeMs = 0, lastEnd = 0;
    for (const [s, e] of t.turns) {
      // A turn is Codex working, so all of it counts. Gaps between turns count up to 10 minutes.
      const from = lastEnd && s > lastEnd && s - lastEnd <= GAP_CAP_MS ? lastEnd : s;
      const add = Math.max(0, e - Math.max(from, lastEnd || from));
      activeMs += add;
      if (!t.delegated) {
        out.wall.mark(Math.max(from, lastEnd || from), e);
        day(dayKey(new Date(s))).minutes += add / 60000;
        t.days.add(dayKey(new Date(s)));
      }
      lastEnd = Math.max(lastEnd, e);
    }
    const start = t.turns[0][0], end = lastEnd;
    for (const s of t.skills || []) inc(A.skills, s);
    if (t.delegated) handoffs++;
    else for (const k of t.days) day(k).sessions++;
    const tok = t.tokens_used || 0;
    A.tokensTotal += tok;
    if (!t.delegated) day(dayKey(new Date(start))).tokens += tok;
    const model = t.model || 'unknown';
    const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
    mm.msgs += t.turns.length; mm.total += tok;
    A.sessions.push({ id, ai, app: t.app, delegated: t.delegated, project: projectName(t.cwd) || 'unknown', start, end,
      activeMin: Math.round(activeMs / 60000), prompts: t.prompts, msgs: t.turns.length, tokens: tok, model,
      cat: categorize(t.text), weekday: new Date(start).getDay() });
  }
  A.tokensTotal += subTokens;

  // ---- deleted chats
  // Codex deletes old threads from its database, but ~/.codex/history.jsonl keeps every prompt typed in
  // the CLI and the app. Sessions found there and not in the database add prompts, days and hours, and an
  // estimate of their tokens: the prompt-weighted median tokens per prompt of the chats that survive
  // (each with its subagents).
  const est = deletedChats({ codexHome, allIds, SKIP, inYear, A, out, day, ai, threads, childTok });
  // API-price value: each model's tokens times OpenAI's list price, using the measured token split.
  const mix = tokenMix(codexHome);
  let usd = 0, unpriced = 0;
  const price = (model, tok) => { const p = OPENAI[model], r = mix[model] || mix._all; if (!p || !r) { unpriced += tok; return; } usd += tok * (r.fresh * p[0] + r.cached * p[1] + r.out * p[2]) / 1e6; };
  for (const [m, v] of Object.entries(A.models)) price(m, v.total || 0);
  for (const [m, tok] of Object.entries(subByModel)) price(m, tok);
  // Deleted chats: priced at the average price per token of everything priced above.
  const priced = A.tokensTotal - est.tokens - unpriced - (subTokens - Object.values(subByModel).reduce((a, b) => a + b, 0));
  if (est.tokens && priced > 0) { A.estUsd = usd / priced * est.tokens; usd += A.estUsd; }
  unpriced += subTokens - Object.values(subByModel).reduce((a, b) => a + b, 0);
  A.apiUsd = usd; A.apiUnpricedTokens = unpriced;
  A.subagentsSpawned += subagents;
  const mine = A.sessions.filter(s => !s.delegated).length;
  log(`  ${label}: ${mine.toLocaleString()} chats${handoffs ? `, ${handoffs.toLocaleString()} jobs started by scripts or other AIs` : ''}${capped ? `, ${capped.toLocaleString()} threads with impossible token counts capped (${Math.round(cappedTokens / 1e9).toLocaleString()}B tokens left out)` : ''}${est.sessions ? `, ${est.sessions.toLocaleString()} deleted chats found in history.jsonl (${est.prompts.toLocaleString()} prompts, ~${(est.tokens / 1e9).toFixed(1)}B tokens estimated at ${(est.rate / 1e6).toFixed(1)}M per prompt)` : ''}`);
  return { buckets: { [ai]: out }, ids: { [ai]: ids }, handoffs: { [ai === 'codex' ? 'toCodex' : 'to_' + ai]: handoffs } };
}

// Sessions in history.jsonl that Codex has deleted from its database. Adds them to the bucket and returns
// what was added. Their tokens are an estimate (prompts times tokens per prompt of surviving chats).
function deletedChats({ codexHome, allIds, SKIP, inYear, A, out, day, ai, threads, childTok }) {
  const none = { sessions: 0, prompts: 0, tokens: 0, rate: 0 };
  const file = path.join(codexHome, 'history.jsonl');
  if (!fs.existsSync(file)) return none;
  const rows = [];
  for (const t of threads.values()) if (!t.sub && !t.delegated && t.prompts > 0) rows.push({ r: ((t.tokens_used || 0) + (childTok[t.id] || 0)) / t.prompts, w: t.prompts });
  rows.sort((a, b) => a.r - b.r);
  const half = rows.reduce((a, x) => a + x.w, 0) / 2;
  let acc = 0, rate = 5e6;
  for (const x of rows) { acc += x.w; if (acc >= half) { rate = x.r; break; } }
  const projects = [...new Set([...threads.values()].filter(t => !t.sub).map(t => projectName(t.cwd)).filter(p => p && p.length > 3))];
  const S = new Map();
  eachLine(file, buf => {
    let o; try { o = JSON.parse(buf.toString('utf8')); } catch { return; }
    if (!o.session_id || allIds.has(o.session_id) || SKIP.has(o.session_id)) return;
    const ts = (o.ts || 0) * 1000;
    if (!inYear(ts)) return;
    const text = String(o.text || '').trim();
    if (!text || looksAutomated(text)) return;
    let s = S.get(o.session_id); if (!s) S.set(o.session_id, s = { items: [] });
    s.items.push({ ts, text });
  });
  let prompts = 0, tokens = 0;
  for (const [id, s] of S) {
    s.items.sort((a, b) => a.ts - b.ts);
    const days = new Set(), hits = {}; let text = '', n = 0;
    for (const { ts, text: t } of s.items) {
      const d = new Date(ts), dk = dayKey(d);
      A.prompts++; day(dk).prompts++; days.add(dk); A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
      inc(A.entrypoints, ai + ':Codex app');
      const words = scorePrompt(A, t);
      if ((!A.firstPrompt || ts < A.firstPrompt.ts) && words >= 3) A.firstPrompt = { ts, text: t.replace(/s+/g, ' ').slice(0, 160), project: null, ai };
      if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
      if (n < 3) { text += ' ' + t.slice(0, 1500); n++; }
      const low = t.toLowerCase();
      for (const p of projects) if (low.includes(p.toLowerCase())) inc(hits, p);
    }
    const times = s.items.map(x => x.ts);
    const activeMs = activeFrom(times, out.wall, day);
    for (const k of days) day(k).sessions++;
    const tok = Math.round(s.items.length * rate);
    A.tokensTotal += tok; day(dayKey(new Date(times[0]))).tokens += tok;
    const project = Object.entries(hits).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Deleted chats';
    A.sessions.push({ id, ai, app: 'Codex app', delegated: false, deleted: true, project, start: times[0], end: times.at(-1),
      activeMin: Math.round(activeMs / 60000), prompts: s.items.length, msgs: s.items.length, tokens: tok, model: null,
      cat: categorize(text), weekday: new Date(times[0]).getDay() });
    prompts += s.items.length; tokens += tok;
  }
  A.estTokens = tokens; A.deletedSessions = S.size;
  return { sessions: S.size, prompts, tokens, rate };
}
