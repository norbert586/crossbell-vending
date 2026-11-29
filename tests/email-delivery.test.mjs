import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmation,deliverQueued,sendEmail} from '../server/checkout/email-delivery.mjs';
test('preview and disabled production never access queue',async()=>{
 for(const env of [{CONTEXT:'deploy-preview',EMAIL_DELIVERY_ENABLED:'true',RESEND_API_KEY:'test'},{CONTEXT:'production',RESEND_API_KEY:'test'}])assert.deepEqual(await deliverQueued(null,env),{enabled:false});
});
test('provider uses fixed sender, stable idempotency and review for ambiguous failures',async()=>{
 const env={RESEND_API_KEY:'test'},message={recipient:'test@example.invalid',subject:'Test',text:'Test'};let key;
 for(const [code,expected] of [[200,'sent'],[429,'pending'],[503,'review']]){
  const result=await sendEmail(env,message,'test-order',async(url,options)=>{
   assert.equal(url,'https://api.resend.com/emails');assert.match(JSON.parse(options.body).from,/contact@crossbellvending\.com/);
   if(key)assert.equal(options.headers['Idempotency-Key'],key);key=options.headers['Idempotency-Key'];
   return new Response(JSON.stringify({id:'test'}),{status:code});
  });assert.equal(result,expected);
 }
});
test('confirmation uses recorded amounts',()=>{
 const m=confirmation({id:'test',quote:{items:[{quantity:1,name:'Pack',totalCents:1099}],subtotalCents:1099,taxCents:66,shippingCents:0,totalCents:1165,fulfillment:'pickup'}},'customer');assert.match(m.text,/Total: \$11\.65/);
});
