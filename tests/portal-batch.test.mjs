import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deliver,enqueue,recentMailLog,PENDING_MAIL_KEY,RECENT_MAIL_KEY,SENDING_KEY} from '../netlify/lib/mail.mjs';
import {adminActions} from '../netlify/lib/admin-actions.mjs';
import {currentAgreementKey} from '../netlify/lib/agreement-cycle.mjs';
import {cleanUp} from '../netlify/functions/portal-cleanup.mjs';

// Isolated storage and a mocked email provider: nothing here sends email.
function fixture(){
 const data=new Map();let revision=0;
 return {data,
  async get(k){return structuredClone(data.get(k)?.value??null);},
  async getMetadata(k){const r=data.get(k);return r?{etag:r.etag,metadata:{}}:null;},
  async getWithMetadata(k){const r=data.get(k);return r?{data:structuredClone(r.value),etag:r.etag}:null;},
  async setJSON(k,v,options={}){const old=data.get(k);if(options.onlyIfNew&&old||options.onlyIfMatch&&old?.etag!==options.onlyIfMatch)return {modified:false};data.set(k,{value:structuredClone(v),etag:String(++revision)});return {modified:true};},
  async delete(k){data.delete(k);},
  list({prefix,paginate}){const page={blobs:[...data.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))};return paginate?(async function*(){yield page;})():Promise.resolve(page);}
 };
}
const member={id:'m1',name:'Ada',email:'ada@example.invalid',productions:{'written-in-the-dark':{}}};
async function withProvider(respond,run){
 const original=globalThis.fetch,calls=[];
 process.env.RESEND_API_KEY='test-only';process.env.HMF_MAIL_FROM='Test <test@example.invalid>';
 globalThis.fetch=async(url,options={})=>{calls.push({url:String(url),method:options.method||'GET'});return respond(String(url),options);};
 try{await run(calls);}finally{globalThis.fetch=original;delete process.env.RESEND_API_KEY;delete process.env.HMF_MAIL_FROM;}
}

test('a replaced call sheet is not emailed; the newer revision is',async()=>{
 const store=fixture();
 await store.setJSON('members/m1',member);
 await store.setJSON('resources/old',{id:'old',kind:'callsheet',type:'PDF',audience:null,supersededBy:'new'});
 await store.setJSON('resources/new',{id:'new',kind:'callsheet',type:'PDF',audience:null});
 await enqueue(store,member,'old','Call sheet · old','x',0,{resourceKey:'resources/old',production:'written-in-the-dark'});
 await enqueue(store,member,'new','Call sheet · new','y',0,{resourceKey:'resources/new',production:'written-in-the-dark'});
 await withProvider(()=>Response.json({id:'sent-1'}),async calls=>{
  await deliver(store);
  assert.deepEqual(calls.filter(c=>c.method==='POST').length,1,'Only the newest revision goes out.');
 });
 const logs=[...store.data].filter(([k])=>k.startsWith('mail-log/')).map(([,r])=>r.value.status).sort();
 assert.deepEqual(logs,['Accepted by email provider','Not sent — replaced by a newer revision']);
});

test('a rejected sending key pauses the queue instead of failing every email',async()=>{
 const store=fixture();
 await store.setJSON('members/m1',member);
 for(const n of [1,2,3])await enqueue(store,member,'note-'+n,'Hello '+n,'text');
 await withProvider(()=>new Response('nope',{status:401}),async calls=>{
  await deliver(store);
  assert.equal(calls.filter(c=>c.method==='POST').length,1,'It stops after the first refusal.');
  assert.equal([...store.data.keys()].filter(k=>k.startsWith('failed-mail/')).length,0);
  assert.equal([...store.data.keys()].filter(k=>k.startsWith('outbox/')).length,3,'Every email is still waiting.');
  assert.equal((await store.get(SENDING_KEY)).blocked,true);
  await deliver(store);
  assert.equal(calls.filter(c=>c.method==='POST').length,1,'While paused, nothing is tried again.');
 });
});

test('delivery checks read only emails still waiting, and the admin list reads only recent ones',async()=>{
 const store=fixture();
 await store.setJSON('members/m1',member);
 for(let n=0;n<40;n++)await store.setJSON('mail-log/old-'+n,{to:'x',subject:'Old '+n,status:'delivered',updated:Date.now()-n*1000});
 await enqueue(store,member,'fresh','Fresh','text');
 await withProvider(url=>url.endsWith('/emails')?Response.json({id:'provider-1'}):Response.json({last_event:'delivered'}),async calls=>{
  await deliver(store);
  assert.deepEqual(await store.get(PENDING_MAIL_KEY),[],'Delivered, so nothing is left to watch.');
  assert.equal(calls.filter(c=>c.method==='GET').length,1,'Only the new email was checked.');
 });
 assert.equal((await store.get(RECENT_MAIL_KEY)).length,1);
 assert.deepEqual((await recentMailLog(store)).map(row=>row.subject),['Fresh']);
});

test('the signing sweep leaves ended requests alone',async()=>{
 const store=fixture(),production='written-in-the-dark';
 await store.setJSON('members/a',{id:'a',name:'Ada',email:'a@example.invalid',productions:{[production]:{role:'Actor'}}});
 await store.setJSON(currentAgreementKey(production,'a'),{id:'doc-a',status:'Waiting on actor',providerStatus:'declined',checkedAt:0});
 process.env.SIGNWELL_API_KEY='mock';
 const original=globalThis.fetch;let asked=0;
 globalThis.fetch=async()=>{asked++;return Response.json({status:'sent'});};
 try{await adminActions(store,production,{refresh:true});assert.equal(asked,0);}
 finally{globalThis.fetch=original;delete process.env.SIGNWELL_API_KEY;}
});

test('the daily cleanup removes only finished records',async()=>{
 const store=fixture(),now=Date.UTC(2027,0,1),minute=60000;
 await store.setJSON('sessions/a',{id:'x',expires:now-1});
 await store.setJSON('sessions/b',{id:'y',expires:now+minute});
 await store.setJSON('call-sheet-links/a',{expires:now-1});
 await store.setJSON('call-sheet-links/b',{expires:now+minute});
 await store.setJSON('attempts/h/'+(Math.floor(now/600000)-5),3);
 await store.setJSON('attempts/h/'+Math.floor(now/600000),3);
 await store.setJSON('mail-log/old',{updated:now-100*86400000});
 await store.setJSON('mail-log/new',{updated:now-86400000});
 await store.setJSON('members/m1',member);
 assert.equal(await cleanUp(store,{now,deadline:Date.now()+60000}),4);
 assert.deepEqual([...store.data.keys()].sort(),['attempts/h/'+Math.floor(now/600000),'call-sheet-links/b','mail-log/new','members/m1','sessions/b']);
});
