import { setTimeout as delay } from 'node:timers/promises';
import { failure } from '@ownwe/schema';
export function intentOutbox(db, { spi, spiSecret, callback }) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS confirmations(key TEXT PRIMARY KEY,ref TEXT NOT NULL)',
  );
  function receive(key, receipt) {
    if (!spiSecret || key !== 'Bearer ' + spiSecret)
      throw failure('ROLE_NOT_GRANTED');
    const intent = db
      .prepare('SELECT key FROM intents WHERE key=?')
      .get(receipt.intent_id);
    if (
      !intent ||
      receipt.status !== 'executed' ||
      typeof receipt.external_ref !== 'string' ||
      !receipt.external_ref.startsWith('mock-')
    )
      throw failure('INVALID_INPUT');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT OR IGNORE INTO confirmations VALUES(?,?)').run(
        intent.key,
        receipt.external_ref,
      );
      if (
        db.prepare('SELECT ref FROM confirmations WHERE key=?').get(intent.key)
          .ref !== receipt.external_ref
      )
        throw failure('INVALID_INPUT');
      db.prepare("UPDATE intents SET status='executed' WHERE key=?").run(
        intent.key,
      );
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  async function execute(demand, i) {
    db.prepare("INSERT OR IGNORE INTO intents VALUES(?,?,?,'pending')").run(
      i.key,
      demand,
      JSON.stringify(i),
    );
    const read = () =>
      db.prepare('SELECT ref FROM confirmations WHERE key=?').get(i.key)?.ref;
    if (read()) return read();
    try {
      const r = await fetch(spi + '/intents', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + spiSecret,
          'Content-Type': 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
        body: JSON.stringify({
          intent: i.intent,
          demand_id: i.demand,
          amount: i.amount,
          unit: 'DEMO',
          idempotency_key: i.key,
          callback_url: callback,
        }),
      });
      if (r.status !== 202 || (await r.json()).intent_id !== i.key)
        throw Error('invalid acknowledgement');
      for (let n = 0; n < 60; n++) {
        const ref = read();
        if (ref) return ref;
        await delay(100);
      }
    } catch {
      /* The durable intent is available for a retry with the same key. */
    }
    throw failure('PLUGIN_PENDING');
  }
  return { receive, execute };
}
