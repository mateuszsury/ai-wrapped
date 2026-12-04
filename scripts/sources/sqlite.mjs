// Read-only SQLite access: Node's built-in driver when it exists, else the sqlite3 command line.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let Native = null;
try { const quiet = process.emitWarning; process.emitWarning = () => {}; Native = require('node:sqlite').DatabaseSync; process.emitWarning = quiet; } catch {}

export function openDb(file) {
  if (!fs.existsSync(file)) return null;
  if (Native) {
    try {
      const db = new Native(file, { readOnly: true });
      return { all: (sql, ...p) => db.prepare(sql).all(...p), close: () => db.close() };
    } catch {}
  }
  return {
    all(sql, ...params) {
      let i = 0;
      const lit = v => (v == null ? 'NULL' : typeof v === 'number' || typeof v === 'bigint' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
      if (params.length) sql = sql.replace(/\?/g, () => lit(params[i++]));
      const r = spawnSync('sqlite3', ['-readonly', '-json', file, sql], { maxBuffer: 1 << 30, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(r.stderr || 'sqlite3 failed');
      return r.stdout.trim() ? JSON.parse(r.stdout) : [];
    },
    close() {},
  };
}
