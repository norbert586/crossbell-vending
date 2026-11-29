import {createHash} from 'node:crypto';
import {orderEmail} from './email-config.mjs';

const money=cents=>`$${(cents/100).toFixed(2)}`;
export function confirmation(order,audience){
 const q=order.quote;
 return {subject:`Crossbell Vending · ${audience==='internal'?'New paid order':'Order confirmed'} · ${order.id}`,text:[`Order ${order.id} · Payment confirmed`,...q.items.map(i=>`${i.quantity} × ${i.name} — ${money(i.totalCents)}`),`Subtotal: ${money(q.subtotalCents)}`,`Tax: ${money(q.taxCents)}`,`Shipping: ${money(q.shippingCents)}`,`Total: ${money(q.totalCents)}`,`Fulfillment: ${q.pickupDetails?.name||q.fulfillment}`,`Contact ${orderEmail.replyTo} to coordinate pickup.`].join('\n')};
}

export async function sendEmail(env,message,id,fetcher=fetch){
 if(!env.RESEND_API_KEY)throw new Error('Email provider not configured');
 const r=await fetcher('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':createHash('sha256').update(id).digest('hex')},body:JSON.stringify({from:`Crossbell Vending <${orderEmail.from}>`,to:[message.recipient],reply_to:orderEmail.replyTo,subject:message.subject,text:message.text}),signal:AbortSignal.timeout(8000)});
 if(r.ok){const data=await r.json();return typeof data.id==='string'&&data.id?'sent':'review';}
 // A rate-limit rejection is safe to retry; ambiguous outcomes require review.
 return r.status===429?'pending':'review';
}

// Claim before contacting provider. A crash leaves a visible sending record for staff review.
// Never automatically replay an ambiguous delivery or send historical sandbox messages.
export async function deliverQueued(db,env){
 if(env.CONTEXT!=='production'||env.EMAIL_DELIVERY_ENABLED!=='true'||!env.RESEND_API_KEY)return {enabled:false};
 const scope='production',counts={sent:0,pending:0,review:0};
 for(const table of ['checkout_email_outbox','checkout_admin_events']){
  const kind=table==='checkout_admin_events';
  const keys=kind?'scope,order_key,kind,audience':'scope,order_key,audience';
  const join=keys.split(',').map(k=>`q.${k}=p.${k}`).join(' AND ');
  const {rows}=await db.pool.query(`WITH p AS (SELECT ${keys} FROM ${table} WHERE scope=$1 AND status='pending' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE ${table} q SET status='sending' FROM p WHERE ${join} RETURNING q.*`,[scope]);
  for(const row of rows){
   let status='review';
   try{
    let message;
    if(kind)message=row.payload;
    else {const {rows:[o]}=await db.pool.query('SELECT data FROM checkout_orders WHERE scope=$1 AND order_key=$2',[scope,row.order_key]);if(o?.data?.status==='paid')message={...confirmation(o.data,row.audience),recipient:row.recipient};}
    if(message?.recipient&&message.subject&&message.text)status=await sendEmail(env,message,JSON.stringify([scope,table,row.order_key,row.kind||'confirmation',row.audience]));
   }catch{ /* Do not log or retry ambiguous provider responses. */ }
   await db.pool.query(`UPDATE ${table} SET status=$4 WHERE scope=$1 AND order_key=$2 AND audience=$3 AND status='sending'${kind?' AND kind=$5':''}`,kind?[scope,row.order_key,row.audience,status,row.kind]:[scope,row.order_key,row.audience,status]);
   counts[status]++;
  }
 }
 return {enabled:true,...counts};
}
