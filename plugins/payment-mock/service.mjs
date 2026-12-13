import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
const db = new DatabaseSync(process.env.MOCK_DB),
  key = process.env.AIGO_SPI_SECRET,
  callback = process.env.MOCK_CALLBACK;
if (!key || !callback) throw Error('Missing mock plugin configuration');
db.exec(
  'PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS receipts(key TEXT PRIMARY KEY, request TEXT NOT NULL, ref TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0)',
);
let busy = false;
async function deliver() {
  if (busy) return;
  busy = true;
  try {
    for (const row of db
      .prepare(
        'SELECT * FROM receipts WHERE delivered=0 ORDER BY rowid LIMIT 20',
      )
      .all()) {
      try {
        const r = await fetch(callback, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + key,
          },
          body: JSON.stringify({
            intent_id: row.key,
            status: 'executed',
            external_ref: row.ref,
          }),
        });
        if (r.ok)
          db.prepare('UPDATE receipts SET delivered=1 WHERE key=?').run(
            row.key,
          );
      } catch {
        /* Retry any unacknowledged callback on the next pass. */
      }
    }
  } finally {
    busy = false;
  }
}
http
  .createServer(async (req, res) => {
    try {
      if (
        req.method !== 'POST' ||
        req.url !== '/intents' ||
        req.headers.authorization !== 'Bearer ' + key
      ) {
        res.writeHead(403);
        return res.end();
      }
      const chunks = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > 16000) throw Error('large');
        chunks.push(part);
      }
      const b = JSON.parse(Buffer.concat(chunks));
      if (
        !['hold', 'capture', 'release', 'refund'].includes(b.intent) ||
        !b.idempotency_key ||
        b.callback_url !== callback ||
        !b.demand_id ||
        !/^\d+(\.\d+)?$/.test(b.amount) ||
        b.unit !== 'DEMO'
      )
        throw Error('invalid intent');
      const request = JSON.stringify([b.intent, b.demand_id, b.amount, b.unit]);
      db.prepare(
        'INSERT OR IGNORE INTO receipts(key,request,ref) VALUES(?,?,?)',
      ).run(b.idempotency_key, request, 'mock-' + randomUUID());
      const record = db
        .prepare('SELECT request FROM receipts WHERE key=?')
        .get(b.idempotency_key);
      if (record.request !== request) {
        res.writeHead(409);
        return res.end();
      }
      db.prepare('UPDATE receipts SET delivered=0 WHERE key=?').run(
        b.idempotency_key,
      );
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ intent_id: b.idempotency_key }));
      void deliver();
    } catch {
      res.writeHead(422);
      res.end();
    }
  })
  .listen(4020, '0.0.0.0');
setInterval(deliver, 1000).unref();
