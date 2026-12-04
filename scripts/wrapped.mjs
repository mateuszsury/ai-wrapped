#!/usr/bin/env node
// Claude & Codex Wrapped: your year with Claude and with ChatGPT/Codex, told like Spotify Wrapped.
// One page, two separate stories: a "Claude" tab (Claude Code, plus a claude.ai export) and a
// "ChatGPT / Codex" tab (Codex CLI and app, plus a ChatGPT export). Reads only history already on
// this computer; nothing is uploaded. Based on AI Wrapped (M1w234) and Claude Wrapped by Nate Herk (MIT).
//
//   node wrapped.mjs [--year 2026] [--name Alex] [--chat <claude.ai export>] [--chatgpt <ChatGPT export>]
//                    [--only claude|openai] [--out <dir>] [--no-open]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync, spawn } from 'node:child_process';
import { AIS, MINUTES, dayKey, mergeAgg } from './common.mjs';
import { scanClaudeCode } from './sources/claude-code.mjs';
import { scanCodex } from './sources/codex.mjs';
import { scanChatExport } from './sources/claude-export.mjs';
import { scanChatGPTExport } from './sources/chatgpt-export.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..');
const HOME = os.homedir();
const tilde = p => String(p).replace(/^~(?=$|[\\/])/, HOME);

// ---------- args ----------
const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf('--' + name); return i === -1 ? def : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const YEAR = Number(arg('year', new Date().getFullYear()));
const OPEN = !argv.includes('--no-open');
const strArg = n => (v => (v && v !== true ? String(v) : null))(arg(n, null));
const CHAT = strArg('chat'), CHATGPT = strArg('chatgpt'), ONLY = strArg('only');
const OUT_DIR = path.resolve(tilde(strArg('out') || '~/ai-wrapped-output'));
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

// The two stories. Each one only ever sees its own history.
const GROUPS = [
  { key: 'claude', brand: 'Claude Wrapped', short: 'Claude', tab: 'Claude', ais: ['claude'] },
  { key: 'openai', brand: 'Codex Wrapped', short: 'Codex', tab: 'ChatGPT / Codex', ais: ['codex', 'chatgpt'] },
].filter(g => !ONLY || g.key === ONLY);

// ---------- collect ----------
function addResult(into, r) {
  if (!r) return into;
  for (const [ai, b] of Object.entries(r.buckets || {})) {
    const t = (into.buckets[ai] ||= { agg: {}, wall: new Uint8Array(b.wall.length) });
    mergeAgg(t.agg, b.agg);
    for (let i = 0; i < b.wall.length; i++) t.wall[i] |= b.wall[i];
  }
  for (const [k, n] of Object.entries(r.handoffs || {})) into.handoffs[k] = (into.handoffs[k] || 0) + n;
  return into;
}

log(`Claude & Codex Wrapped ${YEAR}: reading your history on this computer`);
const t0 = Date.now();
const all = { buckets: {}, handoffs: {} };
const want = k => GROUPS.some(g => g.ais.includes(k));
const step = async (name, fn) => { try { addResult(all, await fn()); } catch (e) { log(`  ${name}: skipped (${e.message})`); } };
if (want('claude')) await step('Claude Code', () => scanClaudeCode({ home: HOME, year: YEAR, log }));
if (want('codex')) await step('Codex', () => scanCodex({ codexHome: process.env.CODEX_HOME || path.join(HOME, '.codex'), year: YEAR, log }));

let chat = null;
if (CHAT && want('claude')) {
  try {
    const r = scanChatExport(tilde(CHAT), YEAR);
    if (!r.chat.conversations) throw new Error(`no ${YEAR} chats in it`);
    for (const s of r.agg.sessions) s.app = 'claude.ai';
    addResult(all, { buckets: { claude: { agg: r.agg, wall: r.minuteMap } } });
    chat = r.chat;
    log(`  Claude app chats: ${chat.conversations.toLocaleString()}`);
  } catch (e) { log(`  Claude chat export: skipped (${e.message})`); }
}
if (CHATGPT && want('chatgpt')) {
  try { addResult(all, scanChatGPTExport(tilde(CHATGPT), YEAR, log)); } catch (e) { log(`  ChatGPT export: skipped (${e.message})`); }
}
log(`  read everything in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ---------- name ----------
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
let name = arg('name', null);
if (!name || name === true) {
  try { name = execSync('git config --global user.name', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split(/\s+/)[0]; } catch {}
  if (!name) { try { name = os.userInfo().username; } catch { name = 'You'; } }
  name = cap(String(name));
}

// ---------- one story per group: everything below runs once for Claude and once for ChatGPT/Codex ----------
function buildStory(G, B, HO, chat) {
  if (!Object.keys(B).length) return null;
  // ---------- merge everything into one picture ----------
  const A = {};
  for (const b of Object.values(B)) mergeAgg(A, b.agg);
  A.hours ||= new Array(24).fill(0); A.weekdays ||= new Array(7).fill(0); A.sessions ||= []; A.days ||= {}; A.models ||= {};
  const wall = new Uint8Array(MINUTES);
  for (const b of Object.values(B)) for (let i = 0; i < MINUTES; i++) wall[i] |= b.wall[i];
  const Y0 = new Date(YEAR, 0, 1).getTime();
  const monthOf = i => new Date(Y0 + i * 60000).getMonth();
  const countWall = w => { let n = 0; for (let i = 0; i < w.length; i++) n += w[i]; return n; };
  
  // ---------- the lineup: one row per AI ----------
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const fmtHour = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
  const activeDays = agg => Object.keys(agg.days || {}).filter(k => agg.days[k].prompts || agg.days[k].msgs).sort();
  const ais = Object.entries(B).map(([key, b]) => {
    const meta = AIS[key] || { name: cap(key), maker: '', color: '#F3EEE3', fg: '#161412' };
    const minutes = countWall(b.wall);
    const mine = (b.agg.sessions || []).filter(s => !s.delegated);
    const jobs = (b.agg.sessions || []).length - mine.length;
    const days = activeDays(b.agg);
    const h = b.agg.hours || [];
    const monthly = new Array(12).fill(0); for (let i = 0; i < MINUTES; i++) if (b.wall[i]) monthly[monthOf(i)]++;
    const apps = {}; for (const s of b.agg.sessions || []) { const a = (apps[s.app] ||= { name: s.app, sessions: 0, minutes: 0 }); a.sessions++; a.minutes += s.activeMin; }
    return { key, ...meta, minutes, hours: Math.round(minutes / 6) / 10, sessions: mine.length, jobs, prompts: b.agg.prompts || 0,
      tokens: b.agg.tokensTotal || 0, days: days.length, firstDay: days[0] || null, lastDay: days.at(-1) || null,
      peakHour: h.some(Boolean) ? h.indexOf(Math.max(...h)) : null, monthly, apps: Object.values(apps).sort((x, y) => y.sessions - x.sessions) };
  }).filter(a => a.sessions || a.jobs || a.prompts).sort((a, b) => b.minutes - a.minutes || b.prompts - a.prompts || b.jobs - a.jobs);
  const aiMinutes = ais.reduce((s, a) => s + a.minutes, 0) || 1;
  for (const a of ais) a.share = a.minutes / aiMinutes;
  const aiByKey = Object.fromEntries(ais.map(a => [a.key, a]));
  
  // AIs installed here whose history lives in their own cloud: shown on the lineup, with no numbers.
  const APPS_DIR = ['/Applications', path.join(HOME, 'Applications')];
  const has = names => names.some(n => APPS_DIR.some(d => fs.existsSync(path.join(d, n))));
  const cloudOnly = [];
  
  // ---------- models: across every AI, by time spent ----------
  function prettyModel(id) {
    const s = String(id).replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '');
    let m = s.match(/^(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?:-|$)/);
    if (m) return { family: m[1], ver: Number(m[2] + '.' + (m[3] || 0)), name: `${cap(m[1])} ${m[2]}${m[3] ? '.' + m[3] : ''}` };
    m = s.match(/^(\d+)(?:-(\d))?-(opus|sonnet|haiku)/);
    if (m) return { family: m[3], ver: Number(m[1] + '.' + (m[2] || 0)), name: `${cap(m[3])} ${m[1]}${m[2] ? '.' + m[2] : ''}` };
    m = s.match(/^gpt-(\d[\d.]*)(?:-([a-z]+))?/i);
    if (m) return { family: 'gpt', ver: Number(m[1]), name: `GPT-${m[1]}${m[2] ? ' ' + cap(m[2]) : ''}` };
    m = s.match(/^kimi-?k?(\d[\d.]*)(?:-([a-z]+))?/i);
    if (m) return { family: 'kimi', ver: Number(m[1]), name: `Kimi K${m[1]}${m[2] ? ' ' + cap(m[2]) : ''}` };
    m = s.match(/^Claude (Opus|Sonnet|Haiku|Fable|Mythos) ([\d.]+)/);
    if (m) return { family: m[1].toLowerCase(), ver: Number(m[2]), name: `${m[1]} ${m[2]}` };
    if (s === 'muse') return { family: 'muse', ver: 0, name: 'Muse' };
    m = s.match(/^chatgpt-web\/(.+)$/i);
    if (m) return { family: 'chatgpt', ver: 0, name: `ChatGPT ${m[1].split('-').map(cap).join(' ')}` };
    return { family: 'other', ver: 0, name: s };
  }
  const modelRows = {};
  for (const s of A.sessions) {
    if (!s.model || s.model === 'unknown') continue;
    const pm = prettyModel(s.model);
    const r = (modelRows[pm.name] ||= { name: pm.name, ai: s.ai, minutes: 0, sessions: 0 });
    r.minutes += s.activeMin; r.sessions++;
  }
  const modelMin = Object.values(modelRows).reduce((a, r) => a + r.minutes, 0) || 1;
  const models = Object.values(modelRows).sort((a, b) => b.minutes - a.minutes || b.sessions - a.sessions)
    .map(r => ({ ...r, hours: Math.round(r.minutes / 6) / 10, share: r.minutes / modelMin }));
  
  // API-price value: Claude only, because Anthropic publishes its prices per model and per token type.
  function price(family, v) {
    switch (family) {
      case 'fable': case 'mythos': return v >= 5.2 ? [8, 40, 0.2] : v >= 5.1 ? [10, 50, 0.25] : [10, 50, 1];
      case 'opus': return v >= 5.5 ? [4, 20, 0.2] : v >= 4.5 ? [5, 25, 0.5] : [15, 75, 1.5];
      case 'sonnet': return v >= 5.5 ? [2, 10, 0.1] : v >= 5 ? [2, 10, 0.2] : [3, 15, 0.3];
      case 'haiku': return v >= 5.5 ? [0.1, 0.5, 0.01] : v >= 4.5 ? [1, 5, 0.1] : v >= 3.5 ? [0.8, 4, 0.08] : [0.25, 1.25, 0.03];
      default: return null;
    }
  }
  let usd = 0;
  for (const [id, m] of Object.entries(B.claude?.agg.models || {})) {
    const pm = prettyModel(id); const p = price(pm.family, pm.ver); if (!p) continue;
    usd += ((m.input || 0) * p[0] + (m.output || 0) * p[1] + (m.cacheRead || 0) * p[2] + (m.cacheWrite || 0) * p[0] * 1.25) / 1e6;
  }
  const claudeTokenDays = activeDays(B.claude?.agg || {}).filter(k => B.claude.agg.days[k].tokens > 0).length || 1;
  function phi(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
  const perDay = usd / claudeTokenDays;
  const topRaw = perDay > 0 ? (1 - phi((Math.log(perDay) - Math.log(8.33)) / 1.0)) * 100 : 100;
  const topPct = usd > 0 ? ([0.01, 0.1, 0.5, 1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50].find(b => topRaw <= b) ?? null) : null;
  // Codex (and any other OpenAI model run through Codex) is priced inside its reader at OpenAI list prices.
  const codexUsd = Object.values(B).reduce((a, b) => a + (b.agg.apiUsd || 0), 0);
  const unpricedTokens = Object.values(B).reduce((a, b) => a + (b.agg.apiUnpricedTokens || 0), 0);
  
  // ---------- days, streaks, time ----------
  const activeDayKeys = activeDays(A);
  let longest = 0, run = 0, prev = null, longestEnd = null;
  for (const k of activeDayKeys) {
    const d = new Date(k + 'T12:00:00');
    run = prev && Math.round((d - prev) / 864e5) === 1 ? run + 1 : 1;
    if (run > longest) { longest = run; longestEnd = k; }
    prev = d;
  }
  const mineSessions = A.sessions.filter(s => !s.delegated && s.prompts > 0);
  const aiMinutesSum = mineSessions.reduce((a, s) => a + s.activeMin, 0);
  let wallMinutes = 0; const wallByDay = {};
  for (let i = 0; i < MINUTES; i++) if (wall[i]) { wallMinutes++; const k = dayKey(new Date(Y0 + i * 60000)); wallByDay[k] = (wallByDay[k] || 0) + 1; }
  const biggest = activeDayKeys.reduce((b, k) => (!b || A.days[k].prompts > A.days[b].prompts ? k : b), null);
  const longestSession = mineSessions.reduce((b, s) => (!b || s.activeMin > b.activeMin ? s : b), null);
  const sortedLens = mineSessions.map(s => s.activeMin).sort((a, b) => a - b);
  const medianSession = sortedLens.length ? sortedLens[Math.floor(sortedLens.length / 2)] : 0;
  
  // Which AIs showed up on each day
  const dayAis = {};
  for (const a of ais) for (const k of activeDays(B[a.key].agg)) (dayAis[k] ||= new Set()).add(a.key);
  const multiDays = Object.entries(dayAis).filter(([, s]) => s.size >= 2);
  const maxMulti = multiDays.reduce((b, [k, s]) => (!b || s.size > b[1].size || (s.size === b[1].size && (A.days[k]?.prompts || 0) > (A.days[b[0]]?.prompts || 0)) ? [k, s] : b), null);
  
  // Top AI per month and per hour of the day
  const months = Array.from({ length: 12 }, (_, m) => {
    const by = Object.fromEntries(ais.map(a => [a.key, Math.round(a.monthly[m] / 6) / 10]).filter(([, h]) => h > 0));
    const top = Object.entries(by).sort((x, y) => y[1] - x[1])[0]?.[0] || null;
    return { m, by, top, total: Object.values(by).reduce((x, y) => x + y, 0) };
  });
  const hourTop = Array.from({ length: 24 }, (_, h) => { let best = null, n = 0; for (const a of ais) { const v = (B[a.key].agg.hours || [])[h] || 0; if (v > n) { n = v; best = a.key; } } return best; });
  
  // ---------- projects, use cases, tools ----------
  const projMap = {};
  for (const s of mineSessions) {
    const name = s.project || 'unknown';
    const p = (projMap[name] ||= { name, minutes: 0, sessions: 0, prompts: 0, ais: {} });
    p.minutes += s.activeMin; p.sessions++; p.prompts += s.prompts; p.ais[s.ai] = (p.ais[s.ai] || 0) + s.activeMin;
  }
  const projects = Object.values(projMap).sort((a, b) => b.minutes - a.minutes || b.prompts - a.prompts);
  const caseMap = {};
  for (const s of mineSessions) { const c = (caseMap[s.cat] ||= { name: s.cat, sessions: 0, prompts: 0 }); c.sessions++; c.prompts += s.prompts; }
  const caseTotal = mineSessions.reduce((a, s) => a + s.prompts, 0) || 1;
  const useCases = Object.values(caseMap).sort((a, b) => b.prompts - a.prompts).map(c => ({ ...c, share: c.prompts / caseTotal }));
  const top = (o, n = 10) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));
  const toolTotal = Object.values(A.tools || {}).reduce((a, b) => a + b, 0);
  const langTotal = Object.values(A.langs || {}).reduce((a, b) => a + b, 0) || 1;
  const langs = top(A.langs, 8).map(l => ({ ...l, share: l.count / langTotal }));
  const appMap = {};
  for (const s of A.sessions) {
    const name = s.delegated ? 'Scripts & other AIs' : s.app;
    const a = (appMap[name] ||= { name, sessions: 0, minutes: 0, ais: {} }); a.sessions++; a.minutes += s.activeMin; a.ais[s.ai] = (a.ais[s.ai] || 0) + 1;
  }
  const apps = Object.values(appMap).filter(a => a.name !== 'Scripts & other AIs').sort((a, b) => b.minutes - a.minutes || b.sessions - a.sessions)
    .map(a => ({ name: a.name, sessions: a.sessions, hours: Math.round(a.minutes / 6) / 10, ais: Object.keys(a.ais).sort((x, y) => a.ais[y] - a.ais[x]) }));
  
  // ---------- personality ----------
  const T = A.tools || {};
  const builds = (T.Edit || 0) + (T.Write || 0) + (T.MultiEdit || 0) + (T.NotebookEdit || 0);
  const reads = (T.Read || 0) + (T.Grep || 0) + (T.Glob || 0) + (T.WebFetch || 0) + (T.WebSearch || 0) + (T.LS || 0);
  const hoursTotal = A.hours.reduce((a, b) => a + b, 0) || 1;
  const share = (from, to) => { let n = 0; for (let h = from; h !== to; h = (h + 1) % 24) n += A.hours[h]; return n / hoursTotal; };
  const sessionsN = Math.max(1, mineSessions.length);
  const activeDaysN = Math.max(1, activeDayKeys.length);
  const clamp = x => Math.max(0, Math.min(1, x));
  const caseShare = name => (caseMap[name]?.prompts || 0) / caseTotal;
  const topShare = ais[0]?.share || 1;
  const usedAis = ais.filter(a => a.share >= 0.01).length;
  const traits = {
    build: builds / Math.max(1, builds + reads),
    night: share(21, 4), early: share(5, 10),
    delegate: clamp((A.subagentsSpawned || 0) / sessionsN / 3),
    marathon: clamp(medianSession / 90),
    polite: clamp(((A.please || 0) + (A.thanks || 0)) / Math.max(1, A.prompts) / 0.25),
    toolsmith: clamp((((T.Skill || 0) + (T.MCP || 0)) / Math.max(1, toolTotal)) / 0.08 + (A.slashPrompts || 0) / Math.max(1, A.prompts) * 2),
    shipper: clamp((A.gitCommits || 0) / activeDaysN / 3),
    research: reads / Math.max(1, builds + reads),
    variety: clamp(projects.length / 25),
    speed: clamp(sessionsN / activeDaysN / 8),
    multi: ais.length < 2 ? 0 : clamp((1 - topShare) / 0.55) * clamp((usedAis - 1) / 2),
    loyal: ais.length < 2 ? 0 : clamp((topShare - 0.75) / 0.25),
  };
  const ARCHETYPES = [
    { key: 'conductor', name: 'The Conductor', score: traits.multi * 1.15, colors: ['#6C4BFF', '#C8F43A'],
      tagline: 'You don\'t have a favorite AI. You have an orchestra.', desc: 'You spread real work across several AIs and picked the right one for each job. Claude here, Codex there, a new one when it earned a seat.' },
    { key: 'loyalist', name: 'The Loyalist', score: traits.loyal * 0.8, colors: ['#E2653A', '#FFC53D'],
      tagline: 'You found your AI and you stuck with it.', desc: 'Other AIs got a tryout. One got nearly all of your time. When something works, you go deep instead of wide.' },
    { key: 'architect', name: 'The Architect', score: traits.build * 0.6 + traits.marathon * 0.4, colors: ['#FF6B35', '#FFD23F'],
      tagline: 'You came to build, and you built a lot.', desc: 'Most of your AI time went into making things: new files, big edits, whole systems. You think in blueprints and let the AIs lay the bricks.' },
    { key: 'owl', name: 'The Night Owl', score: traits.night * 1.6, colors: ['#5B2EFF', '#00E5FF'],
      tagline: 'Your best ideas show up after dark.', desc: 'A big share of your prompts landed after 9 PM. While everyone else slept, you and your AIs were shipping.' },
    { key: 'lark', name: 'The Early Bird', score: traits.early * 1.4, colors: ['#FFB703', '#FF5D8F'],
      tagline: 'Coffee, then AI.', desc: 'You get your best work done before most people open their laptops. Your mornings are where the magic happens.' },
    { key: 'delegator', name: 'The Delegator', score: traits.delegate * 1.1, colors: ['#00C2A8', '#B4FF39'],
      tagline: 'Why do it alone when you can run a team?', desc: 'You spun up subagents like a manager with an unlimited hiring budget. You run your AIs like a team, not a chat.' },
    { key: 'shipper', name: 'The Shipper', score: traits.shipper, colors: ['#FF3D71', '#FFC93C'],
      tagline: 'If it is not committed, it did not happen.', desc: 'Your sessions end in commits. You treat AI as a teammate who has to get things out the door.' },
    { key: 'toolsmith', name: 'The Toolsmith', score: traits.toolsmith * 0.9, colors: ['#7B2FF7', '#F72585'],
      tagline: 'You built the tools that build the things.', desc: 'Skills, slash commands, and connectors run your workflow. You have turned your AIs into your own custom machine.' },
    { key: 'marathoner', name: 'The Marathoner', score: traits.marathon * 0.85, colors: ['#0EAD69', '#3BCEAC'],
      tagline: 'You do not start a session. You move in.', desc: 'Your sessions run long and deep. Once you pick up a problem, you stay with it until it is done.' },
    { key: 'speedrunner', name: 'The Speedrunner', score: (1 - traits.marathon) * 0.45 + traits.speed * 0.45, colors: ['#FF006E', '#3A86FF'],
      tagline: 'In, done, next.', desc: 'Lots of short, sharp sessions. You know exactly what you want, you ask for it, and you move on.' },
    { key: 'wordsmith', name: 'The Wordsmith', score: caseShare('Writing & content') * 1.8, colors: ['#E63946', '#F1FAEE'],
      tagline: 'Your keyboard has a voice.', desc: 'Scripts, posts, emails, and outlines. AI was your writing partner more than your coding partner.' },
    { key: 'detective', name: 'The Detective', score: caseShare('Fixing bugs') * 1.8 + traits.research * 0.15, colors: ['#2EC4B6', '#CBF3F0'],
      tagline: 'No bug survives you.', desc: 'You spent the year hunting down what was broken and why. Error messages do not scare you. They tell you where to look.' },
    { key: 'explorer', name: 'The Explorer', score: traits.variety * 0.6 + traits.research * 0.3, colors: ['#FB8500', '#8ECAE6'],
      tagline: 'A new project every time you blink.', desc: 'You bounced across more projects than most people touch in a career. Curiosity is your operating system.' },
    { key: 'diplomat', name: 'The Diplomat', score: traits.polite * 0.8, colors: ['#FF8FAB', '#FFE5EC'],
      tagline: 'Manners, even with machines.', desc: 'You said please and thank you more than almost anyone. When the AI takes over, you are on the safe list.' },
  ];
  const persona = ARCHETYPES.reduce((b, a) => (a.score > b.score ? a : b));
  const runnerUp = ARCHETYPES.filter(a => a !== persona).reduce((b, a) => (a.score > b.score ? a : b));
  const meanHour = A.hours.reduce((a, n, h) => a + n * h, 0) / hoursTotal;
  const code = [
    traits.build >= 0.3 ? 'B' : 'R',
    topShare < 0.7 && usedAis >= 2 ? 'C' : 'F',
    traits.night > traits.early || meanHour >= 15 ? 'O' : 'L',
    medianSession >= 20 ? 'M' : 'Q',
  ].join('');
  const codeLegend = {
    B: ['Builder', 'You write more than you read.'], R: ['Reader', 'You explore before you touch anything.'],
    C: ['Conductor', 'No one AI gets all your time.'], F: ['Faithful', 'One AI gets most of your time.'],
    O: ['Owl', 'You peak late.'], L: ['Lark', 'You peak early.'],
    M: ['Marathon', 'Long, deep sessions.'], Q: ['Quick', 'Short, sharp sessions.'],
  };
  
  
  // ---------- assemble ----------
  const heat = {};
  for (const k of activeDayKeys) heat[k] = A.days[k].prompts || Math.max(1, Math.round((A.days[k].msgs || 0) / 4));
  const peakHour = A.hours.indexOf(Math.max(...A.hours));
  const clockLabel = peakHour >= 21 || peakHour < 4 ? 'Night Owl' : peakHour < 10 ? 'Early Bird' : peakHour < 13 ? 'Morning Builder' : peakHour < 18 ? 'Afternoon Grinder' : 'Evening Shipper';
  const handoffs = {
    // Each tab shows only its own side: jobs others handed to this AI, and jobs this AI handed out.
    toCodex: G.key === 'openai' ? HO.toCodex || 0 : 0, toClaude: G.key === 'claude' ? HO.toClaude || 0 : 0, toMuse: 0,
    claudeCalledCodex: A.entrypoints?.['handoff:codex'] || 0, codexCalledClaude: A.entrypoints?.['handoff:claude'] || 0,
  };
  handoffs.total = handoffs.toCodex + handoffs.toClaude + handoffs.toMuse;
  const machineRows = [];
  const firstDay = activeDayKeys[0] || null;
  
  const data = {
    version: 2, kind: 'ai', group: G.key, brand: G.brand, brandShort: G.short, year: YEAR, name, generatedAt: new Date().toISOString(),
    coverage: { firstDay, lastDay: activeDayKeys.at(-1) || null, partial: firstDay ? (new Date(firstDay) - new Date(`${YEAR}-01-01`)) / 864e5 > 20 : false,
      perAi: Object.fromEntries(ais.map(a => [a.key, a.firstDay])), chat: !!chat },
    ais: ais.map(({ monthly, ...a }) => a), cloudOnly, apps, machines: machineRows, handoffs,
    months, hourTop,
    multi: { days2: multiDays.length, days3: multiDays.filter(([, s]) => s.size >= 3).length, max: maxMulti ? { date: maxMulti[0], ais: [...maxMulti[1]] } : null },
    totals: {
      sessions: mineSessions.length, prompts: A.prompts || 0, replies: A.assistantTurns || 0,
      activeHours: Math.round(wallMinutes / 60), minutes: Math.round(wallMinutes), claudeHours: Math.round(aiMinutesSum / 60), activeDays: activeDayKeys.length,
      longestStreak: longest, streakEnd: longestEnd, tokens: A.tokensTotal || 0,
      claudeWords: A.claudeWords || 0, promptWords: A.promptWords || 0, linesWritten: A.linesWritten || 0,
      filesTouched: A.filesTouched || 0, subagents: A.subagentsSpawned || 0, commits: A.gitCommits || 0, pushes: A.gitPushes || 0,
      webSearches: A.webSearches || 0, toolCalls: toolTotal, projects: projects.length, medianSessionMin: medianSession,
      chats: chat?.conversations || 0, aiCount: ais.length,
    },
    chat,
    value: { usd: Math.round(usd + codexUsd), claudeUsd: Math.round(usd), codexUsd: Math.round(codexUsd), unpricedTokens,
      perActiveDay: Math.round((usd + codexUsd) / Math.max(1, activeDayKeys.length) * 100) / 100, claudePerDay: Math.round(perDay * 100) / 100, topPct, claudeTokens: Object.values(B.claude?.agg.models || {}).reduce((a, m) => a + (m.input || 0) + (m.output || 0) + (m.cacheRead || 0) + (m.cacheWrite || 0), 0) },
    models: models.slice(0, 8),
    projects: projects.slice(0, 5).map(p => ({ name: p.name, hours: Math.round(p.minutes / 6) / 10, sessions: p.sessions, prompts: p.prompts, ais: Object.keys(p.ais).sort((x, y) => p.ais[y] - p.ais[x]) })),
    skills: top(A.skills, 5), slash: top(A.slash, 5), tools: top(A.tools, 8),
    mcp: top(Object.fromEntries(Object.entries(A.mcp || {}).filter(([k]) => !/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(k))), 5),
    langs, useCases: useCases.slice(0, 8),
    clock: { hours: A.hours, peakHour, peakLabel: fmtHour(peakHour), label: clockLabel }, weekdays: A.weekdays,
    heat,
    biggestDay: biggest ? { date: biggest, prompts: A.days[biggest].prompts, hours: Math.round((wallByDay[biggest] || 0) / 6) / 10, claudeHours: Math.round(A.days[biggest].minutes / 6) / 10, sessions: A.days[biggest].sessions, ais: [...(dayAis[biggest] || [])] } : null,
    longestSession: longestSession ? { project: longestSession.project, minutes: longestSession.activeMin, date: dayKey(new Date(longestSession.start)), prompts: longestSession.prompts, ai: longestSession.ai } : null,
    receipts: {
      absolutelyRight: A.absolutelyRight || 0, greatQuestion: A.greatQuestion || 0, please: A.please || 0, thanks: A.thanks || 0,
      sorry: A.sorry || 0, swears: A.swears || 0, pushback: A.pushback || 0, interrupts: A.interrupts || 0, allCaps: A.allCaps || 0,
      questions: A.questions || 0, wow: A.wow || 0,
    },
    firstPrompt: A.firstPrompt ? { date: dayKey(new Date(A.firstPrompt.ts)), text: A.firstPrompt.text, project: A.firstPrompt.project, ai: A.firstPrompt.ai || null } : null,
    personality: { key: persona.key, name: persona.name, tagline: persona.tagline, desc: persona.desc, colors: persona.colors, runnerUp: runnerUp.name,
      code, legend: code.split('').map(c => ({ letter: c, word: codeLegend[c][0], line: codeLegend[c][1] })),
      traits: [
        { label: 'Builder', value: traits.build }, { label: 'Night owl', value: traits.night },
        { label: 'Multi-AI', value: clamp(1 - topShare) }, { label: 'Marathoner', value: traits.marathon },
      ] },
  };
  return { data, persona, ais };
}

// ---------- build each story ----------
const tabs = [];
for (const G of GROUPS) {
  const B = Object.fromEntries(Object.entries(all.buckets).filter(([k]) => G.ais.includes(k)));
  const r = buildStory(G, B, all.handoffs, G.key === 'claude' ? chat : null);
  if (!r) { log(`  ${G.tab}: no ${YEAR} history, tab skipped`); continue; }
  tabs.push({ key: G.key, label: G.tab, ...r });
}
if (!tabs.length) {
  log(`\nNo Claude or Codex history from ${YEAR} was found on this computer, so there's nothing to wrap yet.`);
  process.exit(2);
}

// ---------- render: one HTML file, one tab per story ----------
fs.mkdirSync(OUT_DIR, { recursive: true });
const payload = { year: YEAR, tabs: tabs.map(t => ({ key: t.key, label: t.label, data: t.data })) };
const jsonPath = path.join(OUT_DIR, `ai-wrapped-${YEAR}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2));
const tpl = fs.readFileSync(path.join(SKILL, 'assets', 'template.html'), 'utf8');
const html = tpl.replace('/*__WRAPPED_DATA__*/null', () => JSON.stringify(payload).replace(/</g, '\\u003c'));
const htmlPath = path.join(OUT_DIR, `ai-wrapped-${YEAR}.html`);
fs.writeFileSync(htmlPath, html);

log('');
for (const t of tabs) {
  const s = t.data.totals;
  log(`${t.label}: ${s.prompts.toLocaleString()} prompts, ${s.activeHours.toLocaleString()} hours, ${s.activeDays} active days, personality ${t.persona.name}.`);
}
console.log(htmlPath);

if (OPEN) {
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', htmlPath], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [htmlPath], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [htmlPath], { detached: true, stdio: 'ignore' }).unref();
  } catch {}
}
