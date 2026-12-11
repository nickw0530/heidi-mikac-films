import {createHash,randomBytes} from 'node:crypto';

// Call sheets are production PDFs with a shoot date. Each recipient's email carries a private
// link that opens the newest revision for that day without signing in, until a week after it.
export const CALL_SHEET_LINK_DAYS=7;
const DAY=86400000;
const digest=value=>createHash('sha256').update(value).digest('hex');
export const callSheetLinkKey=token=>'call-sheet-links/'+digest(token);
export const callSheetOpenPrefix=(production,id)=>'call-sheet-opens/'+production+'/'+id+'/';
export const isCallSheet=resource=>resource?.kind==='callsheet';
export const callSheetMovedKey=(production,id)=>'call-sheet-moved/'+production+'/'+id;

export function validShootDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const date=new Date(value+'T12:00:00Z');
 return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value;
}
export function shootDateLabel(value,style='long'){
 return new Date(value+'T12:00:00Z').toLocaleDateString('en-US',{weekday:style,month:style,day:'numeric',timeZone:'UTC'});
}
// A call sheet covers one shoot day, or a range when it has a later end date.
export const MAX_CALL_SHEET_DAYS=31;
export function validShootRange(shootDate,endDate){
 if(!validShootDate(shootDate))return false;
 if(!endDate)return true;
 if(!validShootDate(endDate)||endDate<=shootDate)return false;
 return (Date.parse(endDate)-Date.parse(shootDate))/DAY<MAX_CALL_SHEET_DAYS;
}
export const shootRangeLabel=(shootDate,endDate,style='long')=>shootDateLabel(shootDate,style)+(endDate?' to '+shootDateLabel(endDate,style):'');
export function callSheetTitle(shootDate,revision=1,endDate=''){
 return 'Call sheet · '+shootRangeLabel(shootDate,endDate)+(revision>1?' · Revision '+revision:'');
}
// The link stops working a week after the last shoot day ends in Indiana (UTC-5 is the later of its offsets).
export const callSheetLinkExpiry=(shootDate,endDate='')=>Date.parse((endDate||shootDate)+'T23:59:59-05:00')+CALL_SHEET_LINK_DAYS*DAY;

export async function createCallSheetLink(rawStore,{origin,production,resource,member,shootDate,endDate}){
 const token=randomBytes(32).toString('hex');
 await rawStore.setJSON(callSheetLinkKey(token),{production,resource,member,expires:callSheetLinkExpiry(shootDate,endDate),created:Date.now()});
 return origin+'/call-sheet/'+token;
}

export function callSheetEmail({film,shootDate,endDate,revision,note,link}){
 const day=shootRangeLabel(shootDate,endDate);
 const subject='Call sheet · '+shootRangeLabel(shootDate,endDate,'short')+(revision>1?' · Revision '+revision:'')+' · '+film;
 const text=[
  revision>1?'Revision '+revision+' of the '+film+' call sheet for '+day+' is ready. It replaces the earlier version.':'Your '+film+' call sheet for '+day+' is ready.',
  note,
  link,
  'This link opens the newest version of this call sheet, no sign-in needed. It’s also on your Film Portal home page.'
 ].filter(Boolean).join('\n\n');
 return {subject,text};
}

// Sent to the same people when production edits the note after posting.
export function callSheetNoteEmail({film,shootDate,endDate,revision,note,link}){
 const day=shootRangeLabel(shootDate,endDate);
 const subject='Updated note · Call sheet · '+shootRangeLabel(shootDate,endDate,'short')+(revision>1?' · Revision '+revision:'')+' · '+film;
 const text=[
  note?'Production updated the note on your '+film+' call sheet for '+day+':':'Production removed the note from your '+film+' call sheet for '+day+'. The call sheet itself hasn’t changed.',
  note,
  link,
  'This link opens the newest version of this call sheet, no sign-in needed. It’s also on your Film Portal home page.'
 ].filter(Boolean).join('\n\n');
 return {subject,text};
}

// Opening the email link or downloading it in the portal counts as seen.
export async function recordCallSheetOpen(rawStore,production,id,member){
 const key=callSheetOpenPrefix(production,id)+member;
 const previous=await rawStore.get(key,{type:'json'});
 const now=Date.now();
 await rawStore.setJSON(key,{first:previous?.first||now,last:now,count:(previous?.count||0)+1});
}
export async function callSheetOpens(rawStore,production,id){
 const prefix=callSheetOpenPrefix(production,id),opened={};
 for(const {key} of (await rawStore.list({prefix})).blobs){
  const record=await rawStore.get(key,{type:'json'});
  if(record)opened[key.slice(prefix.length)]=record.first;
 }
 return opened;
}
export async function clearCallSheetOpens(rawStore,production,id){
 const prefix=callSheetOpenPrefix(production,id);
 await Promise.all((await rawStore.list({prefix})).blobs.map(({key})=>rawStore.delete(key)));
}

const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
// A link that can't open the file explains why in the site's own look instead of an error.
export function callSheetNotice(heading,text,status=404,portal='https://heidimikacfilms.com/members/'){
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>'+escapeHtml(heading)+' · Heidi Mikac Films</title></head>'+
  '<body style="margin:0;min-height:100vh;background:#15161a;color:#f3ede6;font-family:Georgia,\'Times New Roman\',serif;display:flex;align-items:center;justify-content:center">'+
  '<main style="max-width:460px;padding:40px 24px;text-align:center"><p style="font-family:Arial,sans-serif;letter-spacing:.2em;font-size:12px;color:#c99aa3">HEIDI MIKAC FILMS · CALL SHEET</p>'+
  '<h1 style="font-weight:normal;font-size:28px;line-height:1.3">'+escapeHtml(heading)+'</h1><p style="font-family:Arial,sans-serif;line-height:1.6;color:#d6cdc4">'+escapeHtml(text)+'</p>'+
  '<p><a href="'+escapeHtml(portal)+'" style="display:inline-block;background:#803d48;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold">Open your Film Portal</a></p></main></body></html>';
 return new Response(html,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Robots-Tag':'noindex','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
}
