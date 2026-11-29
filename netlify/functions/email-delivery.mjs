import {getDatabase} from '@netlify/database';
import context from '../../server/checkout/build-context.mjs';
import {deliverQueued} from '../../server/checkout/email-delivery.mjs';
export default async()=>{
 const env={...process.env,...context};
 if(env.CONTEXT!=='production'||env.EMAIL_DELIVERY_ENABLED!=='true')return;
 await deliverQueued(getDatabase(),env);
};
export const config={schedule:'*/5 * * * *'};
