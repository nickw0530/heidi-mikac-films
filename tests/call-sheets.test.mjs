import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {emailHtml} from '../netlify/lib/mail.mjs';
import {callSheetLinkKey,validShootDate,callSheetLinkExpiry} from '../netlify/lib/call-sheets.mjs';
import {currentCallSheets,memberCallSheetCard,adminCallSheets} from '../members/call-sheets.mjs';

// Exercise the real portal routes with isolated storage. No email is sent: enqueue is recorded.
const portalFile=new URL('../netlify/functions/portal.mjs',import.meta.url);
let source=await readFile(portalFile,'utf8');
for(const [before,after] of [
 ["import {begin as beginCalendar,events as calendarEvents} from './calendar-callback.mjs';",'const beginCalendar=()=>{},calendarEvents=()=>{};'],
 ["import sharp from 'sharp';",'const sharp=()=>{throw Error("No images in this test.");};'],
 ["import { getStore } from '@netlify/blobs';",'const getStore=()=>globalThis.__callSheetFixture.store;'],
 ["import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';",'const PDFDocument={},StandardFonts={},rgb=()=>{};'],
 ["import {enqueue, mailReady, portalUrl} from '../lib/mail.mjs';",'const enqueue=async(...args)=>{globalThis.__callSheetFixture.mail.push(args);},mailReady=()=>true,portalUrl="https://heidimikacfilms.com/members/";']
]){assert.ok(source.includes(before),'Route mock must match the current implementation.');source=source.replace(before,after);}
source=source.replace(/from (['"])(\.\.?\/[^'"]+)\1/g,(_match,_quote,path)=>'from '+JSON.stringify(new URL(path,portalFile).href));
const {default:handle}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));

const dark='written-in-the-dark',lies='wherein-lies-continue';
const actor='00000000-0000-4000-8000-000000000061',crew='00000000-0000-4000-8000-000000000062',noEmail='00000000-0000-4000-8000-000000000063';
const tokens={Nick:'d'.repeat(64),actor:'e'.repeat(64),crew:'f'.repeat(64)};
const digest=value=>createHash('sha256').update(value).digest('hex');
const pdf=text=>new Blob(['%PDF-1.7\n'+text+'\n%%EOF']);
const clone=value=>value===undefined?undefined:structuredClone(value);
process.env.HMF_NICK_LOGIN_SHA256='test-sheets-nick';

async function fixture(){
 const records=new Map();let revision=0;
 const store={records,
  async get(key,options){const r=records.get(key);if(!r)return null;return options?.type==='arrayBuffer'&&Buffer.isBuffer(r.value)?r.value.buffer.slice(r.value.byteOffset,r.value.byteOffset+r.value.length):clone(r.value);},
  async getMetadata(key){const r=records.get(key);return r?{etag:r.etag,metadata:clone(r.metadata)}:null;},
  async getWithMetadata(key,options){const r=records.get(key);return r?{data:await this.get(key,options),etag:r.etag,metadata:clone(r.metadata)}:null;},
  async set(key,value,options={}){const old=records.get(key);if(options.onlyIfNew&&old||options.onlyIfMatch&&old?.etag!==options.onlyIfMatch)return {modified:false};records.set(key,{value:Buffer.isBuffer(value)?Buffer.from(value):clone(value),metadata:clone(options.metadata)||{},etag:String(++revision)});return {modified:true};},
  async setJSON(key,value,options){return this.set(key,value,options);},
  async delete(key){records.delete(key);},
  list({prefix,paginate}){const page={blobs:[...records.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key}))};return paginate?(async function*(){yield page;})():Promise.resolve(page);}
 };
 const context={store,mail:[]};
 globalThis.__callSheetFixture=context;
 await store.setJSON('sessions/'+digest(tokens.Nick),{id:'Nick',admin:true,adminDigest:'test-sheets-nick',expires:Date.now()+3600000});
 await store.setJSON('sessions/'+digest(tokens.actor),{id:actor,admin:false,expires:Date.now()+3600000});
 await store.setJSON('sessions/'+digest(tokens.crew),{id:crew,admin:false,expires:Date.now()+3600000});
 await store.setJSON('members/'+actor,{id:actor,name:'Ada Actor',email:'ada@example.invalid',productions:{[dark]:{role:'Actor'},[lies]:{role:'Actor'}}});
 await store.setJSON('members/'+crew,{id:crew,name:'Cam Crew',email:'cam@example.invalid',productions:{[dark]:{role:'Gaffer'}}});
 await store.setJSON('members/'+noEmail,{id:noEmail,name:'Nora Pending',productions:{[dark]:{role:'Extra'}}});
 return context;
}
const browser={'sec-fetch-mode':'navigate','sec-fetch-dest':'document'};
async function call(action,{body,who='Nick',production=dark,params={},host='heidimikacfilms.com',extra={}}={}){
 const url=new URL('https://'+host+'/.netlify/functions/portal');url.search=new URLSearchParams({action,production,...params});
 const raw=body instanceof Blob;
 const response=await handle(new Request(url,{method:body===undefined?'GET':'POST',headers:{...extra,origin:url.origin,...(raw?{}:{'content-type':'application/json'}),...(who?{cookie:'__Host-hmf='+tokens[who]}:{})},body:body===undefined||raw?body:JSON.stringify(body)}));
 const type=response.headers.get('content-type')||'';
 const data=type.includes('application/json')?await response.json():type.includes('text/html')?await response.text():Buffer.from(await response.arrayBuffer());
 return {status:response.status,response,data};
}
const post=(params,body=pdf('Call sheet'),options={})=>call('callSheet',{body,params,...options});
const linkToken=args=>args[4].match(/https:\/\/heidimikacfilms\.com\/call-sheet\/([a-f0-9]{64})/)[1];
const openLink=(token,options={})=>call('callSheet',{who:null,params:{t:token},extra:browser,...options});

test('posting a call sheet emails everyone on the production a private link, and nobody else',async()=>{
 const context=await fixture();
 const result=await post({shootDate:'2027-01-09',text:'Park behind the barn.',audience:'all'});
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(result.data.revision,1);assert.equal(result.data.notified,2,'The person with no email address is skipped.');
 assert.deepEqual(context.mail.map(args=>args[1].id).sort(),[actor,crew].sort());
 const [,member,event,subject,text,,options]=context.mail[0];
 assert.equal(subject,'Call sheet · Sat, Jan 9 · Written in the Dark');
 assert.ok(text.startsWith('Your Written in the Dark call sheet for Saturday, January 9 is ready.\n\nPark behind the barn.\n\nhttps://heidimikacfilms.com/call-sheet/'),text);
 assert.deepEqual(options,{resourceKey:'resources/'+event,production:dark},'No attachment, so it goes out in the fast email lane.');
 assert.ok(emailHtml({id:member.id,text}).includes('>Open call sheet</a>'),'The email shows an Open call sheet button.');
 const sheet=await context.store.get('resources/'+event);
 assert.equal(sheet.kind,'callsheet');assert.equal(sheet.title,'Call sheet · Saturday, January 9');assert.equal(sheet.audience,null);
 assert.deepEqual(sheet.recipients.sort(),[actor,crew].sort());
 const link=await context.store.get(callSheetLinkKey(linkToken(context.mail[0])));
 assert.equal(link.member,member.id);assert.equal(link.expires,callSheetLinkExpiry('2027-01-09'));
 assert.ok(![...context.store.records.keys()].some(key=>key.includes(linkToken(context.mail[0]))),'Only a hash of the link is stored.');
});

test('the link opens the PDF without signing in, counts as opened, and the admin sees who opened it',async()=>{
 const context=await fixture();
 await post({shootDate:'2027-01-09',audience:'all'},pdf('Day one'));
 const mine=context.mail.find(args=>args[1].id===actor);
 const scanned=await openLink(linkToken(mine),{extra:{}});
 assert.equal(scanned.status,200,'A mail link scanner still gets the file…');
 assert.deepEqual((await call('home')).data.resources.find(r=>r.kind==='callsheet').opened,{},'…but it does not count as opened.');
 const opened=await openLink(linkToken(mine));
 assert.equal(opened.status,200);assert.equal(opened.response.headers.get('content-type'),'application/pdf');
 assert.ok(opened.response.headers.get('content-disposition').startsWith('inline; filename="Call sheet - Saturday, January 9.pdf"'));
 assert.ok(opened.data.toString().includes('Day one'));
 const home=await call('home');
 const sheet=home.data.resources.find(r=>r.kind==='callsheet');
 assert.deepEqual(Object.keys(sheet.opened),[actor]);
 const board=adminCallSheets(home.data,{escape:String,url:(a,id)=>'?'+a+'='+id,form:()=>'',today:'2027-01-01'});
 assert.ok(board.includes('<b>2</b> emailed')&&board.includes('<b>1</b> opened')&&board.includes('Opened:</strong> Ada Actor')&&board.includes('Not yet:</strong> Cam Crew'),board);
 const member=await call('home',{who:'crew'});
 assert.equal(member.data.resources.find(r=>r.kind==='callsheet').recipients,undefined,'Members never see who else got it.');
 const downloaded=await call('resource',{who:'crew',params:{id:sheet.id}});
 assert.equal(downloaded.status,200);
 assert.ok((await call('home')).data.resources.find(r=>r.kind==='callsheet').opened[crew],'Opening it in the portal counts too.');
});

test('a new upload for the same day is the next revision, and old links open the newest one',async()=>{
 const context=await fixture();
 await post({shootDate:'2027-01-09',audience:'all'},pdf('Rev one'));
 const first=linkToken(context.mail.find(args=>args[1].id===actor));
 const second=await post({shootDate:'2027-01-09',audience:'all'},pdf('Rev two'));
 assert.equal(second.data.revision,2);
 const last=context.mail.at(-1);
 assert.ok(last[3].includes('Revision 2'));assert.ok(last[4].startsWith('Revision 2 of the Written in the Dark call sheet for Saturday, January 9 is ready. It replaces the earlier version.'));
 assert.ok((await openLink(first)).data.toString().includes('Rev two'),'The first email’s link now opens revision 2.');
 const sheets=(await call('home',{who:'actor'})).data.resources.filter(r=>r.kind==='callsheet');
 const {upcoming}=currentCallSheets(sheets,'2027-01-01');
 assert.equal(upcoming.length,1);assert.equal(upcoming[0].revision,2);
 const card=memberCallSheetCard(sheets,{escape:String,url:(a,id)=>'?'+a+'='+id,today:'2027-01-01'});
 assert.ok(card.includes('Saturday, January 9')&&card.includes('Revision 2')&&card.includes('Open call sheet'),card);
 // Taking revision 2 down puts revision 1 back in front.
 const removed=await call('removeResource',{body:{},params:{id:second.data.id}});
 assert.equal(removed.status,200);
 assert.ok((await openLink(first)).data.toString().includes('Rev one'));
 assert.equal((await context.store.get('resources/'+(await call('home')).data.resources.find(r=>r.kind==='callsheet').id)).supersededBy,undefined);
});

test('links stop at the right moments and explain why',async()=>{
 const context=await fixture();
 await post({shootDate:'2027-01-09',audience:'selected',recipient:actor});
 assert.equal(context.mail.length,1,'Only the selected person is emailed.');
 const token=linkToken(context.mail[0]);
 const bad=await openLink('0'.repeat(64));assert.equal(bad.status,404);assert.ok(bad.data.includes('isn’t valid'));
 assert.equal((await openLink('not-a-token')).status,404);
 const key=callSheetLinkKey(token),record=await context.store.get(key);
 await context.store.setJSON(key,{...record,expires:Date.now()-1});
 const expired=await openLink(token);assert.equal(expired.status,410);assert.ok(expired.data.includes('expired'));
 await context.store.setJSON(key,record);
 await context.store.setJSON('members/'+actor,{...await context.store.get('members/'+actor),revoked:true});
 assert.equal((await openLink(token)).status,403,'Revoked access closes the link.');
 await context.store.setJSON('members/'+actor,{...await context.store.get('members/'+actor),revoked:false});
 const id=(await call('home')).data.resources.find(r=>r.kind==='callsheet').id;
 await call('removeResource',{body:{},params:{id}});
 const gone=await openLink(token);assert.equal(gone.status,404);assert.ok(gone.data.includes('removed'));
});

test('only admins can post, the date and file are checked, and the other production stays separate',async()=>{
 const context=await fixture();
 assert.equal((await post({shootDate:'2027-01-09',audience:'all'},pdf('x'),{who:'actor'})).status,403);
 assert.equal((await post({shootDate:'2027-02-30',audience:'all'})).status,400);
 assert.equal((await post({shootDate:'2027-01-09',audience:'all'},new Blob(['not a pdf']))).status,400);
 assert.equal((await post({shootDate:'2027-01-09',audience:'all',text:'x'.repeat(1001)})).status,400);
 assert.equal(context.mail.length,0);
 const lies1=await post({shootDate:'2027-01-09',audience:'all'},pdf('Lies'),{production:lies});
 assert.equal(lies1.data.notified,1,'Only people on Wherein Lies Continue are emailed.');
 assert.equal(context.mail[0][1].id,actor);
 assert.equal((await post({shootDate:'2027-01-09',audience:'all'},pdf('Dark'))).data.revision,1,'Revisions count per production.');
 assert.ok((await openLink(linkToken(context.mail[0]))).data.toString().includes('Lies'));
});

test('a preview deploy never queues email and hands back its links for checking',async()=>{
 const context=await fixture();
 const result=await post({shootDate:'2027-01-09',audience:'all'},pdf('Preview'),{host:'deploy-preview-1--heidimikacfilms.netlify.app'});
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.equal(context.mail.length,0);
 assert.equal(result.data.previewLinks.length,2);
 assert.ok(result.data.previewLinks[0].link.startsWith('https://deploy-preview-1--heidimikacfilms.netlify.app/call-sheet/'));
});

test('the link works through the /call-sheet/ path the email uses',async()=>{
 const context=await fixture();
 await post({shootDate:'2027-01-09',audience:'selected',recipient:actor},pdf('By path'));
 const link=context.mail[0][4].match(/https:\/\/heidimikacfilms\.com\/call-sheet\/[a-f0-9]{64}/)[0];
 const response=await handle(new Request(link));
 assert.equal(response.status,200);
 assert.ok(Buffer.from(await response.arrayBuffer()).toString().includes('By path'));
 assert.equal((await handle(new Request('https://heidimikacfilms.com/call-sheet/'+'0'.repeat(64)))).status,404);
});

test('a call sheet can cover a range of shoot days',async()=>{
 const context=await fixture();
 const result=await post({shootDate:'2026-12-11',endDate:'2026-12-13',audience:'all'},pdf('Weekend'));
 assert.equal(result.status,200,JSON.stringify(result.data));
 const [,,event,subject,text]=context.mail[0];
 assert.equal(subject,'Call sheet · Fri, Dec 11 to Sun, Dec 13 · Written in the Dark');
 assert.ok(text.startsWith('Your Written in the Dark call sheet for Friday, December 11 to Sunday, December 13 is ready.'),text);
 const sheet=await context.store.get('resources/'+event);
 assert.equal(sheet.title,'Call sheet · Friday, December 11 to Sunday, December 13');assert.equal(sheet.endDate,'2026-12-13');
 assert.equal((await context.store.get(callSheetLinkKey(linkToken(context.mail[0])))).expires,callSheetLinkExpiry('2026-12-11','2026-12-13'));
 // The same range is the next revision, and an overlapping single day for the same people replaces it too.
 assert.equal((await post({shootDate:'2026-12-11',endDate:'2026-12-13',audience:'all'})).data.revision,2);
 const rangeSheets=(await call('home',{who:'actor'})).data.resources;
 const single=await post({shootDate:'2026-12-12',audience:'all'});assert.equal(single.data.revision,3);
 const afterSingle=(await call('home',{who:'actor'})).data.resources;
 assert.deepEqual(currentCallSheets(afterSingle,'2026-12-11').upcoming.map(r=>r.id),[single.data.id]);
 const sheets=rangeSheets;
 const card=memberCallSheetCard(sheets,{escape:String,url:(a,id)=>'?'+a+'='+id,today:'2026-12-13'});
 assert.ok(card.includes('NEXT SHOOT DAYS')&&card.includes('Friday, December 11 to Sunday, December 13'),'It stays the next call sheet through its last day.');
 assert.equal(currentCallSheets(sheets,'2026-12-14').upcoming.length,0);
 for(const endDate of ['2026-12-10','2026-12-11','2027-01-20','nope'])assert.equal((await post({shootDate:'2026-12-11',endDate,audience:'all'})).status,400,endDate);
});

test('editing the note saves it and emails the same people again',async()=>{
 const context=await fixture();
 const posted=await post({shootDate:'2026-12-11',endDate:'2026-12-13',audience:'selected',recipient:actor,text:'Call 7am.'});
 const id=posted.data.id;context.mail.length=0;
 const edited=await call('editCallSheetNote',{body:{id,text:'Call moved to 8am.'}});
 assert.equal(edited.status,200,JSON.stringify(edited.data));assert.equal(edited.data.notified,1);
 assert.equal(context.mail.length,1);
 const [,member,event,subject,text,,options]=context.mail[0];
 assert.equal(member.id,actor);assert.equal(event,id+'/note/'+(await context.store.get('resources/'+id)).noteUpdated,'A new email, not a repeat of the first.');
 assert.equal(subject,'Updated note · Call sheet · Fri, Dec 11 to Sun, Dec 13 · Written in the Dark');
 assert.ok(text.startsWith('Production updated the note on your Written in the Dark call sheet for Friday, December 11 to Sunday, December 13:\n\nCall moved to 8am.\n\nhttps://heidimikacfilms.com/call-sheet/'),text);
 assert.deepEqual(options,{resourceKey:'resources/'+id,production:dark});
 assert.ok((await openLink(linkToken(context.mail[0]))).data.toString().includes('Call sheet'));
 assert.equal((await context.store.get('resources/'+id)).text,'Call moved to 8am.');
 assert.equal((await call('editCallSheetNote',{body:{id,text:'Call moved to 8am.'}})).status,400,'An unchanged note sends nothing.');
 assert.equal((await call('editCallSheetNote',{body:{id,text:'x'},who:'actor'})).status,403);
 const cleared=await call('editCallSheetNote',{body:{id,text:''}});
 assert.equal(cleared.status,200);assert.equal((await context.store.get('resources/'+id)).text,undefined);
 assert.ok(context.mail.at(-1)[4].startsWith('Production removed the note'));
 const newer=await post({shootDate:'2026-12-11',endDate:'2026-12-13',audience:'all'});
 assert.equal((await call('editCallSheetNote',{body:{id,text:'Old one'}})).status,409,'Only the newest revision can be edited.');
 const card=adminCallSheets((await call('home')).data,{escape:String,url:(a,i)=>'?'+a+'='+i,form:(a,f,b,i)=>'<form data-action="'+a+'" data-id="'+i+'">'+f+b+'</form>',today:'2026-12-11'});
 assert.ok(card.includes('data-action="editCallSheetNote" data-id="'+newer.data.id+'"'));
});

test('separate groups keep separate sheets, and links follow removals and newer revisions',async()=>{
 const context=await fixture();
 const cast=await post({shootDate:'2026-12-12',audience:'selected',recipient:actor},pdf('Cast'));
 const crewSheet=await post({shootDate:'2026-12-12',audience:'selected',recipient:crew},pdf('Crew'));
 assert.equal(crewSheet.data.revision,1,'A crew-only sheet does not replace the cast-only one.');
 assert.equal((await context.store.get('resources/'+cast.data.id)).supersededBy,undefined);
 const castLink=linkToken(context.mail.find(args=>args[1].id===actor));
 // Revision 2 for everyone replaces both, since it covers both groups.
 const everyone=await post({shootDate:'2026-12-12',audience:'all'},pdf('Everyone'));
 assert.equal(everyone.data.revision,2);
 assert.ok((await openLink(castLink)).data.toString().includes('Everyone'));
 // Revision 3 leaves the actor out: their old link says so instead of showing an outdated sheet.
 const crewOnly=await post({shootDate:'2026-12-12',audience:'selected',recipient:crew},pdf('Crew only'));
 assert.equal((await context.store.get('resources/'+everyone.data.id)).supersededBy,undefined,'A narrower group does not replace a sheet for everyone.');
 // Removing revision 2 (for everyone) puts the sheets it replaced back, and its own links follow them.
 const everyoneLink=linkToken(context.mail.find(args=>args[1].id===actor&&args[2]===everyone.data.id));
 assert.equal((await call('removeResource',{body:{},params:{id:everyone.data.id}})).status,200);
 const back=await openLink(everyoneLink);
 assert.equal(back.status,200);assert.ok(back.data.toString().includes('Cast'),'The actor is sent to the revision before it.');
 // Revision numbers never repeat.
 assert.equal((await post({shootDate:'2026-12-12',audience:'all'},pdf('Again'))).data.revision,3);
 assert.ok(crewOnly.data.id);
});

test('an actor left off the newest revision is told, not shown the old one',async()=>{
 const context=await fixture();
 await post({shootDate:'2026-12-14',audience:'all'},pdf('Both'));
 const link=linkToken(context.mail.find(args=>args[1].id===actor));
 const sheets=(await call('home')).data.resources;
 // An admin narrows the newest revision by hand: the email link must not fall back to the old file.
 const original=sheets.find(r=>r.kind==='callsheet');
 const narrowed={...original,id:'00000000-0000-4000-8000-000000000099',audience:[crew],revision:2};
 await context.store.setJSON('resources/'+narrowed.id,narrowed);
 await context.store.set('files/'+narrowed.id,Buffer.from('%PDF-1.7\nNarrow\n%%EOF'));
 await context.store.setJSON('resources/'+original.id,{...(await context.store.get('resources/'+original.id)),supersededBy:narrowed.id});
 const result=await openLink(link);
 assert.equal(result.status,410);assert.ok(result.data.includes('was updated'));
});

test('shoot dates are real calendar days',()=>{
 assert.ok(validShootDate('2027-01-09'));
 for(const value of ['2027-1-9','2027-13-01','2027-02-29','',null,'2027-01-09T00:00'])assert.equal(validShootDate(value),false,String(value));
});
