// Call sheets: the admin's per-production tab and the card on each member's home page.
// Rendering only; the portal passes in its own escape, url and form helpers.
export const isCallSheet=resource=>resource?.kind==='callsheet';
export const dayLabel=(date,style='long')=>new Date(date+'T12:00:00Z').toLocaleDateString('en-US',{weekday:style,month:style,day:'numeric',timeZone:'UTC'});
export const rangeLabel=(r,style='long')=>dayLabel(r.shootDate,style)+(r.endDate?' to '+dayLabel(r.endDate,style):'');
const lastDay=r=>r.endDate||r.shootDate;
const sameRange=(a,b)=>a.shootDate===b.shootDate&&(a.endDate||'')===(b.endDate||'');
export function localToday(now=new Date()){
 return now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
}
// The newest revision of each shoot day, soonest upcoming day first, then past days newest first.
export function currentCallSheets(resources,today=localToday()){
 const current=(resources||[]).filter(r=>isCallSheet(r)&&!r.supersededBy);
 const upcoming=current.filter(r=>lastDay(r)>=today).sort((a,b)=>a.shootDate.localeCompare(b.shootDate));
 const past=current.filter(r=>lastDay(r)<today).sort((a,b)=>b.shootDate.localeCompare(a.shootDate));
 return {upcoming,past};
}
const revisionLabel=r=>(r.revision||1)>1?'Revision '+r.revision:'Original';

export function memberCallSheetCard(resources,{escape,url,today}){
 const {upcoming,past}=currentCallSheets(resources,today);
 if(!upcoming.length&&!past.length)return '';
 const [next,...later]=upcoming;
 const row=r=>'<li><a href="'+escape(url('resource',r.id))+'" target="_blank" rel="noopener">'+escape(rangeLabel(r))+'</a><span>'+escape(revisionLabel(r))+'</span></li>';
 const highlight=next?'<div class="call-sheet-next"><small>'+(next.endDate?'NEXT SHOOT DAYS':'NEXT SHOOT DAY')+'</small><h3>'+escape(rangeLabel(next))+'</h3><p>'+escape(revisionLabel(next))+'</p>'+
  (next.text?'<p class="call-sheet-note">'+escape(next.text)+(next.noteUpdated?'<small class="call-sheet-updated">Updated '+escape(new Date(next.noteUpdated).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))+'</small>':'')+'</p>':'')+
  '<a class="call-sheet-open" href="'+escape(url('resource',next.id))+'" target="_blank" rel="noopener">Open call sheet</a></div>':'<p>No upcoming call sheets yet.</p>';
 const more=[...later,...past];
 return '<section class="member-panel call-sheets-member"><h2>Call sheets</h2>'+highlight+
  (more.length?'<details><summary>'+(later.length?'More call sheets':'Earlier call sheets')+' ('+more.length+')</summary><ul class="call-sheet-list">'+more.map(row).join('')+'</ul></details>':'')+'</section>';
}

const noteEditor=(r,{escape,form})=>'<details class="call-sheet-edit"><summary>'+(r.text?'Edit note':'Add a note')+'</summary>'+
 form('editCallSheetNote','<label>Note for cast and crew<textarea name="text" maxlength="1000" rows="3">'+escape(r.text||'')+'</textarea></label><p>Saving emails everyone on this call sheet again with the new note and their link.</p>','Save note and email everyone',r.id)+'</details>';
export function adminCallSheets(state,{escape,url,form,today}){
 const names=new Map((state.members||[]).map(m=>[m.id,m.name]));
 const sheets=(state.resources||[]).filter(isCallSheet);
 const {upcoming,past}=currentCallSheets(sheets,today);
 const card=r=>{
  const sent=r.recipients||[],opened=r.opened||{};
  const seen=sent.filter(id=>opened[id]),waiting=sent.filter(id=>!opened[id]);
  const who=list=>list.map(id=>escape(names.get(id)||'Former member')).sort().join(', ')||'Nobody yet';
  const replaced=sheets.filter(x=>sameRange(x,r)&&x.id!==r.id).sort((a,b)=>(b.revision||1)-(a.revision||1));
  return '<article class="call-sheet-card"><small>'+escape((lastDay(r)<(today||localToday())?'PAST ':'')+(r.endDate?'SHOOT DAYS':'SHOOT DAY'))+'</small>'+
   '<h4>'+escape(rangeLabel(r))+'</h4>'+
   '<p>'+escape(revisionLabel(r))+' · posted '+escape(new Date(r.created).toLocaleDateString('en-US',{month:'short',day:'numeric'}))+(r.audience?' · selected people':' · all cast and crew')+'</p>'+
   (r.text?'<p class="call-sheet-note">'+escape(r.text)+'</p>':'')+
   (r.noteUpdated?'<p><small>Note updated '+escape(new Date(r.noteUpdated).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))+'</small></p>':'')+
   noteEditor(r,{escape,form})+
   '<div class="call-sheet-stats"><span><b>'+sent.length+'</b> emailed</span><span><b>'+seen.length+'</b> opened</span></div>'+
   (sent.length?'<details><summary>Who has opened it</summary><p><strong>Opened:</strong> '+who(seen)+'</p><p><strong>Not yet:</strong> '+who(waiting)+'</p></details>':'')+
   '<p><a href="'+escape(url('resource',r.id))+'" target="_blank" rel="noopener">Open PDF</a></p>'+
   (replaced.length?'<details><summary>Earlier revisions ('+replaced.length+')</summary><ul class="call-sheet-list">'+replaced.map(x=>'<li><a href="'+escape(url('resource',x.id))+'" target="_blank" rel="noopener">'+escape(revisionLabel(x))+'</a>'+form('removeResource','','Remove',x.id)+'</li>').join('')+'</ul></details>':'')+
   form('removeResource','','Remove call sheet',r.id)+'</article>';
 };
 return '<div class="call-sheet-board">'+
  (upcoming.length?'<h4 class="call-sheet-heading">Upcoming</h4>'+upcoming.map(card).join(''):'<p>No upcoming call sheets. Post one above and everyone on it gets an email.</p>')+
  (past.length?'<details class="call-sheet-past"><summary>Past shoot days ('+past.length+')</summary>'+past.map(card).join('')+'</details>':'')+'</div>';
}
