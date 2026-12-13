// Process-local receipts for the skeleton only. No network or currency adapter.
export function createPaymentMock() {
  const receipts = new Map();
  return {
    execute({ key, intent, demand }) {
      if (!key || !demand || !['hold', 'release', 'capture', 'refund'].includes(intent))
        throw new Error('Invalid mock intent');
      const previous = receipts.get(key);
      if (previous && (previous.intent !== intent || previous.demand !== demand))
        throw new Error('Conflicting idempotency key');
      if (!previous)
        receipts.set(
          key,
          Object.freeze({ key, demand, intent, status: 'executed', provider: 'payment-mock' }),
        );
      return receipts.get(key);
    },
  };
}
