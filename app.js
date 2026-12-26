'use strict';
const API='https://site.api.espn.com/apis/site/v2/sports/';
const LEAGUES={
 nba:['NBA','basketball/nba'],nfl:['NFL','football/nfl'],nhl:['NHL','hockey/nhl'],mlb:['MLB','baseball/mlb'],f1:['Formula 1','racing/f1'],
 epl:['Premier League','soccer/eng.1'],liga:['LaLiga','soccer/esp.1'],seriea:['Serie A','soccer/ita.1'],bund:['Bundesliga','soccer/ger.1'],
 l1:['Ligue 1','soccer/fra.1'],ucl:['Champions League','soccer/uefa.champions'],uel:['Europa League','soccer/uefa.europa'],
 bra:['Brasileirão','soccer/bra.1'],lib:['Libertadores','soccer/conmebol.libertadores'],mls:['MLS','soccer/usa.1'],wc:['World Cup','soccer/fifa.world']};
const sportOf=l=>LEAGUES[l][1].split('/')[0];
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>parseFloat(v)||0;

/* storage: IndexedDB (v2 adds folders; v1 games are kept) */
let db,games=[],folders=[];
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
async function openDB(){const r=indexedDB.open('fanlog',2);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('games'))d.createObjectStore('games',{keyPath:'key'});if(!d.objectStoreNames.contains('folders'))d.createObjectStore('folders',{keyPath:'id'})};db=await req(r)}
const store=(m,s='games')=>db.transaction(s,m).objectStore(s);
async function load(){games=(await req(store('readonly').getAll())).sort((a,b)=>b.date.localeCompare(a.date));folders=await req(store('readonly','folders').getAll())}
async function put(g){await req(store('readwrite').put(g));await load()}
async function del(k){await req(store('readwrite').delete(k));await load()}
async function putFolder(f){await req(store('readwrite','folders').put(f));await load()}
async function delFolder(id){await req(store('readwrite','folders').delete(id));for(const g of games.filter(g=>g.folders?.includes(id))){g.folders=g.folders.filter(x=>x!==id);await req(store('readwrite').put(g))}await load()}
const prefs={get:()=>{try{return JSON.parse(localStorage.getItem('prefs'))||{}}catch{return{}}},set:p=>{try{localStorage.setItem('prefs',JSON.stringify(p))}catch{}}};

async function api(l,path){const r=await fetch(API+LEAGUES[l][1]+path);if(!r.ok)throw new Error('Score feed returned '+r.status);return r.json()}

/* ---------- parsing ---------- */
function parseEvent(l,ev,session){
 const comp=session?ev.competitions.find(c=>c.id===session):ev.competitions[0];
 const st=(comp.status||ev.status).type;
 const g={key:l+':'+ev.id+(session?':'+session:''),league:l,id:ev.id,session:session||null,date:comp.date||ev.date,done:!!st.completed,status:st.shortDetail||st.detail||''};
 if(l==='f1'){
  const c=ev.circuit||{};
  g.title=ev.shortName||ev.name;if(comp.type?.abbreviation!=='Race')g.title+=' ('+comp.type?.abbreviation+')';
  g.venue=c.fullName||'';g.city=c.address?.city||'';
  g.results=(comp.competitors||[]).slice().sort((a,b)=>a.order-b.order).map(x=>({pos:x.order,name:x.athlete?.displayName}));
 }else{
  const v=comp.venue||ev.venue||{};g.venue=v.fullName||'';g.city=v.address?.city||'';
  const side=h=>{const c=comp.competitors.find(x=>x.homeAway===h);return{id:c.team.id,name:c.team.displayName,abbr:c.team.abbreviation,logo:c.team.logo||c.team.logos?.[0]?.href||'',color:c.team.color||'',score:c.score??'',winner:!!c.winner}};
  g.home=side('home');g.away=side('away');
 }
 return g;
}
function parseSummary(g,s){
 const box={team:[],players:[],goals:[]};
 for(const t of s.boxscore?.teams||[]){
  const stats=[];
  for(const x of t.statistics||[]){
   if(x.stats)for(const y of x.stats.slice(0,8))stats.push([(x.name||'')+' '+(y.abbreviation||y.name),y.displayValue]);
   else stats.push([x.label||x.abbreviation||x.name,x.displayValue]);
  }
  box.team.push({name:t.team?.displayName,stats});
 }
 for(const t of s.boxscore?.players||[]){
  for(const gr of t.statistics||[]){
   const rows=(gr.athletes||[]).filter(a=>a.stats?.length).map(a=>({id:a.athlete.id,name:a.athlete.displayName,v:a.stats}));
   if(rows.length)box.players.push({team:t.team?.displayName,group:gr.name||gr.type||'',labels:gr.labels||gr.names||gr.keys,keys:gr.keys||[],rows});
  }
 }
 for(const t of s.rosters||[]){ /* soccer */
  const played=(t.roster||[]).filter(p=>p.starter||p.subbedIn===true||p.subbedIn?.didSub);
  if(!played.length)continue;
  const want=['totalGoals','goalAssists','totalShots','shotsOnTarget','saves','yellowCards','redCards'];
  box.players.push({team:t.team?.displayName,group:'soccer',labels:['G','A','SH','SOT','SV','YC','RC'],keys:want,
   rows:played.map(p=>({id:p.athlete.id,name:p.athlete.displayName,v:want.map(k=>p.stats?.find(x=>x.name===k)?.displayValue??'0')}))});
 }
 if(sportOf(g.league)==='soccer'){
  for(const d of s.header?.competitions?.[0]?.details||[]){
   if(!d.scoringPlay||d.shootout)continue;
   const who=(d.participants?.[0]?.athlete||d.athletesInvolved?.[0])?.displayName||'Goal';
   box.goals.push((d.clock?.displayValue||'')+' '+who+(d.ownGoal?' (OG)':d.penaltyKick?' (pen)':''));
  }
 }
 g.box=box;
 const v=s.gameInfo?.venue;if(v){g.venue=v.fullName||g.venue;g.city=v.address?.city||g.city}
 g.attendance=s.gameInfo?.attendance||null;
}
/* fetch final score + box score; safe to call again */
async function refresh(g){
 if(g.league==='f1'){
  const data=await api('f1','/scoreboard?dates='+new Date(g.date).getUTCFullYear());
  const ev=data.events.find(e=>e.id===g.id);if(ev)Object.assign(g,parseEvent('f1',ev,g.session));
 }else{
  const s=await api(g.league,'/summary?event='+g.id);
  const comp=s.header.competitions[0],st=comp.status.type;
  g.done=!!st.completed;g.status=st.shortDetail||st.detail||g.status;
  for(const c of comp.competitors){const t=g[c.homeAway];t.score=c.score??t.score;t.winner=!!c.winner;t.logo=c.team?.logos?.[0]?.href||c.team?.logo||t.logo||'';t.color=c.team?.color||t.color||''}
  parseSummary(g,s);
 }
 g.fetched=!!g.done;g.v=2;
 const cur=games.find(x=>x.key===g.key); /* keep edits made while loading */
 if(cur){for(const f of ['mode','rating','note','folders'])if(cur[f]!==undefined)g[f]=cur[f];await put(g)}
}
async function syncPending(){
 let changed=false;
 for(const g of games.filter(g=>!g.fetched||g.v!==2)){try{await refresh(g);changed=true}catch(e){console.warn(e)}}
 if(changed&&view!=='find')render();
}

/* ---------- UI ---------- */
let view='find',found=[],loading=false,error='',openKey=null,folderId=null,sheetKey=null,filter='all',query='',seq=0,lastScreen='';
const iso=d=>new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10);
let pick={league:prefs.get().league||'nba',date:iso(new Date())};
if(!LEAGUES[pick.league])pick.league='nba';
const logged=k=>games.find(g=>g.key===k);
const buzz=()=>navigator.vibrate?.(12);
const hex=c=>/^[0-9a-f]{6}$/i.test(c||'')?'#'+c:'#39405c';
const logo=t=>/^https:/.test(t.logo||'')?`<img class="logo" src="${esc(t.logo)}" alt="" loading="lazy">`:`<span class="logo">${esc(t.abbr)}</span>`;
const empty=(i,t)=>`<div class="empty"><b>${i}</b>${t}</div>`;

function card(g,act){
 const mine=logged(g.key),m=mine||g;
 const when=new Date(g.date).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
 const top=`<div class="top"><span>${esc(LEAGUES[g.league][0])} · ${when} · ${esc(g.status)}${mine?.rating?' · '+'★'.repeat(mine.rating):''}</span><button class="pill ${mine?'on':''}" data-a="toggle" data-k="${esc(g.key)}">${mine?(m.mode==='live'?'🏟️':'📺')+' Logged ✓':'+ Log'}</button></div>`;
 const body=g.league==='f1'?`<b style="font-size:18px">🏎️ ${esc(g.title)}</b>${g.done&&g.results?.[0]?`<div class="mut">Winner: ${esc(g.results[0].name)}</div>`:''}`
  :`<div class="match"><div class="team">${logo(g.away)}${esc(g.away.name)}</div><div class="score">${g.done?esc(g.away.score)+'<i>–</i>'+esc(g.home.score):'<i>vs</i>'}</div><div class="team">${logo(g.home)}${esc(g.home.name)}</div></div>`;
 return `<div class="game" style="--a:${hex(g.away?.color)};--h:${hex(g.home?.color)}" data-a="${act}" data-k="${esc(g.key)}">${top}${body}</div>`;
}
function vFind(){
 const sel=new Date(pick.date+'T12:00');
 const days=[...Array(15)].map((_,i)=>{const d=new Date(sel);d.setDate(d.getDate()+i-7);return d});
 return `<h1>Find games</h1>
 <div class="strip" id="leagues">${Object.entries(LEAGUES).map(([k,v])=>`<button class="chip ${k===pick.league?'on':''}" data-a="league" data-v="${k}">${v[0]}</button>`).join('')}</div>
 ${pick.league==='f1'?`<input id="yr" type="number" value="${pick.date.slice(0,4)}" min="1990" max="2100">`
 :`<div class="strip" id="days">${days.map(d=>`<button class="day ${iso(d)===pick.date?'on':''}" data-a="day" data-v="${iso(d)}">${d.toLocaleDateString('en',{weekday:'short'})}<b>${d.getDate()}</b>${d.toLocaleDateString('en',{month:'short'})}</button>`).join('')}</div><input id="dt" type="date" value="${pick.date}">`}
 ${loading?empty('⏳','Loading games…'):error?empty('⚠️',esc(error)+'<p><button data-a="retry">Retry</button></p>'):found.length?found.map(g=>card(g,'preview')).join(''):empty('💤','No games on this date.')}`;
}
async function search(){
 const l=pick.league,n=++seq;loading=true;error='';found=[];render();
 try{
  let list=[];
  if(l==='f1'){
   const d=await api(l,'/scoreboard?dates='+pick.date.slice(0,4));
   for(const ev of d.events||[])for(const c of ev.competitions){if(['Race','SR','Sprint'].includes(c.type?.abbreviation))list.push(parseEvent(l,ev,c.id))}
   list=list.filter(g=>new Date(g.date)<=Date.now()+7*864e5).reverse();
  }else list=((await api(l,`/scoreboard?limit=200&dates=${pick.date.replaceAll('-','')}`)).events||[]).map(e=>parseEvent(l,e));
  if(n!==seq)return;found=list;
 }catch(e){if(n!==seq)return;error='Could not load games. Check your connection.'}
 loading=false;render();
}
function vLibrary(){
 const f=folders.find(x=>x.id===folderId);
 if(f){
  const list=games.filter(g=>g.folders?.includes(f.id));
  return `<button data-a="up">← Library</button><h1>📁 ${esc(f.name)}</h1><div class="seg"><button data-a="addto">+ Add games</button><button data-a="rename">Rename</button><button class="danger" data-a="rmfolder">Delete</button></div>
  ${list.length?list.map(g=>card(g,'open')).join(''):empty('🗂️','This folder is empty. Tap “Add games”.')}`;
 }
 return `<h1>Library</h1><h2>Folders</h2><div class="folders">${folders.map((f,i)=>`<div class="folder" style="--hue:${(i*67+210)%360}" data-a="folder" data-v="${esc(f.id)}">📁<b>${esc(f.name)}</b><span class="mut">${games.filter(g=>g.folders?.includes(f.id)).length} saved</span></div>`).join('')}<div class="folder" style="--hue:230" data-a="newfolder">＋<b>New folder</b></div></div>
 <h2>All events</h2><input id="q" type="search" placeholder="Search team, venue, note…" value="${esc(query)}">
 <div class="strip" style="margin-top:10px">${[['all','All'],['live','🏟️ In person'],['tv','📺 TV']].map(([k,t])=>`<button class="chip ${filter===k?'on':''}" data-a="filter" data-v="${k}">${t}</button>`).join('')}</div><div id="list">${listHTML()}</div>`;
}
function listHTML(){
 const q=query.toLowerCase();
 const list=games.filter(g=>(filter==='all'||g.mode===filter)&&[g.title,g.home?.name,g.away?.name,g.venue,g.note,LEAGUES[g.league][0]].join(' ').toLowerCase().includes(q));
 return list.length?list.map(g=>card(g,'open')).join(''):empty('🎟️',games.length?'No matches.':'Nothing logged yet.');
}
const table=(head,rows)=>`<div class="scroll"><table><tr>${head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
let tab=0;
function vDetail(g){
 const b=g.box,tabs=[];
 if(g.results&&g.done)tabs.push(['Results',table(['Driver','Pos'],g.results.map(r=>[r.name,r.pos]))]);
 if(b){
  let s=b.goals.length?`<p>${b.goals.map(x=>'⚽ '+esc(x)).join('<br>')}</p>`:'';
  if(b.team.length===2){const [a,c]=b.team;s+=table(['',a.name,c.name],a.stats.map(([k,v])=>[k,v,c.stats.find(x=>x[0]===k)?.[1]]))}
  if(s)tabs.push(['Summary',s]);
  for(const t of [...new Set(b.players.map(p=>p.team))])tabs.push([t,b.players.filter(p=>p.team===t).map(p=>`<h2>${esc(p.group==='soccer'?'Players':p.group||'Players')}</h2>`+table(['Player',...p.labels],p.rows.map(r=>[r.name,...r.v]))).join('')]);
 }
 const i=Math.min(tab,tabs.length-1);
 return `<button data-a="up">← Back</button>${card(g,'none')}
 <div class="mut">${esc([g.venue,g.city,g.attendance?g.attendance.toLocaleString()+' fans':''].filter(Boolean).join(' · '))}</div>
 ${g.note?`<p>“${esc(g.note)}”</p>`:''}<div class="seg"><button data-a="edit">✏️ Rating, note, folders</button><button data-a="refresh">↻ Re-import</button></div>
 ${g.done?'':'<p class="mut">The box score imports when you reopen the app after the final.</p>'}
 ${tabs.length?`<div class="strip">${tabs.map((t,n)=>`<button class="chip ${n===i?'on':''}" data-a="boxtab" data-v="${n}">${esc(t[0])}</button>`).join('')}</div>${tabs[i][1]}`:''}`;
}
/* leaderboards: [sport,title,group regex,label,key] */
const BOARDS=[
 ['basketball','Points',null,'PTS','points'],['basketball','Rebounds',null,'REB','rebounds'],['basketball','Assists',null,'AST','assists'],
 ['football','Passing yards',/passing/,'YDS','passingYards'],['football','Rushing yards',/rushing/,'YDS','rushingYards'],['football','Receiving yards',/receiving/,'YDS','receivingYards'],
 ['baseball','Home runs',/batting/,'HR','homeRuns'],['baseball','Hits',/batting/,'H','hits'],['baseball','Strikeouts (pitching)',/pitching/,'K','strikeouts'],
 ['hockey','Goals',/forward|defense|skater/,'G','goals'],['hockey','Assists',/forward|defense|skater/,'A','assists'],['hockey','Saves',/goal/,'SV','saves'],
 ['soccer','Goals',null,'G','totalGoals'],['soccer','Assists',null,'A','goalAssists']];
const count=a=>Object.entries(a.reduce((m,k)=>(k&&(m[k]=(m[k]||0)+1),m),{})).sort((x,y)=>y[1]-x[1]);
const bars=(title,rows)=>{if(!rows.length)return'';const max=Math.max(...rows.map(r=>r[1]))||1;return `<h2>${esc(title)}</h2>`+rows.slice(0,5).map(r=>`<div class="bar" style="--w:${r[1]/max*100}%"><span>${esc(r[0])}</span><b>${esc(r[1].toLocaleString())}</b></div>`).join('')};
function vStats(){
 const p=prefs.get(),done=games.filter(g=>g.done),tg=games.filter(g=>g.home),live=games.filter(g=>g.mode==='live');
 const teams=[...new Set(tg.flatMap(g=>[g.home.name,g.away.name]))].sort();
 let h=`<h1>${p.name?esc(p.name)+'’s':'Your'} stats</h1>
 <div class="hero"><div class="donut" style="--p:${games.length?live.length/games.length*100:0}"><div>${games.length}</div></div><div><b>events watched</b><div style="color:var(--acc)">● ${live.length} in person</div><div style="color:var(--acc2)">● ${games.length-live.length} on TV</div></div></div>
 <div class="grid">${[['Teams',teams.length],['Venues',new Set(live.map(g=>g.venue).filter(Boolean)).size],['Races',games.filter(g=>g.league==='f1').length]].map(([a,b])=>`<div class="tile"><b>${b}</b><span class="mut">${a}</span></div>`).join('')}</div>`;
 h+=bars('By league',count(games.map(g=>LEAGUES[g.league][0])));
 h+=bars('Most-watched teams',count(tg.flatMap(g=>[g.home.name,g.away.name])));
 h+=bars('Venues visited',count(live.map(g=>g.venue)));
 if(teams.length){
  h+=`<h2>Record when I watch</h2><select id="fav"><option value="">Pick your team</option>${teams.map(t=>`<option ${t===p.fav?'selected':''}>${esc(t)}</option>`).join('')}</select>`;
  if(p.fav){let w=0,l=0,d=0;for(const g of done){if(!g.home)continue;const me=g.home.name===p.fav?g.home:g.away.name===p.fav?g.away:null;if(!me)continue;const op=me===g.home?g.away:g.home;if(me.winner)w++;else if(op.winner)l++;else d++}
   h+=`<div class="grid">${[['Wins',w],['Losses',l],['Draws',d]].map(([a,b])=>`<div class="tile"><b>${b}</b><span class="mut">${a}</span></div>`).join('')}</div>`}
 }
 const totals={},unit={basketball:'Basketball points',football:'NFL points',baseball:'Runs',hockey:'Hockey goals',soccer:'Soccer goals'};
 for(const g of done)if(g.home){const u=unit[sportOf(g.league)];totals[u]=(totals[u]||0)+num(g.home.score)+num(g.away.score)}
 h+=bars('Scoring I witnessed',Object.entries(totals));
 h+=bars('F1 winners seen',count(done.filter(g=>g.results).map(g=>g.results[0]?.name)));
 for(const [sport,title,re,label,key] of BOARDS){
  const sum={};
  for(const g of done)if(g.box&&sportOf(g.league)===sport)for(const gr of g.box.players){
   if(re&&!re.test(gr.group.toLowerCase()))continue;
   let i=gr.keys.indexOf(key);if(i<0)i=gr.labels.indexOf(label);if(i<0)continue;
   for(const r of gr.rows){const e=sum[r.id]||(sum[r.id]=[r.name,0]);e[1]+=num(r.v[i])}
  }
  h+=bars(`${title} seen (${sport})`,Object.values(sum).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]));
 }
 return h+`<h2>Profile and backup</h2><input id="nm" placeholder="Your name" value="${esc(p.name)}"><div class="seg"><button data-a="export">Export backup</button><button data-a="import">Restore</button></div><input id="imp" type="file" accept=".json" hidden>`;
}

/* ---------- sheets ---------- */
const openSheet=h=>$('#sheet').innerHTML=`<div class="panel"><div class="grab"></div>${h}</div>`;
const closeSheet=()=>{$('#sheet').innerHTML='';sheetKey=null};
function editSheet(k){
 const g=logged(k);if(!g)return;sheetKey=k;
 openSheet(`<b>${esc(g.title||g.away.name+' @ '+g.home.name)}</b>
 <div class="seg">${[['tv','📺 On TV'],['live','🏟️ In person']].map(([v,t])=>`<button class="${g.mode===v?'on':''}" data-a="mode" data-v="${v}">${t}</button>`).join('')}</div>
 <div class="stars">${[1,2,3,4,5].map(n=>`<button class="${g.rating>=n?'on':''}" data-a="rate" data-v="${n}" aria-label="${n} stars">★</button>`).join('')}</div>
 <textarea id="note" rows="2" placeholder="Add a memory…">${esc(g.note)}</textarea>
 <h2>Folders</h2><div class="wrap">${folders.map(f=>`<button class="${g.folders?.includes(f.id)?'on':''}" data-a="infolder" data-v="${esc(f.id)}">📁 ${esc(f.name)}</button>`).join('')}<button data-a="newfolder">+ New</button></div>
 <button class="primary" data-a="close">Done</button><p style="text-align:center"><button class="danger" data-a="unlog" data-k="${esc(k)}">Unlog this event</button></p>`);
}
function pickSheet(){
 openSheet(`<h2>Tap to add or remove</h2>${games.length?games.map(g=>`<button class="bar" style="width:100%;--w:0" data-a="pickgame" data-k="${esc(g.key)}"><span>${esc(g.title||g.away.name+' @ '+g.home.name)}</span><b>${g.folders?.includes(folderId)?'✓':'+'}</b></button>`).join(''):empty('🎟️','Log a game first.')}<button class="primary" data-a="close">Done</button>`);
}
function folderSheet(rename){
 const f=rename&&folders.find(x=>x.id===folderId);
 openSheet(`<h2>${f?'Rename folder':'New folder'}</h2><form id="ff" data-id="${f?esc(f.id):''}"><input id="fname" maxlength="40" required placeholder="e.g. Playoffs, Trips with Dad" value="${f?esc(f.name):''}"><p><button class="primary">Save</button></p></form>`);
 $('#fname').focus();
}
let toastTimer,undoFn;
function toast(msg,undo){undoFn=undo;$('#toast').innerHTML=`<div><span>${esc(msg)}</span>${undo?'<button data-a="undo">Undo</button>':''}</div>`;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').innerHTML='',4500)}

function render(){
 const g=openKey&&logged(openKey);if(!g)openKey=null;
 const screen=[view,openKey,folderId].join();
 const x=['leagues','days'].map(id=>[id,$('#'+id)?.scrollLeft]);
 $('#app').innerHTML=g?vDetail(g):{find:vFind,library:vLibrary,stats:vStats}[view]();
 if(screen!==lastScreen){$('#app').className='';void $('#app').offsetWidth;$('#app').className='in';scrollTo(0,0);lastScreen=screen}
 for(const [id,left] of x){const el=$('#'+id);if(!el)continue;if(left!=null)el.scrollLeft=left;const on=el.querySelector('.on');if(on&&(on.offsetLeft<el.scrollLeft||on.offsetLeft+on.offsetWidth>el.scrollLeft+el.clientWidth))el.scrollLeft=on.offsetLeft-el.clientWidth/2+on.offsetWidth/2}
 $('#nav').innerHTML=[['find','⚡','Find'],['library','🗂️','Library'],['stats','📊','Stats']].map(([k,i,t])=>`<button data-a="tab" data-v="${k}" class="${view===k?'on':''}"><b>${i}</b>${t}</button>`).join('');
}

async function logGame(g){
 if(new Date(g.date)>Date.now()+9e5)return toast("That one hasn't started yet.");
 g={...g,mode:'tv',fetched:false,folders:[]};await put(g);buzz();render();editSheet(g.key);
 try{await refresh(g);render()}catch{toast('Logged. Box score will retry later.')}
}
async function unlog(k){
 const g=logged(k);if(!g)return;await del(k);buzz();closeSheet();render();
 toast('Removed from your log',async()=>{await put(g);render()});
}

document.addEventListener('click',async e=>{
 if(e.target.id==='sheet'){closeSheet();return render()}
 const el=e.target.closest('[data-a]');if(!el)return;
 const a=el.dataset.a,v=el.dataset.v,k=el.dataset.k;
 const cur=logged(sheetKey);
 if(a==='tab'){view=v;openKey=folderId=null;render()}
 else if(a==='league'){pick.league=v;prefs.set({...prefs.get(),league:v});search()}
 else if(a==='day'){pick.date=v;search()}
 else if(a==='retry')search();
 else if(a==='toggle'){if(logged(k))unlog(k);else{const g=found.find(x=>x.key===k);if(g)logGame(g)}}
 else if(a==='preview'){if(logged(k)){openKey=k;tab=0;render()}else{const g=found.find(x=>x.key===k);if(g)logGame(g)}}
 else if(a==='open'){openKey=k;tab=0;render()}
 else if(a==='up'){if(openKey)openKey=null;else folderId=null;render()}
 else if(a==='boxtab'){tab=+v;render()}
 else if(a==='edit')editSheet(openKey);
 else if(a==='close'){closeSheet();render()}
 else if(a==='unlog')unlog(k);
 else if(a==='undo'){$('#toast').innerHTML='';await undoFn?.()}
 else if(a==='mode'&&cur){cur.mode=v;await put(cur);buzz();render();editSheet(cur.key)}
 else if(a==='rate'&&cur){cur.rating=cur.rating===+v?0:+v;await put(cur);buzz();render();editSheet(cur.key)}
 else if(a==='infolder'&&cur){const s=new Set(cur.folders);s.has(v)?s.delete(v):s.add(v);cur.folders=[...s];await put(cur);buzz();render();editSheet(cur.key)}
 else if(a==='folder'){folderId=v;render()}
 else if(a==='newfolder')folderSheet(false);
 else if(a==='rename')folderSheet(true);
 else if(a==='rmfolder'){const f=folders.find(x=>x.id===folderId);if(confirm(`Delete “${f.name}”? Its games stay in your library.`)){await delFolder(f.id);folderId=null;render()}}
 else if(a==='addto')pickSheet();
 else if(a==='pickgame'){const g=logged(k),s=new Set(g.folders);s.has(folderId)?s.delete(folderId):s.add(folderId);g.folders=[...s];const y=$('.panel').scrollTop;await put(g);render();pickSheet();$('.panel').scrollTop=y}
 else if(a==='filter'){filter=v;render()}
 else if(a==='refresh'){el.textContent='Loading…';try{await refresh(logged(openKey));render()}catch{el.textContent='Failed, retry'}}
 else if(a==='export'){const u=URL.createObjectURL(new Blob([JSON.stringify({games,folders})],{type:'application/json'}));const l=document.createElement('a');l.href=u;l.download='fanlog-backup.json';l.click();URL.revokeObjectURL(u)}
 else if(a==='import')$('#imp').click();
});
document.addEventListener('submit',async e=>{
 e.preventDefault();const name=$('#fname').value.trim();if(!name)return;
 const id=e.target.dataset.id||'f'+Date.now().toString(36),back=sheetKey;
 await putFolder({id,name});
 if(back){const g=logged(back);g.folders=[...(g.folders||[]),id];await put(g);render();editSheet(back)}else{closeSheet();folderId=id;render()}
});
document.addEventListener('input',async e=>{
 const t=e.target;
 if(t.id==='q'){query=t.value;$('#list').innerHTML=listHTML()}
 else if(t.id==='note'){const g=logged(sheetKey);if(g){g.note=t.value;await req(store('readwrite').put(g))}}
});
document.addEventListener('change',async e=>{
 const t=e.target;
 if(t.id==='dt'){pick.date=t.value||iso(new Date());search()}
 else if(t.id==='yr'){pick.date=t.value+'-01-01';search()}
 else if(t.id==='nm'){prefs.set({...prefs.get(),name:t.value});render()}
 else if(t.id==='fav'){prefs.set({...prefs.get(),fav:t.value});render()}
 else if(t.id==='imp'){try{
   const d=JSON.parse(await t.files[0].text());
   for(const f of d.folders||[])if(f.id&&f.name)await req(store('readwrite','folders').put(f));
   for(const g of Array.isArray(d)?d:d.games)if(g.key&&LEAGUES[g.league]&&g.date)await req(store('readwrite').put(g));
   await load();render();toast('Backup restored')}catch{toast('Not a valid backup file.')}}
});
(async()=>{await openDB();await load();search();syncPending();
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncPending()});
 navigator.storage?.persist?.();
 if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');
})();
