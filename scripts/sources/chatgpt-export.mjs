// AI Wrapped: reads a ChatGPT data export (chatgpt.com > Settings > Data controls > Export data).
// Accepts the downloaded .zip, the unzipped folder, or conversations.json. Read-only.
import fs from 'node:fs';
import path from 'node:path';
import { bucket, categorize, dayKey, inc, scorePrompt, scoreReply, activeFrom } from '../common.mjs';
import { readZip, findFile } from './claude-export.mjs';

function load(input) {
  const p = path.resolve(input);
  if (!fs.existsSync(p)) throw new Error(`can't find ${p}`);
  if (fs.statSync(p).isDirectory()) {
    const c = findFile(p, 'conversations.json'); if (!c) throw new Error(`no conversations.json inside ${p}`);
    return JSON.parse(fs.readFileSync(c, 'utf8'));
  }
  if (/\.zip$/i.test(p)) {
    const z = readZip(p); const n = z.names.find(x => /(^|\/)conversations\.json$/.test(x));
    if (!n) throw new Error('this zip has no conversations.json. Is it the ChatGPT export?');
    return JSON.parse(z.read(n).toString('utf8'));
  }
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

const partsText = c => !c ? '' : Array.isArray(c.parts) ? c.parts.filter(x => typeof x === 'string').join('\n') : typeof c.text === 'string' ? c.text : '';

export function scanChatGPTExport(input, year, log) {
  const list = load(input);
  const out = bucket(year), A = out.agg, ids = [];
  const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });
  for (const conv of Array.isArray(list) ? list : []) {
    const nodes = Object.values(conv?.mapping || {}).map(n => n?.message).filter(m => m && m.create_time);
    nodes.sort((a, b) => a.create_time - b.create_time);
    const S = { times: [], prompts: 0, msgs: 0, text: '', textPrompts: 0, days: new Set(), models: {} };
    for (const m of nodes) {
      const ts = Math.round(m.create_time * 1000); if (new Date(ts).getFullYear() !== year) continue;
      const role = m.author?.role, text = partsText(m.content).trim(), d = new Date(ts), dk = dayKey(d);
      if (role === 'user' && text) {
        S.times.push(ts); S.prompts++; S.days.add(dk);
        if (S.textPrompts < 3) { S.text += ' ' + text.slice(0, 1500); S.textPrompts++; }
        A.prompts++; day(dk).prompts++; A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
        const words = scorePrompt(A, text);
        if ((!A.firstPrompt || ts < A.firstPrompt.ts) && words >= 3) A.firstPrompt = { ts, text: text.replace(/\s+/g, ' ').slice(0, 160), project: 'ChatGPT', ai: 'chatgpt' };
        if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
      } else if (role === 'assistant') {
        S.times.push(ts); S.msgs++; A.assistantTurns++; day(dk).msgs++;
        if (text) scoreReply(A, text);
        const model = m.metadata?.model_slug || conv.default_model_slug; if (model) inc(S.models, model);
      }
    }
    if (!S.prompts) continue;
    const activeMs = activeFrom(S.times, out.wall, day);
    for (const k of S.days) day(k).sessions++;
    for (const [mm, c] of Object.entries(S.models)) (A.models[mm] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }).msgs += c;
    const id = conv.conversation_id || conv.id; if (id) ids.push(id);
    A.sessions.push({ id, ai: 'chatgpt', app: 'ChatGPT', delegated: false, project: 'ChatGPT', start: S.times[0], end: S.times.at(-1),
      activeMin: Math.round(activeMs / 60000), prompts: S.prompts, msgs: S.msgs, tokens: 0,
      model: Object.entries(S.models).sort((a, b) => b[1] - a[1])[0]?.[0] || null, cat: categorize(S.text), weekday: new Date(S.times[0]).getDay() });
  }
  log(`  ChatGPT export: ${A.sessions.length.toLocaleString()} chats from ${year}`);
  return A.sessions.length ? { buckets: { chatgpt: out }, ids: { chatgpt: ids } } : null;
}
