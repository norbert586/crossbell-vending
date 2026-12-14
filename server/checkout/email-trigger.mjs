import { deliverQueued } from './email-delivery.mjs';

// Keep the durable outbox as the source of truth. Event delivery is best effort;
// the scheduled worker remains the fallback. Never dispatch preview emails.
export function triggerEmailDelivery(context, openDatabase, env, deliver=deliverQueued) {
  if (env.CONTEXT !== 'production' || env.EMAIL_DELIVERY_ENABLED !== 'true' ||
      !env.RESEND_API_KEY || typeof context?.waitUntil !== 'function') return false;
  const task = Promise.resolve().then(async () => {
    const db = openDatabase();
    for (let round = 0; round < 2; round++) {
      const result = await deliver(db, env);
      // Stop on rate limiting; leave the pending row for scheduled retry.
      if (result.pending || !(result.sent || result.review)) break;
    }
  }).catch(() => { console.info('Email queue delivery deferred to scheduled retry.'); });
  context.waitUntil(task);
  return true;
}
