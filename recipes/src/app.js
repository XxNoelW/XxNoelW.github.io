{
const BUILTIN=__RECIPES__;
const TABS={breakfast:'Reggeli',lunch:'Ebéd',dessert:'Desszert',favourites:'Kedvencek','my-recipes':'Saját receptek'};
const TABQ={breakfast:'a reggelik',lunch:'az ebédek',dessert:'a desszertek',favourites:'a kedvencek','my-recipes':'a saját receptek'};
const PAGE=60;
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v)}catch{return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch{return false}}};
const QTY=/^((?:kb\.\s)?[\d½¼¾⅓.,\/–-]+(?:\s?(?:[x×]\s?\d+\s?cm|kg|dkg|g|ml|dl|cl|l|ek|tk|kk|cm|mm|csipet|gerezd|szelet|szál|csokor|marék|doboz|üveg|csomag|tasak|lap|fej|db|gombóc|adag|rúd|kocka|nagy|közepes|kis|egész))*)(?=[\s,]|$)\s*/i;
const norm=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
const full={},byTab={breakfast:[],lunch:[],dessert:[]};
for(const r of BUILTIN){const x={...r,ing:r.ing.map(t=>{const m=t.match(QTY);return m&&m[1].trim()?{a:m[1].trim(),n:t.slice(m[0].length)}:{a:'',n:t}}),built:true};full[x.id]=x;byTab[r.tab].push({id:x.id,name:x.name,group:x.group,kind:x.kind,time:x.time,level:x.level,img:x.img,webp:x.webp,alt:x.alt})}
const online={breakfast:[],lunch:[],dessert:[]};let favs=new Set(store.get('rb-favs',[])),mine=store.get('rb-mine',[]);
const ALL='Mind',ANY='Bármilyen';
let tab='breakfast',q='',chip=ALL,lvl=ANY,shown=PAGE;
const LV={'Közepes':1,'Nehéz':2,'Mester':3};
const dur=t=>t>=1440?`${Math.round(t/1440)} nap (főleg várakozás)`:t>=60?`${Math.floor(t/60)} óra${t%60?' '+t%60+' perc':''}`:t+' perc';

/* text size */
let fs=store.get('rb-fs',18);const setFs=()=>document.documentElement.style.setProperty('--fs',fs+'px');setFs();
$('#bigger').onclick=()=>{fs=Math.min(26,fs+2);store.set('rb-fs',fs);setFs()};
$('#smaller').onclick=()=>{fs=Math.max(14,fs-2);store.set('rb-fs',fs);setFs()};

/* Local food photographs. VER is replaced at build time so Safari refetches images. */
const VER='__VER__';
const asset=src=>{if(!src||/^(data:|blob:)/.test(src))return src;return src+(String(src).includes('?')?'':'?v='+VER)};
function pic(r,big){
 if(r.img){
  const label=r.alt||r.name||'Étel';
  const alt=esc(String(label).startsWith('Ételfotó')?label:'Ételfotó: '+label);
  const webp=r.webp?`<source type="image/webp" srcset="${esc(asset(r.webp))}">`:'';
  return `<picture>${webp}<img ${big?'fetchpriority="high"':'loading="lazy"'} decoding="async" alt="${alt}" src="${esc(asset(r.img))}" width="1200" height="900"></picture>`;
 }
 return `<div class="photo" data-alt="${esc(r.name)}">${art(r.kind||'bowl',r.name)}</div>`;
}
function creditLine(r){
 const c=r.photo;if(!c||!c.author)return '';
 const who=c.authorUrl?`<a href="${esc(c.authorUrl)}" target="_blank" rel="noopener">${esc(c.author)}</a>`:(c.source?`<a href="${esc(c.source)}" target="_blank" rel="noopener">${esc(c.author)}</a>`:esc(c.author));
 const src=c.source?`<a href="${esc(c.source)}" target="_blank" rel="noopener">Wikimedia Commons</a>`:'Wikimedia Commons';
 const lic=c.license?(c.licenseUrl?`<a href="${esc(c.licenseUrl)}" target="_blank" rel="noopener">${esc(c.license)}</a>`:esc(c.license)):'';
 return `<p class="credit">Fotó: ${who} / ${src}${lic?', '+lic:''} (webre méretezve)</p>`;
}
const counts=()=>{const n={breakfast:byTab.breakfast.length+online.breakfast.length,lunch:byTab.lunch.length+online.lunch.length,dessert:byTab.dessert.length+online.dessert.length,favourites:favs.size,'my-recipes':mine.length};
 for(const a of document.querySelectorAll('#tabs a')){a.querySelector('small').textContent=n[a.dataset.t];a.setAttribute('aria-current',a.dataset.t===tab?'page':'false')}
 $('#total').textContent=n.breakfast+n.lunch+n.dessert};
const mineCards=()=>mine.map(m=>({id:m.id,name:m.name,img:m.img,kind:'bowl',group:'Saját recept'}));
const allCards=()=>[...byTab.breakfast,...byTab.lunch,...byTab.dessert,...online.breakfast,...online.lunch,...online.dessert,...mineCards()];
function base(){
 if(tab==='favourites'){const seen=new Set();return allCards().filter(r=>favs.has(r.id)&&!seen.has(r.id)&&seen.add(r.id))}
 if(tab==='my-recipes')return mineCards();
 return [...byTab[tab],...online[tab]];
}
function render(){
 counts();
 const B=base();
 const groups=[ALL,...new Set(B.map(r=>r.group))];
 if(groups.includes('Görög')){groups.splice(groups.indexOf('Görög'),1);groups.splice(1,0,'Görög')}
 if(!groups.includes(chip))chip=ALL;
 let L=chip===ALL?B:B.filter(r=>r.group===chip);
 if(lvl!==ANY)L=L.filter(r=>r.level===lvl);
 if(q){const w=norm(q).trim();L=L.filter(r=>norm(r.name).includes(w)||norm(r.group).includes(w)||(full[r.id]&&full[r.id].ing.some(i=>norm(i.a+' '+i.n).includes(w))))}
 let h=`<div class="bar"><input id="q" type="search" placeholder="Keresés ${esc(TABQ[tab])} között név vagy hozzávaló szerint…" value="${esc(q)}" aria-label="Receptek keresése"><button class="add" id="addBtn">+ Saját recept hozzáadása</button></div>`;
 if(groups.length>2)h+=`<div class="chips" role="group" aria-label="Étel fajtája">${groups.map(g=>`<button aria-pressed="${g===chip}" data-g="${esc(g)}">${esc(g)}</button>`).join('')}</div>`;
 if(tab!=='my-recipes')h+=`<div class="chips lv" role="group" aria-label="Nehézség"><span>Nehézség:</span>${[ANY,'Közepes','Nehéz','Mester'].map(v=>`<button aria-pressed="${v===lvl}" data-lv="${v}">${v}</button>`).join('')}</div>`;
 h+=`<p class="count">${L.length} recept</p>`;
 if(!L.length)h+=`<p class="msg">${tab==='favourites'&&!q?'Még nincs kedvenc. Nyiss meg egy receptet, és koppints a „♡ Mentés” gombra.':tab==='my-recipes'&&!q?'Még nem adtál hozzá saját receptet. Koppints a „+ Saját recept hozzáadása” gombra.':'Erre a keresésre nincs találat.'}</p>`;
 else h+=`<div class="grid">${L.slice(0,shown).map(r=>`<button class="card" data-id="${esc(r.id)}">${pic(r)}<div><h3>${favs.has(r.id)?'<span class="heart" aria-label="kedvenc">♥</span> ':''}${esc(r.name)}</h3><p>${r.level?`<span class="lvl l${LV[r.level]}">${r.level}</span> `:''}${esc(r.group||'')}${r.time?` · ${r.time>=1440?Math.round(r.time/1440)+' nap':r.time>=120?Math.round(r.time/60)+' óra':r.time+' perc'}`:''}</p></div></button>`).join('')}</div>`+(L.length>shown?`<button class="more" id="more">Továbbiak mutatása (még ${L.length-shown})</button>`:'');
 $('#view').innerHTML=h;
 for(const img of document.querySelectorAll('.card img'))img.onerror=()=>{const host=img.closest('picture')||img;host.outerHTML=art('bowl',img.closest('.card').querySelector('h3').textContent)};
}
$('#view').addEventListener('input',e=>{if(e.target.id==='q'){q=e.target.value;shown=PAGE;const pos=e.target.selectionStart;render();const i=$('#q');i.focus();i.setSelectionRange(pos,pos)}});
$('#view').addEventListener('click',e=>{
 const c=e.target.closest('.card');if(c)return openRecipe(c.dataset.id);
 const v=e.target.closest('[data-lv]');if(v){lvl=v.dataset.lv;shown=PAGE;return render()}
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
 sheet.innerHTML='<div class="head"><div class="wrap"><button class="back">← Vissza a receptekhez</button></div></div><div class="wrap"><p class="msg">Recept megnyitása…</p></div>';
 openSheet();
 if(location.hash!=='#r-'+id){history.pushState(null,'','#r-'+id);pushed=true}
 let r=full[id]||mine.find(m=>m.id===id);
 if(current!==id)return;
 if(!r){sheet.querySelector('.msg').textContent='Sajnos ez a recept nem található.';return}
 const isMine=id[0]==='u',fav=favs.has(id);
 const meta=[r.level?r.level+' szint':'',isMine?'Saját recept':r.group,r.time?dur(r.time):'',r.serves?r.serves+(r.serves>=12?' darab':' adag'):''].filter(Boolean);
 const vid=r.video&&/^https:\/\/(www\.)?youtube\.com\//.test(r.video)?r.video:'';
 const src=r.source&&/^https?:\/\//.test(r.source)?r.source:'';
 sheet.innerHTML=`<div class="head"><div class="wrap"><button class="back">← Vissza</button><button id="fav" aria-pressed="${fav}">${fav?'♥ Elmentve':'♡ Mentés'}</button><button id="print">Nyomtatás</button>${isMine?'<button id="edit">Szerkesztés</button>':''}</div></div>
 <div class="wrap"><div class="hero"><div class="pic">${pic(r,true)}${creditLine(r)}</div>
 <div><h2>${esc(r.name)}</h2>${meta.length?`<div class="meta">${meta.map(m=>`<span>${esc(m)}</span>`).join('')}</div>`:''}
 <p class="src">${r.ing.length} hozzávaló · ${r.steps.length} lépés</p>
 ${vid?`<p class="src"><a href="${esc(vid)}" target="_blank" rel="noopener">▶ Videó az elkészítésről</a></p>`:''}
 ${src?`<p class="src">Eredeti recept: <a href="${esc(src)}" target="_blank" rel="noopener">${esc(new URL(src).hostname.replace(/^www\./,''))}</a></p>`:''}</div></div>
 <div class="cols"><section><h3>Hozzávalók</h3><p class="hint">Pipáld ki, amit már előkészítettél.</p><ul class="ing">${r.ing.map(i=>`<li><label><input type="checkbox"><span>${i.a?`<b>${esc(i.a)}</b> `:''}${esc(i.n)}</span></label></li>`).join('')||'<li>Nincsenek hozzávalók megadva.</li>'}</ul></section>
 <section><h3>Elkészítés</h3><p class="hint">Koppints a lépésre, ha elkészült.</p><ol class="steps">${r.steps.map(s=>`<li>${esc(s)}</li>`).join('')||'<li>Nincsenek lépések megadva.</li>'}</ol>${r.tips&&r.tips.length?`<aside class="tips"><h3>A séf tanácsai</h3>${r.tips.map(t=>`<p>${esc(t)}</p>`).join('')}</aside>`:''}</section></div></div>`;
 const im=sheet.querySelector('.pic img');if(im)im.onerror=()=>{(im.closest('picture')||im).outerHTML=art(r.kind||'bowl',r.name)};
 sheet.querySelector('.back').focus();
}
sheet.addEventListener('click',e=>{
 if(e.target.closest('.back'))if(pushed&&location.hash.startsWith('#r-')){pushed=false;return history.back()}return closeSheet();
 const li=e.target.closest('.steps li');if(li)li.classList.toggle('done');
 if(e.target.id==='fav'){favs.has(current)?favs.delete(current):favs.add(current);store.set('rb-favs',[...favs]);const f=favs.has(current);e.target.textContent=f?'♥ Elmentve':'♡ Mentés';e.target.setAttribute('aria-pressed',f);counts()}
 if(e.target.id==='print')window.print();
 if(e.target.id==='edit')openForm(mine.find(m=>m.id===current));
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&sheet.classList.contains('open'))closeSheet()});

/* add / edit own recipe */
function openForm(r){
 lastFocus=document.activeElement;current=null;
 const t=r?.tab||(['breakfast','lunch','dessert'].includes(tab)?tab:'lunch');
 sheet.innerHTML=`<div class="head"><div class="wrap"><button class="back">← Mégse</button></div></div><div class="wrap"><form id="f">
 <h2>${r?'Recept szerkesztése':'Saját recept hozzáadása'}</h2>
 <label for="fn">Az étel neve</label><input type="text" id="fn" required value="${esc(r?.name||'')}">
 <label for="ft">Melyik fülre kerüljön?</label><select id="ft">${['breakfast','lunch','dessert'].map(k=>`<option value="${k}" ${k===t?'selected':''}>${TABS[k]}</option>`).join('')}</select>
 <label for="fp">Kép <span class="note">(nem kötelező; készíts vagy válassz egy fotót)</span></label><input type="file" id="fp" accept="image/*"><img id="prev" alt="A kép előnézete" ${r?.img?`src="${esc(r.img)}" style="display:block"`:''}>
 <label for="fi">Hozzávalók <span class="note">(soronként egy, pl. „200 g liszt”)</span></label><textarea id="fi">${esc((r?.ing||[]).map(i=>(i.a?i.a+' ':'')+i.n).join('\n'))}</textarea>
 <label for="fs">Elkészítés <span class="note">(soronként egy lépés)</span></label><textarea id="fs">${esc((r?.steps||[]).join('\n'))}</textarea>
 <div class="row"><button class="save" type="submit">Recept mentése</button>${r?'<button type="button" id="del">Recept törlése</button>':''}</div><p class="hint" id="fmsg" role="status"></p></form></div>`;
 openSheet();$('#fn').focus();
 let img=r?.img||'';
 $('#fp').onchange=e=>{const file=e.target.files[0];if(!file)return;const u=URL.createObjectURL(file),im=new Image();im.onload=()=>{const s=Math.min(1,900/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=im.width*s;c.height=im.height*s;c.getContext('2d').drawImage(im,0,0,c.width,c.height);img=c.toDataURL('image/jpeg',.78);$('#prev').src=img;$('#prev').style.display='block';URL.revokeObjectURL(u)};im.src=u};
 $('#f').onsubmit=e=>{e.preventDefault();const lines=s=>s.split(/\n/).map(x=>x.trim()).filter(Boolean);
  const rec={id:r?.id||'u'+Date.now(),name:$('#fn').value.trim(),tab:$('#ft').value,img,group:'Saját recept',ing:lines($('#fi').value).map(t=>{const m=t.match(QTY);return m&&m[1].trim()?{a:m[1].trim(),n:t.slice(m[0].length)}:{a:'',n:t}}),steps:lines($('#fs').value)};
  if(!rec.name)return;const next=r?mine.map(m=>m.id===r.id?rec:m):[...mine,rec];
  if(!store.set('rb-mine',next)){$('#fmsg').textContent='Nem sikerült menteni: a böngésző tárhelye megtelt vagy ki van kapcsolva. Próbálj kisebb képet.';return}
  mine=next;tab='my-recipes';chip=ALL;q='';history.replaceState(null,'','#my-recipes');openRecipe(rec.id)};
 const del=$('#del');if(del)del.onclick=()=>{if(del.dataset.sure){mine=mine.filter(m=>m.id!==r.id);favs.delete(r.id);store.set('rb-mine',mine);store.set('rb-favs',[...favs]);tab='my-recipes';closeSheet()}else{del.dataset.sure=1;del.textContent='Koppints újra a végleges törléshez'}};
}

/* routing */
function route(){const h=location.hash.slice(1);
 if(h.startsWith('r-')){if(current!==h.slice(2))openRecipe(h.slice(2));return}
 if(sheet.classList.contains('open')){sheet.classList.remove('open');sheet.innerHTML='';document.body.style.overflow='';current=null;pushed=false}
 const t=TABS[h]?h:store.get('rb-tab','breakfast');if(t!==tab){tab=t;chip=ALL;q='';shown=PAGE}store.set('rb-tab',tab);render()}
window.addEventListener('hashchange',route);
tab=TABS[location.hash.slice(1)]?location.hash.slice(1):store.get('rb-tab','breakfast');
render();route();
}
