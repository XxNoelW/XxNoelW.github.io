{
const BUILTIN=__RECIPES__;
const MDB='https://www.themealdb.com/api/json/v1/1/';
const LUNCH_CATS=['Chicken','Beef','Pasta','Seafood','Vegetarian','Vegan','Pork','Lamb','Goat','Starter','Side','Miscellaneous'];
const GROUP_MAP={Seafood:'Fish',Lamb:'Beef',Goat:'Beef',Vegan:'Vegetarian',Starter:'Starters & sides',Side:'Starters & sides',Miscellaneous:'More lunches'};
const BREAKFAST_WORDS=['pancake','omelette','porridge','french toast','waffle','granola','frittata','shakshuka','crepe','muesli'];
const TABS={breakfast:'Breakfast',lunch:'Lunch',dessert:'Dessert',favourites:'Favourites','my-recipes':'My recipes'};
const PAGE=60;
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch{return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch{return false}}};
const QTY=/^((?:about\s)?[\d½¼¾⅓.,\/–-]+(?:\s?(?:x\s?\d+\s?cm|kg|g|ml|litres?|l|tbsp|tsp|cm|cups?|tins?|jars?|packs?|pots?|sheets?|slices?|cloves?|rashers?|scoops?|shots?|heads?|handfuls?|pinch|thumb|large|medium|small|whole))*\b)\s*/i;
const full={},byTab={breakfast:[],lunch:[],dessert:[]};
for(const r of BUILTIN){const x={...r,ing:r.ing.map(t=>{const m=t.match(QTY);return m&&m[1].trim()?{a:m[1].trim(),n:t.slice(m[0].length)}:{a:'',n:t}}),built:true};full[x.id]=x;byTab[r.tab].push({id:x.id,name:x.name,group:x.group,kind:x.kind,time:x.time})}
let online={breakfast:[],lunch:[],dessert:[]},favs=new Set(store.get('rb-favs',[])),mine=store.get('rb-mine',[]);
let tab='breakfast',q='',chip='All',shown=PAGE;
const nameSet=new Set(BUILTIN.map(r=>r.name.toLowerCase()));

/* text size */
let fs=store.get('rb-fs',18);const setFs=()=>document.documentElement.style.setProperty('--fs',fs+'px');setFs();
$('#bigger').onclick=()=>{fs=Math.min(26,fs+2);store.set('rb-fs',fs);setFs()};
$('#smaller').onclick=()=>{fs=Math.max(14,fs-2);store.set('rb-fs',fs);setFs()};

/* extra photo recipes from TheMealDB (only when online) */
const getJSON=async u=>{const r=await fetch(u);if(!r.ok)throw new Error(r.status);return r.json()};
const fromMdbFull=m=>{const ing=[];for(let i=1;i<=20;i++){const n=(m['strIngredient'+i]||'').trim();if(n)ing.push({n,a:(m['strMeasure'+i]||'').trim()})}
 let st=(m.strInstructions||'').split(/\r?\n/).map(s=>s.replace(/^\s*(step\s*\d+[:.)]?|\d+[.)])\s*/i,'').trim()).filter(s=>s.length>2);
 if(st.length<2)st=(m.strInstructions||'').split(/(?<=\.)\s+(?=[A-Z])/).map(s=>s.trim()).filter(Boolean);
 return{id:'m'+m.idMeal,name:m.strMeal,img:m.strMealThumb,group:m.strCategory,area:m.strArea,ing,steps:st,video:m.strYoutube,source:m.strSource}};
async function loadOnline(){
 const cached=store.get('rb-online',null);
 if(cached&&cached.v===3&&Date.now()-cached.t<864e5){online=cached.online;return render()}
 const add=(t,g,list)=>{for(const m of list||[])online[t].push({id:'m'+m.idMeal,name:m.strMeal,img:m.strMealThumb,group:g})};
 const jobs=[getJSON(MDB+'filter.php?c=Breakfast').then(d=>add('breakfast','More with photos',d.meals)),getJSON(MDB+'filter.php?c=Dessert').then(d=>add('dessert','More with photos',d.meals))];
 for(const c of LUNCH_CATS)jobs.push(getJSON(MDB+'filter.php?c='+c).then(d=>add('lunch',GROUP_MAP[c]||c,d.meals)));
 for(const w of BREAKFAST_WORDS)jobs.push(getJSON(MDB+'search.php?s='+encodeURIComponent(w)).then(d=>{for(const m of d.meals||[])if(m.strCategory!=='Dessert'||/pancake|crepe|waffle|french toast/i.test(m.strMeal))add('breakfast','More with photos',[m])}));
 const res=await Promise.allSettled(jobs);if(res.every(r=>r.status==='rejected'))return;
 for(const t in online){const seen=new Set();online[t]=online[t].filter(r=>{const k=r.name.toLowerCase();return !nameSet.has(k)&&!seen.has(r.id)&&seen.add(r.id)})}
 store.set('rb-online',{v:3,t:Date.now(),online});render();
}

const pic=(r,cls='')=>r.img?`<img loading="lazy" alt="" src="${esc(r.img)}"${cls}>`:art(r.kind||'bowl',r.name);
const counts=()=>{const n={breakfast:byTab.breakfast.length+online.breakfast.length,lunch:byTab.lunch.length+online.lunch.length,dessert:byTab.dessert.length+online.dessert.length,favourites:favs.size,'my-recipes':mine.length};
 for(const a of document.querySelectorAll('#tabs a')){a.querySelector('small').textContent=n[a.dataset.t];a.setAttribute('aria-current',a.dataset.t===tab?'page':'false')}
 $('#total').textContent=n.breakfast+n.lunch+n.dessert};
const mineCards=()=>mine.map(m=>({id:m.id,name:m.name,img:m.img,kind:'bowl',group:'My recipe'}));
const allCards=()=>[...byTab.breakfast,...byTab.lunch,...byTab.dessert,...online.breakfast,...online.lunch,...online.dessert,...mineCards()];
function base(){
 if(tab==='favourites'){const seen=new Set();return allCards().filter(r=>favs.has(r.id)&&!seen.has(r.id)&&seen.add(r.id))}
 if(tab==='my-recipes')return mineCards();
 return [...byTab[tab],...online[tab]];
}
function render(){
 counts();
 const B=base();
 const groups=['All',...new Set(B.map(r=>r.group))];
 if(!groups.includes(chip))chip='All';
 let L=chip==='All'?B:B.filter(r=>r.group===chip);
 if(q){const w=q.toLowerCase().trim();L=L.filter(r=>r.name.toLowerCase().includes(w)||(r.group||'').toLowerCase().includes(w)||(full[r.id]&&full[r.id].ing.some(i=>i.n.toLowerCase().includes(w))))}
 let h=`<div class="bar"><input id="q" type="search" placeholder="Search ${esc(TABS[tab].toLowerCase())} by name or ingredient…" value="${esc(q)}" aria-label="Search recipes"><button class="add" id="addBtn">+ Add my own recipe</button></div>`;
 if(groups.length>2)h+=`<div class="chips" role="group" aria-label="Kind of dish">${groups.map(g=>`<button aria-pressed="${g===chip}" data-g="${esc(g)}">${esc(g)}</button>`).join('')}</div>`;
 h+=`<p class="count">${L.length} recipe${L.length===1?'':'s'}</p>`;
 if(!L.length)h+=`<p class="msg">${tab==='favourites'&&!q?'No favourites yet. Open a recipe and tap “♡ Save”.':tab==='my-recipes'&&!q?'You have not added any recipes yet. Tap “+ Add my own recipe”.':'Nothing matches that search.'}</p>`;
 else h+=`<div class="grid">${L.slice(0,shown).map(r=>`<button class="card" data-id="${esc(r.id)}">${pic(r)}<div><h3>${favs.has(r.id)?'<span class="heart" aria-label="favourite">♥</span> ':''}${esc(r.name)}</h3><p>${esc(r.group||'')}${r.time?` · ${r.time} min`:''}</p></div></button>`).join('')}</div>`+(L.length>shown?`<button class="more" id="more">Show more (${L.length-shown} left)</button>`:'');
 $('#view').innerHTML=h;
 for(const img of document.querySelectorAll('.card img'))img.onerror=()=>{img.outerHTML=art('bowl',img.closest('.card').querySelector('h3').textContent)};
}
$('#view').addEventListener('input',e=>{if(e.target.id==='q'){q=e.target.value;shown=PAGE;const pos=e.target.selectionStart;render();const i=$('#q');i.focus();i.setSelectionRange(pos,pos)}});
$('#view').addEventListener('click',e=>{
 const c=e.target.closest('.card');if(c)return openRecipe(c.dataset.id);
 const g=e.target.closest('[data-g]');if(g){chip=g.dataset.g;shown=PAGE;return render()}
 if(e.target.id==='more'){shown+=PAGE;return render()}
 if(e.target.id==='addBtn')return openForm();
});

/* recipe page */
const sheet=$('#sheet');let lastFocus=null,current=null,pushed=false;
const openSheet=()=>{sheet.classList.add('open');document.body.style.overflow='hidden';sheet.scrollTop=0};
function closeSheet(){sheet.classList.remove('open');sheet.innerHTML='';document.body.style.overflow='';current=null;if(location.hash.startsWith('#r-'))history.replaceState(null,'','#'+tab);render();lastFocus?.focus?.()}
async function openRecipe(id){
 if(sheet.classList.contains('open')===false)lastFocus=document.activeElement;current=id;
 sheet.innerHTML='<div class="head"><div class="wrap"><button class="back">← Back to recipes</button></div></div><div class="wrap"><p class="msg">Opening recipe…</p></div>';
 openSheet();
 if(location.hash!=='#r-'+id){history.pushState(null,'','#r-'+id);pushed=true}
 let r=full[id]||mine.find(m=>m.id===id);
 if(!r&&id[0]==='m'){try{const d=await getJSON(MDB+'lookup.php?i='+encodeURIComponent(id.slice(1)));if(d.meals&&d.meals[0])r=full[id]=fromMdbFull(d.meals[0])}catch{}}
 if(current!==id)return;
 if(!r){sheet.querySelector('.msg').textContent='Sorry, this recipe could not be opened. It needs the internet. Please check the connection.';return}
 const isMine=id[0]==='u',fav=favs.has(id);
 const meta=[r.group,r.area&&r.area!=='Unknown'&&r.area!==r.group?r.area:'',r.time?(r.time>=60?`${Math.floor(r.time/60)} h ${r.time%60?r.time%60+' min':''}`:r.time+' min'):'',r.serves?'Serves '+r.serves:''].filter(Boolean);
 const vid=r.video&&/^https:\/\/(www\.)?youtube\.com\//.test(r.video)?r.video:'';
 const src=r.source&&/^https?:\/\//.test(r.source)?r.source:'';
 sheet.innerHTML=`<div class="head"><div class="wrap"><button class="back">← Back</button><button id="fav" aria-pressed="${fav}">${fav?'♥ Saved':'♡ Save'}</button><button id="print">Print</button>${isMine?'<button id="edit">Edit</button>':''}</div></div>
 <div class="wrap"><div class="hero"><div class="pic">${pic(r)}</div>
 <div><h2>${esc(r.name)}</h2>${meta.length?`<div class="meta">${meta.map(m=>`<span>${esc(m)}</span>`).join('')}</div>`:''}
 <p class="src">${r.ing.length} ingredients · ${r.steps.length} steps</p>
 ${vid?`<p class="src"><a href="${esc(vid)}" target="_blank" rel="noopener">▶ Watch a video of how it's made</a></p>`:''}
 ${src?`<p class="src">Original recipe: <a href="${esc(src)}" target="_blank" rel="noopener">${esc(new URL(src).hostname.replace(/^www\./,''))}</a></p>`:''}</div></div>
 <div class="cols"><section><h3>Ingredients</h3><p class="hint">Tick each one as you get it out.</p><ul class="ing">${r.ing.map(i=>`<li><label><input type="checkbox"><span>${i.a?`<b>${esc(i.a)}</b> `:''}${esc(i.n)}</span></label></li>`).join('')||'<li>No ingredients listed.</li>'}</ul></section>
 <section><h3>How to cook it</h3><p class="hint">Tap a step when it is done.</p><ol class="steps">${r.steps.map(s=>`<li>${esc(s)}</li>`).join('')||'<li>No steps listed.</li>'}</ol></section></div></div>`;
 const im=sheet.querySelector('.pic img');if(im)im.onerror=()=>{im.outerHTML=art(r.kind||'bowl',r.name)};
 sheet.querySelector('.back').focus();
}
sheet.addEventListener('click',e=>{
 if(e.target.closest('.back'))if(pushed&&location.hash.startsWith('#r-')){pushed=false;return history.back()}return closeSheet();
 const li=e.target.closest('.steps li');if(li)li.classList.toggle('done');
 if(e.target.id==='fav'){favs.has(current)?favs.delete(current):favs.add(current);store.set('rb-favs',[...favs]);const f=favs.has(current);e.target.textContent=f?'♥ Saved':'♡ Save';e.target.setAttribute('aria-pressed',f);counts()}
 if(e.target.id==='print')window.print();
 if(e.target.id==='edit')openForm(mine.find(m=>m.id===current));
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&sheet.classList.contains('open'))closeSheet()});

/* add / edit own recipe */
function openForm(r){
 lastFocus=document.activeElement;current=null;
 const t=r?.tab||(['breakfast','lunch','dessert'].includes(tab)?tab:'lunch');
 sheet.innerHTML=`<div class="head"><div class="wrap"><button class="back">← Cancel</button></div></div><div class="wrap"><form id="f">
 <h2>${r?'Edit recipe':'Add my own recipe'}</h2>
 <label for="fn">Name of the dish</label><input type="text" id="fn" required value="${esc(r?.name||'')}">
 <label for="ft">Which tab?</label><select id="ft">${['breakfast','lunch','dessert'].map(k=>`<option value="${k}" ${k===t?'selected':''}>${TABS[k]}</option>`).join('')}</select>
 <label for="fp">Picture <span class="note">(optional, take or choose a photo)</span></label><input type="file" id="fp" accept="image/*"><img id="prev" alt="Picture preview" ${r?.img?`src="${esc(r.img)}" style="display:block"`:''}>
 <label for="fi">Ingredients <span class="note">(one per line, e.g. “200 g flour”)</span></label><textarea id="fi">${esc((r?.ing||[]).map(i=>(i.a?i.a+' ':'')+i.n).join('\n'))}</textarea>
 <label for="fs">How to cook it <span class="note">(one step per line)</span></label><textarea id="fs">${esc((r?.steps||[]).join('\n'))}</textarea>
 <div class="row"><button class="save" type="submit">Save recipe</button>${r?'<button type="button" id="del">Delete this recipe</button>':''}</div><p class="hint" id="fmsg" role="status"></p></form></div>`;
 openSheet();$('#fn').focus();
 let img=r?.img||'';
 $('#fp').onchange=e=>{const file=e.target.files[0];if(!file)return;const u=URL.createObjectURL(file),im=new Image();im.onload=()=>{const s=Math.min(1,900/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=im.width*s;c.height=im.height*s;c.getContext('2d').drawImage(im,0,0,c.width,c.height);img=c.toDataURL('image/jpeg',.78);$('#prev').src=img;$('#prev').style.display='block';URL.revokeObjectURL(u)};im.src=u};
 $('#f').onsubmit=e=>{e.preventDefault();const lines=s=>s.split(/\n/).map(x=>x.trim()).filter(Boolean);
  const rec={id:r?.id||'u'+Date.now(),name:$('#fn').value.trim(),tab:$('#ft').value,img,group:'My recipe',ing:lines($('#fi').value).map(t=>{const m=t.match(QTY);return m&&m[1].trim()?{a:m[1].trim(),n:t.slice(m[0].length)}:{a:'',n:t}}),steps:lines($('#fs').value)};
  if(!rec.name)return;const next=r?mine.map(m=>m.id===r.id?rec:m):[...mine,rec];
  if(!store.set('rb-mine',next)){$('#fmsg').textContent='Could not save: the browser storage is full or turned off. Try a smaller picture.';return}
  mine=next;tab='my-recipes';chip='All';q='';history.replaceState(null,'','#my-recipes');openRecipe(rec.id)};
 const del=$('#del');if(del)del.onclick=()=>{if(del.dataset.sure){mine=mine.filter(m=>m.id!==r.id);favs.delete(r.id);store.set('rb-mine',mine);store.set('rb-favs',[...favs]);tab='my-recipes';closeSheet()}else{del.dataset.sure=1;del.textContent='Tap again to delete for good'}};
}

/* routing */
function route(){const h=location.hash.slice(1);
 if(h.startsWith('r-')){if(current!==h.slice(2))openRecipe(h.slice(2));return}
 if(sheet.classList.contains('open')){sheet.classList.remove('open');sheet.innerHTML='';document.body.style.overflow='';current=null;pushed=false}
 const t=TABS[h]?h:store.get('rb-tab','breakfast');if(t!==tab){tab=t;chip='All';q='';shown=PAGE}store.set('rb-tab',tab);render()}
window.addEventListener('hashchange',route);
tab=TABS[location.hash.slice(1)]?location.hash.slice(1):store.get('rb-tab','breakfast');
render();route();loadOnline().then(()=>{const h=location.hash;if(h.startsWith('#r-m')&&!full[h.slice(3)])openRecipe(h.slice(3))});
}
