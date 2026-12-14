import test from 'node:test';
import assert from 'node:assert/strict';
import {triggerEmailDelivery} from '../server/checkout/email-trigger.mjs';
const enabled={CONTEXT:'production',EMAIL_DELIVERY_ENABLED:'true',RESEND_API_KEY:'test'};
test('disabled, preview and missing waitUntil do not open database',()=>{
  for(const [ctx,env] of [[{waitUntil(){throw Error('unexpected');}},{...enabled,CONTEXT:'deploy-preview'}],[{},enabled],[{waitUntil(){throw Error('unexpected');}},{...enabled,EMAIL_DELIVERY_ENABLED:'false'}],[{waitUntil(){throw Error('unexpected');}},{...enabled,RESEND_API_KEY:''}]])
    assert.equal(triggerEmailDelivery(ctx,()=>{throw Error('unexpected');},env),false);
});
test('event drains two confirmation rows with bounded rounds',async()=>{
  let task,opens=0,calls=0;
  assert.equal(triggerEmailDelivery({waitUntil(p){task=p;}},()=>{opens++;return 'db';},enabled,async(db,env)=>{
    assert.equal(db,'db');assert.equal(env,enabled);calls++;return {sent:1,pending:0,review:0};
  }),true);
  await task;assert.equal(opens,1);assert.equal(calls,2);
});
test('empty or rate-limited queue stops without immediate retry',async()=>{
  for(const result of [{sent:0,pending:0,review:0},{sent:1,pending:1,review:0}]){
    let task,calls=0;triggerEmailDelivery({waitUntil(p){task=p;}},()=>({}),enabled,async()=>{calls++;return result;});
    await task;assert.equal(calls,1);
  }
});
test('provider failure does not reject the deferred task',async()=>{
  let task;triggerEmailDelivery({waitUntil(p){task=p;}},()=>{throw Error('unavailable');},enabled);
  await task;
});
