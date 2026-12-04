// AI Wrapped: Claude Code history (~/.claude/projects), scanned on worker threads.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { bucket, mergeAgg, workOnly, dayKey, wordCount, projectName } from '../common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function walk(dir, year, out) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, year, out);
    else if (e.name.endsWith('.jsonl')) {
      try { const st = fs.statSync(p); if (new Date(st.mtimeMs).getFullYear() >= year) out.push({ p, size: st.size }); } catch {}
    }
  }
  return out;
}

export function claudeIds(home, year) {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects');
  return walk(dir, year, []).filter(f => !/[\\/]subagents[\\/]/.test(f.p)).map(f => path.basename(f.p, '.jsonl'));
}

export async function scanClaudeCode({ home, year, skip = [], log }) {
  const claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const projectsDir = path.join(claudeDir, 'projects');
  const groups = [];
  if (fs.existsSync(projectsDir)) for (const d of fs.readdirSync(projectsDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const files = walk(path.join(projectsDir, d.name), year, []);
    if (files.length) groups.push({ files, size: files.reduce((a, f) => a + f.size, 0) });
  }
  const total = groups.reduce((a, g) => a + g.files.length, 0);
  if (!total && !fs.existsSync(path.join(claudeDir, 'history.jsonl'))) return null;
  const bytes = groups.reduce((a, g) => a + g.size, 0);
  if (total) log(`  Claude Code: ${total} session files (${(bytes / 1e9).toFixed(2)} GB)`);

  const nWorkers = Math.max(1, Math.min(8, (os.cpus()?.length || 2) - 1, groups.length));
  const buckets = Array.from({ length: nWorkers }, () => ({ files: [], size: 0 }));
  groups.sort((a, b) => b.size - a.size);
  for (const g of groups) { const b = buckets.reduce((m, x) => (x.size < m.size ? x : m)); b.files.push(...g.files.map(f => f.p)); b.size += g.size; }

  const out = bucket(year);
  const dele = bucket(year).agg;
  const ids = [];
  let done = 0, lastPct = 0;
  await Promise.all(buckets.filter(b => b.files.length).map(b => new Promise((resolve, reject) => {
    const w = new Worker(path.join(HERE, 'claude-worker.mjs'), { workerData: { files: b.files, year, skip } });
    w.on('message', m => {
      if (m.progress) { done++; const pct = Math.floor((done / total) * 4) * 25; if (pct > lastPct) { lastPct = pct; log(`    ${pct}%`); } }
      else if (m.done) {
        mergeAgg(out.agg, m.done.main); mergeAgg(dele, m.done.dele); ids.push(...m.done.ids);
        for (let i = 0; i < out.wall.length; i++) out.wall[i] |= m.minuteMap[i];
        resolve();
      }
    });
    w.on('error', reject);
  })));
  // One-shot jobs a script or another AI started: count the work, not your prompts or hours.
  const handoffs = dele.sessions.length;
  mergeAgg(out.agg, workOnly(dele));

  // Older activity Claude Code keeps outside transcripts (typed prompts in history.jsonl).
  const A = out.agg;
  const seen = new Set(Object.keys(A.days).filter(k => A.days[k].prompts || A.days[k].msgs));
  try {
    for (const l of fs.readFileSync(path.join(claudeDir, 'history.jsonl'), 'utf8').split('\n')) {
      if (!l) continue;
      let o; try { o = JSON.parse(l); } catch { continue; }
      const d = new Date(o.timestamp);
      if (d.getFullYear() !== year) continue;
      const k = dayKey(d);
      if (seen.has(k)) continue;
      const t = String(o.display || '').trim();
      // Built-in commands (often sent by usage monitors polling /usage and /status) aren't prompts.
      if (!t || /^\/(usage|status|cost|clear|compact|model|help|login|logout|exit|quit|config|doctor|context|stats|resume|effort|fast)\b/.test(t)) continue;
      const dd = (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0, history: true });
      dd.prompts++; A.prompts++;
      A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
      if ((!A.firstPrompt || d.getTime() < A.firstPrompt.ts) && wordCount(t) >= 3) A.firstPrompt = { ts: d.getTime(), text: t.replace(/\s+/g, ' ').slice(0, 160), project: projectName(o.project), ai: 'claude' };
    }
  } catch {}
  if (!total && !A.prompts) return null;
  return { buckets: { claude: out }, ids: { claude: ids }, handoffs: { toClaude: handoffs } };
}
