import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  validateSidecar,
  sample,
  planTransition,
  errors,
  transitions,
} from '@ownwe/schema';
import { createPaymentMock } from '@ownwe/payment-mock';
import { createInstance } from './fixtures/instance.mjs';
import { coreServer } from './fixtures/server.mjs';
import { run } from '../apps/cli/ownwe.mjs';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('sidecar example compiles; core, template, namespace and mode-specific acceptance are enforced', () => {
  assert.ok(validateSidecar(sample));
  for (const edit of [
    (x) => (x.core.rogueField = true),
    (x) => (x.core.deliveryMode = 'fcfs_fixed'),
    (x) => (x.core.budget.amount = 40),
    (x) => (x.extensions.local = {}),
    (x) => (x.template.id = 'https://atelier.example/template/1'),
    (x) => (x.core.acceptance.methods = ['R']),
    (x) => (x.core.deliveryMode = 'bounty'),
    (x) => delete x.core.targetRuntimes,
    (x) => (x.id = 'https://atelier.example/users/7'),
  ]) {
    const x = structuredClone(sample);
    edit(x);
    assert.equal(validateSidecar(x), false);
  }
  const x = structuredClone(sample);
  x.extensions['x-atelier.example'] = { paper: 'A4' };
  x.core.deliveryMode = 'bounty';
  x.core.acceptance = { methods: ['R'], rule: 'ranked_results' };
  assert.ok(validateSidecar(x));
});

for (const [mode, events] of Object.entries({
  fcfs: [
    'publish',
    'claim',
    'start',
    'deliver',
    'reject',
    'deliver',
    'approve',
    'settle',
  ],
  proposal_bid: [
    'publish',
    'close_window',
    'award',
    'start',
    'deliver',
    'approve',
    'settle',
  ],
  bounty: ['publish', 'collect', 'close_window', 'rank', 'settle'],
})) {
  test(mode + ' reaches both terminal states with the correct intents', () => {
    for (const rail of ['unmanaged', 'managed']) {
      const o = { state: 'draft', mode, rail, responses: 1 },
        intents = [];
      for (const event of events) {
        const next = planTransition(o, event);
        if (next.intent) intents.push(next.intent);
        o.state = next.state;
      }
      assert.equal(
        o.state,
        rail === 'managed' ? 'settled' : 'closed_unmanaged',
      );
      assert.deepEqual(
        intents,
        rail === 'managed'
          ? ['hold', 'capture']
          : ['noop_unmanaged', 'noop_unmanaged'],
      );
      assert.throws(() => planTransition(o, 'settle'), {
        code: 'AIGO_E_INVALID_TRANSITION',
      });
    }
  });
}

test('cancellation and expiration protect existing responses', () => {
  for (const [mode, state, event] of [
    ['proposal_bid', 'reviewing', 'cancel_empty'],
    ['bounty', 'collecting', 'expire_empty'],
  ]) {
    const o = { mode, state, rail: 'managed', responses: 1 };
    assert.throws(() => planTransition(o, event), {
      code: 'AIGO_E_INVALID_TRANSITION',
    });
    assert.ok(
      ['cancelled', 'expired'].includes(
        planTransition({ ...o, responses: 0 }, event).state,
      ),
    );
  }
  assert.ok(transitions.length > 0);
});

test('C1 commits only acknowledged intents; failed hold and failed capture cannot advance', () => {
  const mock = createPaymentMock();
  const fields = { key: '1', demand: sample.id, intent: 'hold' };
  assert.equal(mock.execute(fields), mock.execute(fields));
  assert.throws(() => mock.execute({ ...fields, intent: 'capture' }));
  const failed = {
    execute() {
      throw Error('offline');
    },
  };
  assert.throws(() => createInstance({ payment: failed }), /offline/);
  assert.throws(
    () =>
      createInstance({ payment: { execute: () => ({ status: 'failed' }) } }),
    /did not confirm/,
  );
  const o = createInstance({
    payment: {
      execute(x) {
        if (x.intent === 'capture') failed.execute();
        return mock.execute(x);
      },
    },
  });
  for (const e of ['claim', 'start', 'deliver', 'approve']) o.advance(e);
  assert.throws(() => o.advance('settle'), /offline/);
  assert.equal(o.order.state, 'accepted');
  const own = createInstance();
  for (const e of ['claim', 'start', 'deliver', 'approve', 'settle'])
    own.advance(e);
  assert.equal(own.order.state, 'closed_unmanaged');
});

test('CLI → C1 HTTP: scoped fixture, membership rejection, canonical JSON-LD', async (t) => {
  const origin = await listen(t, coreServer({ token: 'test-only' }));
  assert.equal(
    (await run(['community'], { origin })).identitySource,
    'local-fixture',
  );
  const data = await run(['search', 'field'], { origin, token: 'test-only' });
  assert.equal(data.items[0].id, sample.id);
  assert.deepEqual(
    (await run(['search', 'absent'], { origin, token: 'test-only' })).items,
    [],
  );
  await assert.rejects(run(['search'], { origin }), /UNAUTHENTICATED/);
  const r = await fetch(origin + new URL(sample.id).pathname);
  assert.match(r.headers.get('content-type'), /application\/ld\+json/);
  assert.ok(validateSidecar(await r.json()));
  const limited = await listen(
    t,
    coreServer({
      token: 'test-only',
      membership: { joined: false, fulfiller: true },
    }),
  );
  await assert.rejects(
    run(['search'], { origin: limited, token: 'test-only' }),
    /DOMAIN_NOT_JOINED/,
  );
});
