import { sample, planTransition, validateSidecar, requireManaged } from '@ownwe/schema';

// In-memory fixture for transition and failure tests.
export function createInstance({ payment = null, allied = true } = {}) {
  const sidecar = structuredClone(sample);
  sidecar.core.budget.declarative = !payment || !allied;
  if (!validateSidecar(sidecar)) throw new Error('Invalid bootstrap demand');
  const order = {
    state: 'draft',
    mode: sidecar.core.deliveryMode,
    rail: sidecar.core.budget.declarative ? 'unmanaged' : 'managed',
    responses: 0,
  };
  function advance(event) {
    const next = planTransition(order, event);
    if (next.intent && next.intent !== 'noop_unmanaged') {
      requireManaged({ allied, payment });
      const receipt = payment.execute({
        key: [sidecar.id, event].join('/'),
        demand: sidecar.id,
        intent: next.intent,
      });
      if (receipt?.status !== 'executed' || receipt.demand !== sidecar.id || receipt.intent !== next.intent)
        throw new Error('Payment plugin did not confirm the requested intent');
    }
    order.state = next.state;
    if (event === 'claim') order.responses++;
    return next;
  }
  advance('publish');
  return { sidecar, order, advance, allied, managed: order.rail === 'managed' };
}
