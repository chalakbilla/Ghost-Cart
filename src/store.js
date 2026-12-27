import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex');

export function openStore(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS docs (kind TEXT, id TEXT, body TEXT, PRIMARY KEY (kind, id));
    CREATE TABLE IF NOT EXISTS audit (seq INTEGER PRIMARY KEY, at TEXT, actor TEXT, event TEXT,
      ref TEXT, detail TEXT, prev TEXT, hash TEXT);
  `);
  const put = db.prepare('INSERT INTO docs VALUES (?,?,?) ON CONFLICT (kind,id) DO UPDATE SET body = excluded.body');
  const one = db.prepare('SELECT body FROM docs WHERE kind = ? AND id = ?');
  const many = db.prepare('SELECT body FROM docs WHERE kind = ? ORDER BY rowid');
  const last = db.prepare('SELECT seq, hash FROM audit ORDER BY seq DESC LIMIT 1');
  const add = db.prepare('INSERT INTO audit VALUES (?,?,?,?,?,?,?,?)');

  const digest = (r) => sha(JSON.stringify([r.seq, r.at, r.actor, r.event, r.ref, r.detail, r.prev]));

  return {
    put(kind, doc) { put.run(kind, doc.id, JSON.stringify(doc)); return doc; },
    get(kind, id) { const r = one.get(kind, String(id)); return r ? JSON.parse(r.body) : null; },
    all(kind) { return many.all(kind).map((r) => JSON.parse(r.body)); },
    count(kind) { return many.all(kind).length; },

    // Append-only and hash-chained: catches an edited or removed middle row (not a trimmed tail or a rebuilt chain).
    log(actor, event, ref, detail = {}) {
      const tail = last.get();
      const r = {
        seq: (tail?.seq ?? 0) + 1, at: new Date().toISOString(), actor, event,
        ref: String(ref), detail: JSON.stringify(detail), prev: tail?.hash ?? '',
      };
      add.run(r.seq, r.at, r.actor, r.event, r.ref, r.detail, r.prev, digest(r));
    },
    audit(limit = 100) {
      return db.prepare('SELECT * FROM audit ORDER BY seq DESC LIMIT ?').all(limit)
        .map((r) => ({ seq: r.seq, at: r.at, actor: r.actor, event: r.event, ref: r.ref, detail: JSON.parse(r.detail) }));
    },
    verifyAudit() {
      let prev = '';
      let seq = 0;
      for (const r of db.prepare('SELECT * FROM audit ORDER BY seq').all()) {
        if (r.seq !== ++seq || r.prev !== prev || r.hash !== digest(r)) return false;
        prev = r.hash;
      }
      return true;
    },
    reset() { db.exec('DELETE FROM docs; DELETE FROM audit;'); },
    db,
  };
}
