import {getStore} from '@netlify/blobs';

// Once a day, clears portal records that have run their course so the store, and every
// job that reads it, stays small. It never touches members, agreements, files or settings.
const DAY=86400000,MAIL_LOG_DAYS=90;
const published=context=>context?.deploy?.published!==false;

// Each rule says whether a key, or its stored value, is finished with.
// windowMs rules read the time window from the end of the key, so no read is needed.
const rules=[
 {prefix:'sessions/',done:(value,now)=>!value||value.expires<now},
 {prefix:'resets/',done:(value,now)=>!value||value.expires<now},
 {prefix:'call-sheet-links/',done:(value,now)=>!value||value.expires<now},
 {prefix:'login-ip/',windowMs:600000},
 {prefix:'recovery-ip/',windowMs:900000},
 {prefix:'attempts/',windowMs:600000},
 {prefix:'recovery-limit/',windowMs:900000},
 {prefix:'mail-log/',done:(value,now)=>!value||value.updated<now-MAIL_LOG_DAYS*DAY}
];

export async function cleanUp(store,{now=Date.now(),deadline=now+22000,limit=1500}={}){
 let removed=0;
 for(const rule of rules){
  for await(const page of store.list({prefix:rule.prefix,paginate:true})){
   for(const {key} of page.blobs){
    if(removed>=limit||Date.now()>deadline)return removed;
    let finished;
    if(rule.windowMs){
     const window=Number(key.split('/').pop());
     finished=Number.isFinite(window)&&window<Math.floor(now/rule.windowMs)-1;
    }else finished=rule.done(await store.get(key,{type:'json'}),now);
    if(finished){await store.delete(key);removed++;}
   }
  }
 }
 return removed;
}

export default async function run(req,context){
 if(process.env.NETLIFY_DEV==='true'||(process.env.CONTEXT&&process.env.CONTEXT!=='production')||!published(context))return;
 await cleanUp(getStore({name:'hmf-members-v1',consistency:'strong'}));
}
export const config={schedule:'@daily'};
