import { databaseStore } from '../../server/checkout/database.mjs';
import buildContext from '../../server/checkout/build-context.mjs';
import { getDatabase } from '@netlify/database';
import { CheckoutError, fail, policyFromEnv, quote } from '../../server/checkout/core.mjs';
import { createOrder } from '../../server/checkout/service.mjs';
import { gateway, verifyMerchant } from '../../server/checkout/gateway.mjs';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export default async request => {
  try {
    const env = { ...process.env, ...buildContext };
    const policy = policyFromEnv(env);
    const origin = policy.mode === 'production' ? 'https://crossbellvending.com' : new URL(env.DEPLOY_PRIME_URL).origin;
    const openStore = () => databaseStore(getDatabase(), policy, policy.mode === 'production' ? 'production' : `sandbox-${env.REVIEW_ID || env.DEPLOY_ID}`);
    const sandboxReady=async()=>{
      if(env.CONTEXT!=='deploy-preview'||policy.mode!=='sandbox')return false;
      const {rows}=await getDatabase().pool.query('SELECT result FROM checkout_validation_runs WHERE deploy_id=$1',[`payment-${env.DEPLOY_ID}`]);
      return rows[0]?.result?.status==='passed'&&rows[0]?.result?.webhookDeliveryVerified===true;
    };
    const paymentsReady=async()=>{
      if(policy.mode!=='production')return sandboxReady();
      if(env.CONTEXT!=='production'||env.CHECKOUT_PAYMENTS_ENABLED!=='true')return false;
      try{await verifyMerchant(env);return true;}catch{return false;}
    };
    const url = new URL(request.url);
    if (request.method === 'GET' && url.searchParams.get('action') === 'config') {
      const store = openStore();
      await store.expireReservations();
      return json({ mode: policy.mode || 'sandbox', policy, available: await store.availability(),paymentsEnabled:await paymentsReady() });
    }
    if (request.method === 'GET' && url.searchParams.get('action') === 'status') {
      const id = url.searchParams.get('id');
      if (!/^[a-f\d]{20}$/.test(id || '')) fail('Order not found.', 404);
      const store = openStore();
      let order = await store.get(`orders/${id}`, { type: 'json' });
      if (!order || request.headers.get('Authorization') !== `Bearer ${order.accessToken}`) fail('Order not found.', 404);
      await store.expireReservations();
      order = await store.get(`orders/${id}`, { type: 'json' });
      const {rows}=await getDatabase().pool.query('SELECT fulfillment_status,reversal_id FROM checkout_operations WHERE scope=$1 AND order_key=$2',[policy.mode==='production'?'production':`sandbox-${env.REVIEW_ID||env.DEPLOY_ID}`,`orders/${id}`]);
      return json({ orderId: id, status: rows[0]?.reversal_id?'reversed':order.status, totalCents: order.quote.totalCents, taxCents: order.quote.taxCents, fulfillment: order.quote.fulfillment, pickupDetails: order.quote.pickupDetails, pickupInstructions: policy.pickupInstructions });
    }
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    if (request.headers.get('Origin') !== origin) fail('Invalid checkout origin.', 403);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) fail('JSON is required.', 415);
    const raw = await request.text();
    if (raw.length > 12000) fail('Request too large.', 413);
    let input; try { input = JSON.parse(raw); } catch { fail('Invalid JSON.'); }
    if (input.action === 'quote') return json(quote(input, policy));
    if (input.action !== 'create') fail('Unknown checkout action.');
    // Production requires an explicit enable flag and a verified live USD merchant.
    if(!await paymentsReady())fail('Checkout payments are paused pending verification.',503);
    const store = openStore();
    await store.expireReservations();
    const session = await createOrder(input, request.headers.get('Idempotency-Key'), policy, store, (name, payload) => gateway(name, payload, env), origin);
    return json(session);
  } catch (error) {
    return json({ error: error instanceof CheckoutError ? error.message : 'Checkout is temporarily unavailable.' }, error instanceof CheckoutError ? error.status : 503);
  }
};
export const config = { path: '/api/checkout' };
