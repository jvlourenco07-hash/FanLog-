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

/* storage: IndexedDB */
let db,games=[];
const req=r=>new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
async function openDB(){const r=indexedDB.open('fanlog',1);r.onupgradeneeded=()=>r.result.createObjectStore('games',{keyPath:'key'});db=await req(r)}
const store=m=>db.transaction('games',m).objectStore('games');
async function load(){games=(await req(store('readonly').getAll())).sort((a,b)=>b.date.localeCompare(a.date))}
async function put(g){await req(store('readwrite').put(g));await load()}
async function del(k){await req(store('readwrite').delete(k));await load()}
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
  const side=h=>{const c=comp.competitors.find(x=>x.homeAway===h);return{id:c.team.id,name:c.team.displayName,abbr:c.team.abbreviation,score:c.score??'',winner:!!c.winner}};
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
  for(const c of comp.competitors){const t=g[c.homeAway];t.score=c.score??t.score;t.winner=!!c.winner}
  parseSummary(g,s);
 }
 g.fetched=!!g.done;
 await put(g);
}
async function syncPending(){
 let changed=false;
 for(const g of games.filter(g=>!g.fetched)){try{await refresh(g);changed=true}catch(e){console.warn(e)}}
 if(changed&&(view==='games'||view==='stats'))render();
}

/* ---------- views ---------- */
let view='add',found=[],openKey=null;
const today=()=>{const d=new Date();return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10)};
let pick={league:prefs.get().league||'nba',date:today(),mode:'tv',msg:''};
const line=g=>g.league==='f1'?`<b>${esc(g.title)}</b>${g.done&&g.results?.[0]?`<div>🏁 ${esc(g.results[0].name)}</div>`:''}`
 :`<div class="row"><span>${esc(g.away.name)}</span><b>${g.done?esc(g.away.score):''}</b></div><div class="row"><span>${esc(g.home.name)}</span><b>${g.done?esc(g.home.score):''}</b></div>`;
const meta=g=>`${esc(LEAGUES[g.league][0])} · ${new Date(g.date).toLocaleDateString()} · ${esc(g.status)}`;

function vAdd(){
 return `<h1>Log a game</h1>
 <select id="lg">${Object.entries(LEAGUES).map(([k,v])=>`<option value="${k}" ${k===pick.league?'selected':''}>${v[0]}</option>`).join('')}</select>
 ${pick.league==='f1'?`<input id="yr" type="number" value="${pick.date.slice(0,4)}" min="1990" max="2100">`:`<input id="dt" type="date" value="${pick.date}">`}
 <select id="md"><option value="tv" ${pick.mode==='tv'?'selected':''}>📺 Watched live on TV</option><option value="live" ${pick.mode==='live'?'selected':''}>🏟️ Attended in person</option></select>
 <button class="p" data-a="search" style="width:100%">Find games</button>
 ${pick.league==='f1'?'':'<p class="mut">US leagues are listed by US date. Tap a game to log it.</p>'}
 <p class="mut">${esc(pick.msg)}</p>
 ${found.map((g,i)=>`<div class="card" data-a="log" data-i="${i}"><div class="mut">${meta(g)}</div>${line(g)}${games.some(x=>x.key===g.key)?'<div class="mut">✅ Logged</div>':''}</div>`).join('')}`;
}
async function search(){
 const l=pick.league;pick.msg='Loading…';found=[];render();
 try{
  if(l==='f1'){
   const d=await api(l,'/scoreboard?dates='+pick.date.slice(0,4));
   for(const ev of d.events||[])for(const c of ev.competitions){if(['Race','SR','Sprint'].includes(c.type?.abbreviation))found.push(parseEvent(l,ev,c.id))}
   found=found.filter(g=>new Date(g.date)<=Date.now()+7*864e5).reverse();
  }else{
   const d=await api(l,`/scoreboard?limit=200&dates=${pick.date.replaceAll('-','')}`);
   found=(d.events||[]).map(e=>parseEvent(l,e));
  }
  pick.msg=found.length?'':'No games found.';
 }catch(e){pick.msg='Could not load games: '+e.message}
 render();
}
function vGames(){
 if(openKey)return vDetail(games.find(g=>g.key===openKey));
 return `<h1>My games</h1>${games.length?'':'<p class="mut">Nothing logged yet.</p>'}
 ${games.map(g=>`<div class="card" data-a="open" data-k="${esc(g.key)}"><div class="mut">${g.mode==='live'?'🏟️':'📺'} ${meta(g)}</div>${line(g)}</div>`).join('')}`;
}
const table=(head,rows)=>`<div class="card scroll"><table><tr>${head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
function vDetail(g){
 const b=g.box;
 let h=`<button data-a="back">← Back</button><div class="card"><div class="mut">${meta(g)}</div>${line(g)}<div class="mut">${esc(g.venue)}${g.city?', '+esc(g.city):''}${g.attendance?' · '+g.attendance.toLocaleString()+' fans':''}</div></div>`;
 if(!g.done)h+='<p class="mut">Not final yet. The score and box score import when you reopen the app after it ends.</p>';
 if(g.results&&g.done)h+=table(['Driver','Pos'],g.results.map(r=>[r.name,r.pos]));
 if(b){
  if(b.goals.length)h+=`<div class="card">${b.goals.map(x=>'⚽ '+esc(x)).join('<br>')}</div>`;
  if(b.team.length===2){const [a,c]=b.team;h+='<h2>Team stats</h2>'+table(['',a.name,c.name],a.stats.map(([k,v])=>[k,v,c.stats.find(x=>x[0]===k)?.[1]]));}
  for(const p of b.players)h+=`<h2>${esc(p.team)}${p.group&&p.group!=='soccer'?' · '+esc(p.group):''}</h2>`+table(['Player',...p.labels],p.rows.map(r=>[r.name,...r.v]));
 }
 return h+`<p><button data-a="mode">Switch to ${g.mode==='live'?'📺 TV':'🏟️ in person'}</button> <button data-a="refresh">Re-import</button> <button data-a="del">Delete</button></p>`;
}
/* leaderboards: [sport,title,group regex,label,key] */
const BOARDS=[
 ['basketball','Points',null,'PTS','points'],['basketball','Rebounds',null,'REB','rebounds'],['basketball','Assists',null,'AST','assists'],
 ['football','Passing yards',/passing/,'YDS','passingYards'],['football','Rushing yards',/rushing/,'YDS','rushingYards'],['football','Receiving yards',/receiving/,'YDS','receivingYards'],
 ['baseball','Home runs',/batting/,'HR','homeRuns'],['baseball','Hits',/batting/,'H','hits'],['baseball','Strikeouts (pitching)',/pitching/,'K','strikeouts'],
 ['hockey','Goals',/forward|defense|skater/,'G','goals'],['hockey','Assists',/forward|defense|skater/,'A','assists'],['hockey','Saves',/goal/,'SV','saves'],
 ['soccer','Goals',null,'G','totalGoals'],['soccer','Assists',null,'A','goalAssists']];
const count=a=>Object.entries(a.reduce((m,k)=>(k&&(m[k]=(m[k]||0)+1),m),{})).sort((x,y)=>y[1]-x[1]);
const board=(title,rows)=>rows.length?`<h2>${esc(title)}</h2>`+table(['',''],rows.slice(0,5)).replace(/<tr><th><\/th><th><\/th><\/tr>/,''):'';
function vStats(){
 const p=prefs.get(),done=games.filter(g=>g.done),teamGames=games.filter(g=>g.home);
 const live=games.filter(g=>g.mode==='live');
 let h=`<h1>${esc(p.name||'My')}${p.name?"'s":''} profile</h1>
 <input id="nm" placeholder="Your name" value="${esc(p.name)}">
 <div class="grid">${[['Events',games.length],['In person',live.length],['On TV',games.length-live.length],['Teams',new Set(teamGames.flatMap(g=>[g.league+g.home.id,g.league+g.away.id])).size],['Venues visited',new Set(live.map(g=>g.venue).filter(Boolean)).size],['Races',games.filter(g=>g.league==='f1').length]].map(([a,b])=>`<div class="card"><div class="big">${b}</div><div class="mut">${a}</div></div>`).join('')}</div>`;
 h+=board('By league',count(games.map(g=>LEAGUES[g.league][0])));
 h+=board('Most-watched teams',count(teamGames.flatMap(g=>[g.home.name,g.away.name])));
 h+=board('Venues visited',count(live.map(g=>g.venue)));
 const teams=[...new Set(teamGames.flatMap(g=>[g.home.name,g.away.name]))].sort();
 if(teams.length){
  h+=`<h2>Record when I watch</h2><select id="fav"><option value="">Pick your team</option>${teams.map(t=>`<option ${t===p.fav?'selected':''}>${esc(t)}</option>`).join('')}</select>`;
  if(p.fav){
   const rec=list=>{let w=0,l=0,d=0;for(const g of list){const me=g.home.name===p.fav?g.home:g.away.name===p.fav?g.away:null;if(!me)continue;const op=me===g.home?g.away:g.home;
    if(me.winner)w++;else if(op.winner)l++;else d++}return `${w}W ${l}L ${d}D`};
   const d=done.filter(g=>g.home);
   h+=table(['Where','Record'],[['In person',rec(d.filter(g=>g.mode==='live'))],['On TV',rec(d.filter(g=>g.mode!=='live'))],['Total',rec(d)]]);
  }
 }
 const totals={};for(const g of done)if(g.home){const s=sportOf(g.league);totals[s]=(totals[s]||0)+num(g.home.score)+num(g.away.score)}
 const unit={basketball:'Basketball points',football:'NFL points',baseball:'Runs',hockey:'Hockey goals',soccer:'Soccer goals'};
 h+=board('Scoring I witnessed',Object.entries(totals).map(([s,v])=>[unit[s],v]));
 h+=board('F1 race winners seen',count(done.filter(g=>g.results).map(g=>g.results[0]?.name)));
 for(const [sport,title,re,label,key] of BOARDS){
  const sum={};
  for(const g of done)if(g.box&&sportOf(g.league)===sport)for(const gr of g.box.players){
   if(re&&!re.test(gr.group.toLowerCase()))continue;
   let i=gr.keys.indexOf(key);if(i<0)i=gr.labels.indexOf(label);if(i<0)continue;
   for(const r of gr.rows){const e=sum[r.id]||(sum[r.id]=[r.name,0]);e[1]+=num(r.v[i])}
  }
  h+=board(`${sport[0].toUpperCase()+sport.slice(1)}: ${title}`,Object.values(sum).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]));
 }
 return h+`<h2>Backup</h2><p class="mut">Your log lives only on this phone. Export it now and then.</p><button data-a="export">Export</button> <label class="mut">Restore: <input id="imp" type="file" accept=".json"></label>`;
}
function render(){
 $('#app').innerHTML={add:vAdd,games:vGames,stats:vStats}[view]();
 $('#nav').innerHTML=[['add','➕ Log'],['games','📋 Games'],['stats','📊 Profile']].map(([k,t])=>`<button data-a="tab" data-v="${k}" class="${view===k?'on':''}">${t}</button>`).join('');
}
document.addEventListener('click',async e=>{
 const el=e.target.closest('[data-a]');if(!el)return;
 const a=el.dataset.a,cur=games.find(g=>g.key===openKey);
 if(a==='tab'){view=el.dataset.v;openKey=null;render();scrollTo(0,0)}
 else if(a==='search')search();
 else if(a==='log'){
  const g=found[el.dataset.i];if(games.some(x=>x.key===g.key)){pick.msg='Already logged.';return render()}
  if(new Date(g.date)>Date.now()+9e5){pick.msg="That one hasn't started yet.";return render()}
  g.mode=pick.mode;g.fetched=false;await put(g);pick.msg='Saved. Importing box score…';render();
  try{await refresh(g);pick.msg=g.done?'Saved with box score.':'Saved. Box score will import after the final.'}
  catch{pick.msg="Saved. Box score didn't load; it will retry next time you open the app."}
  render();
 }
 else if(a==='open'){openKey=el.dataset.k;render();scrollTo(0,0)}
 else if(a==='back'){openKey=null;render()}
 else if(a==='mode'){cur.mode=cur.mode==='live'?'tv':'live';await put(cur);render()}
 else if(a==='refresh'){el.textContent='Loading…';try{await refresh(cur);render()}catch{el.textContent='Failed, try again'}}
 else if(a==='del'){if(confirm('Delete this entry?')){await del(openKey);openKey=null;render()}}
 else if(a==='export'){const u=URL.createObjectURL(new Blob([JSON.stringify(games)],{type:'application/json'}));const l=document.createElement('a');l.href=u;l.download='fanlog-backup.json';l.click();URL.revokeObjectURL(u)}
});
document.addEventListener('change',async e=>{
 const t=e.target;
 if(t.id==='lg'){pick.league=t.value;found=[];pick.msg='';prefs.set({...prefs.get(),league:t.value});render()}
 else if(t.id==='dt')pick.date=t.value||today();
 else if(t.id==='yr')pick.date=t.value+'-01-01';
 else if(t.id==='md')pick.mode=t.value;
 else if(t.id==='nm'){prefs.set({...prefs.get(),name:t.value});render()}
 else if(t.id==='fav'){prefs.set({...prefs.get(),fav:t.value});render()}
 else if(t.id==='imp'){try{for(const g of JSON.parse(await t.files[0].text()))if(g.key&&LEAGUES[g.league]&&g.date)await req(store('readwrite').put(g));await load();render()}catch{alert('Not a valid backup file.')}}
});
(async()=>{await openDB();await load();render();syncPending();
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncPending()});
 navigator.storage?.persist?.();
 if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');
})();
