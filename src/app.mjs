import { base, labels, types, parse, positionForPuzzle, other, coord, index, decode, encode, apply, motion, check, dead, zone, canPromote, legal, anyLegal, allLegal, sfen, notation } from './rules.mjs';
import { TEST_FORMAT, TEST_SIZE, createTestSession, testElapsedMs, formatTestTime, recordTestError, completeTestQuestion, stopTestSession, testSummary, validateTestSession } from './test-session.mjs';
(async function(){
'use strict';
// Integration component, not a replacement for the existing shogi application.
const LIMIT_SECONDS = Object.freeze({3:6,5:10,7:15,9:20,11:30});
function validLimit(value) { return Number.isInteger(value)&&value>=1&&value<=300; }
function normalizeLimits(values) { return Object.fromEntries(Object.entries(LIMIT_SECONDS).map(([m,v])=>[m,validLimit(values?.[m])?values[m]:v])); }
function defaultMode(mate) { return Number(mate) <= 7 ? 'continuous' : 'deliberate'; }
function practiceMode(mate, enabled) { return enabled ? 'continuous' : defaultMode(mate); }

class FirstMoveClock {
  constructor({now=()=>performance.now(), schedule=(fn,ms)=>setTimeout(fn,ms), cancel=id=>clearTimeout(id), onTick=()=>{}, onTimeout=()=>{}}={}) {
    Object.assign(this,{now,schedule,cancel,onTick,onTimeout});
    this.pauses=new Set(); this.enabled=false; this.phase='idle'; this.handle=null; this.token=0;
    this.remaining=0; this.startedAt=null; this.limit=0;
  }
  _cancel() { if(this.handle!==null) this.cancel(this.handle); this.handle=null; ++this.token; }
  _left() { return Math.max(0,this.remaining-(this.startedAt===null?0:Math.max(0,this.now()-this.startedAt))); }
  snapshot() { return {problemId:this.problemId,mate:this.mate,enabled:this.enabled,phase:this.phase,limitSeconds:this.limit/1000,remainingMs:this._left(),firstMoveElapsedMs:this.firstMoveElapsedMs??null,paused:this.pauses.size>0}; }
  _emit() { this.onTick(this.snapshot()); }
  _timeout() {
    if(!this.enabled||this.phase!=='waiting') return;
    this._cancel(); this.remaining=0; this.startedAt=null; this.phase='timeout';
    const data={problemId:this.problemId,mate:this.mate,reason:'timeout',timed:true,firstMoveLimitMs:this.limit,firstMoveElapsedMs:null,elapsedAtTimeoutMs:this.limit};
    this._emit(); this.onTimeout(data);
  }
  _refresh() {
    if(this.enabled&&this.phase==='waiting'&&this.startedAt!==null&&this._left()<=0){this._timeout();return false;}
    return true;
  }
  _arm() {
    this._cancel();
    if(this.enabled&&this.phase==='waiting'&&!this.pauses.size){
      if(this.startedAt===null) this.startedAt=this.now();
      if(!this._refresh()) return;
      const token=this.token;
      this.handle=this.schedule(()=>{if(token!==this.token)return;this.handle=null;this._arm();},Math.min(50,this._left()));
    }
    this._emit();
  }
  begin({problemId,mate,enabled=false,ready=true,limitSeconds}) {
    this._cancel(); this.startedAt=null; this.problemId=problemId; this.mate=Number(mate);
    this.limit=(validLimit(limitSeconds)?limitSeconds:(LIMIT_SECONDS[this.mate]??0))*1000;
    this.enabled=Boolean(enabled&&this.limit); this.remaining=this.limit; this.phase='waiting';
    this.firstMoveElapsedMs=null;
    if(ready) this.pauses.delete('loading'); else this.pauses.add('loading');
    this._arm(); return this.snapshot();
  }
  // When changing the setting before the first move, grant the newly selected full allowance.
  // The caller pauses the clock while the settings dialog is open.
  setLimitSeconds(seconds) {
    if(!validLimit(seconds)) throw new RangeError('1〜300秒の整数を指定してください');
    if(this.phase!=='waiting'||!this._refresh()) return this.snapshot();
    this._cancel();this.startedAt=null;this.limit=seconds*1000;this.remaining=this.limit;
    this.firstMoveElapsedMs=null;this._arm();return this.snapshot();
  }
  setEnabled(enabled) {
    const next=Boolean(enabled&&this.limit);
    if(next===this.enabled)return this.snapshot();
    if(!this._refresh()) return this.snapshot();
    this._cancel(); this.startedAt=null; this.enabled=next;
    // A newly enabled timer before the first move gets the full time allowance.
    if(this.phase==='waiting'){this.remaining=this.limit;this.firstMoveElapsedMs=null;}
    this._arm(); return this.snapshot();
  }
  pause(reason) {
    if(this.pauses.has(reason))return;
    if(!this._refresh()) { this.pauses.add(reason); return; }
    this.remaining=this._left(); this.startedAt=null;this.pauses.add(reason);this._arm();
  }
  resume(reason) {if(this.pauses.delete(reason))this._arm();}
  // Call only after a legal move is fully specified, before changing the board.
  // A wrong but legal first move stops the clock, then the existing grader records the error.
  confirmFirstMove() {
    if(this.phase==='confirmed')return true;
    if(this.phase!=='waiting'||this.pauses.size)return false;
    if(!this._refresh())return false;
    this.remaining=this._left(); this.startedAt=null; this._cancel();
    this.firstMoveElapsedMs=this.enabled?Math.max(0,this.limit-this.remaining):null;
    this.phase='confirmed';this._emit();return true;
  }
  finish() { this._cancel();this.remaining=this._left();this.startedAt=null;this.phase='finished';this._emit(); }
  dispose() {this._cancel();this.startedAt=null;this.phase='idle';this.pauses.clear();}
}

// Call show() when the existing grader confirms an outcome. Await it before auto-advance.
function createFeedback(host, duration=400) {
  const overlay=document.createElement('div');
  overlay.className='tsume-result-overlay'; overlay.hidden=true;
  overlay.setAttribute('role','status'); overlay.setAttribute('aria-live','polite');
  const mark=document.createElement('span'); mark.className='tsume-result-mark';mark.setAttribute('aria-hidden','true');
  const label=document.createElement('span'); label.className='tsume-result-label';
  overlay.append(mark,label); host.append(overlay);
  let timer=null, done=null;
  function clear(){if(timer!==null)clearTimeout(timer);timer=null;overlay.hidden=true;const resolve=done;done=null;resolve?.();}
  function show(kind, milliseconds=duration){
    clear(); const correct=kind==='correct';
    overlay.dataset.kind=kind;label.textContent=correct?'正解':kind==='timeout'?'時間切れ':'不正解';
    overlay.hidden=false;
    return new Promise(resolve=>{done=resolve;timer=setTimeout(clear,milliseconds);});
  }
  return {show,clear,dispose(){clear();overlay.remove();}};
}


function openStore(){return new Promise((res,rej)=>{let r=indexedDB.open('tsume-standalone-v1',1);r.onerror=()=>rej(r.error);r.onupgradeneeded=()=>{let db=r.result;db.createObjectStore('settings');db.createObjectStore('events',{keyPath:'id'});db.createObjectStore('saved',{keyPath:'id'})};r.onsuccess=()=>res(r.result)})}
function get(db,store,key){return new Promise((res,rej)=>{let r=db.transaction(store).objectStore(store).get(key);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function all(db,store){return new Promise((res,rej)=>{let r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
function write(db,items){return new Promise((res,rej)=>{let tx=db.transaction([...new Set(items.map(x=>x.store))],'readwrite');tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error||new Error('save aborted'));tx.onerror=()=>{};for(let x of items){let s=tx.objectStore(x.store);if(x.del)s.delete(x.key);else if(x.key!==undefined)s.put(x.value,x.key);else s.put(x.value)}})}

// Atomically delete result history and reset progress, while retaining starred problems and preferences.
function resetResults(db,prefs){return new Promise((res,rej)=>{
  const tx=db.transaction(['settings','events','saved'],'readwrite'), saved=tx.objectStore('saved');
  tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error||new Error('reset aborted'));tx.onerror=()=>{};
  const req=saved.getAll();req.onsuccess=()=>{
    saved.clear();for(const item of req.result){if(item.star)saved.put({...item,review:false,wrong:0,timeouts:0})}
    tx.objectStore('events').clear();tx.objectStore('settings').put(prefs,'prefs');
    tx.objectStore('settings').delete('testActive');tx.objectStore('settings').delete('testHistory');
  };
})}

const $=id=>document.getElementById(id), sleep=ms=>new Promise(r=>setTimeout(r,ms));
const uid=()=>crypto.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;
const feedback=createFeedback($('boardHost'),400);const mates=[3,5,7,9,11];
let manifest,db,prefs={mate:3,collection:'practical',collectionMates:{},timed:false,manualMode:null,source:'bank',positions:{},limits:normalizeLimits()},current=null,pos=null,node=null,attack=null,selected=null,last=null,busy=true,ended=false,assist=false,hadError=false,initialAt=0,firstElapsed=null,stepAt=0,trace=[],sessionId=null,tip=null,pending=null,saveMap=new Map(),queue=[],queueAt=0,cache=new Map(),failedSave=null,attemptTimed=false,attemptLimit=null;
const collectionNames={practical:'実戦詰将棋',hon:'本詰将棋'};
let testSession=null,testHistory=[],viewedTest=null,testReview=null,testTicker=null;
const collectionOf=record=>record?.collection==='hon'?'hon':'practical';
const progressKey=(d,collection=prefs.collection)=>collection==='hon'?`hon:${d}`:String(d);
const problemCount=(d,collection=prefs.collection)=>manifest?.[collection]?.[d]?.count||0;
const readPosition=(d=prefs.mate,collection=prefs.collection)=>prefs.positions[progressKey(d,collection)]||0;
function normalizePrefs(saved){
  const p={...prefs,...(saved&&typeof saved==='object'?saved:{}),limits:normalizeLimits(saved?.limits)};
  p.collection=collectionOf(p);p.source=['bank','review','star'].includes(p.source)?p.source:'bank';
  p.timed=Boolean(p.timed);p.manualMode=['continuous','deliberate'].includes(p.manualMode)?p.manualMode:null;
  p.positions={};for(const [k,v] of Object.entries(saved?.positions||{}))if(/^(?:hon:)?(?:3|5|7|9|11)$/.test(k)&&Number.isSafeInteger(v)&&v>=0)p.positions[k]=v;
  p.collectionMates={};for(const c of ['practical','hon'])if(problemCount(saved?.collectionMates?.[c],c))p.collectionMates[c]=saved.collectionMates[c];
  if(!mates.includes(p.mate)||!problemCount(p.mate,p.collection))p.mate=3;
  p.collectionMates[p.collection]=p.mate;return p;
}
function resolveSaved(record){
  const collection=collectionOf(record),d=record?.d;
  if(!mates.includes(d)||!problemCount(d,collection)||!['practical','hon',undefined].includes(record.collection))return null;
  let i=record.i;
  if(collection==='hon')i=manifest.hon[d].ids.indexOf(record.id);
  if(!Number.isInteger(i)||i<0||i>=problemCount(d,collection)||record.id!==key(d,i,collection))return null;
  return {...record,collection,i};
}
async function loadSaved(){return new Map((await all(db,'saved')).map(resolveSaved).filter(Boolean).map(x=>[x.id,x]));}
function setStatus(text){$('status').textContent=text}
function mode(){return testSession?'test':prefs.timed?'continuous':prefs.manualMode||defaultMode(prefs.mate)}
function refreshHeader(){
  const testing=Boolean(testSession),collection=testing?'hon':prefs.collection,mate=testing?testSession.mate:prefs.mate;
  $('heading').textContent=`${mate}手詰`;
  $('collectionBtn').textContent=collection==='hon'?'本詰':'実戦';
  $('collectionBtn').title=collectionNames[collection]+(testing?'':'（タップで切替）');
  $('collectionBtn').setAttribute('aria-label',`問題集：${collectionNames[collection]}${testing?'':'。タップで切替'}`);
  $('collectionBtn').disabled=testing||busy||settingsBusy||Boolean(failedSave);
  $('modeLabel').textContent=testing?'300問テスト':testReview?'テストの復習':prefs.timed?'時間制限':mode()==='continuous'?'連続練習':'じっくり';
  $('menu').setAttribute('aria-label',testing?'テストの操作':'設定');
  $('clockBtn').hidden=testing;
  $('clockBtn').setAttribute('aria-pressed',String(prefs.timed));$('clockBtn').title=prefs.timed?'時間制限 ON（タップで解除）':'時間制限 OFF（タップで開始）';
  $('continuous').classList.toggle('active',mode()==='continuous');$('deliberate').classList.toggle('active',mode()==='deliberate');
  $('continuous').disabled=testing||prefs.timed||settingsBusy;$('deliberate').disabled=testing||prefs.timed||settingsBusy;
  for(let [id,s] of [['bankMode','bank'],['reviewMode','review'],['starMode','star']])$(id).classList.toggle('active',prefs.source===s);
  for(const e of $('collections').children){const active=e.dataset.collection===collection;e.classList.toggle('active',active);e.setAttribute('aria-pressed',String(active));e.disabled=testing||settingsBusy;}
  for(let e of $('mates').children){const d=+e.dataset.mate;e.classList.toggle('active',d===mate);e.disabled=testing||settingsBusy||!problemCount(d);e.title=problemCount(d)?`${problemCount(d)}問`:'この問題集には未収録です';}
  $('collectionNote').textContent=prefs.collection==='hon'?'本詰将棋：'+mates.filter(d=>problemCount(d,'hon')).map(d=>`${d}手${problemCount(d,'hon')}問`).join('、')+'。'+mates.filter(d=>!problemCount(d,'hon')).map(d=>`${d}手`).join('・')+'詰は未収録です。':'実戦の局面から取り込んだ問題集です。';
  $('progress').textContent=testing?`${Math.min(testSession.index+1,TEST_SIZE)} / ${TEST_SIZE}`:prefs.source==='bank'?`${Math.min(readPosition()+1,problemCount(prefs.mate))} / ${problemCount(prefs.mate)}`:`${Math.min(queueAt+1,queue.length)} / ${queue.length}`;
  $('testElapsed').hidden=!testing;$('testElapsed').textContent=testing?formatTestTime(testElapsedMs(testSession)):'';
  if(testing)$('countdown').hidden=true;
  $('next').textContent=failedSave?'保存を再試行':testing?'正解で次へ':'次へ ›';
  if(testing){$('hint').disabled=$('answer').disabled=true;$('next').disabled=!failedSave;$('clockBtn').disabled=true;}
}

const clock=new FirstMoveClock({onTick(s){const el=$('countdown');el.hidden=Boolean(testSession)||!prefs.timed||s.phase!=='waiting';el.textContent=`${Math.ceil(s.remainingMs/1000)}秒`;el.classList.toggle('urgent',s.remainingMs<=2000)},onTimeout(data){if(busy||ended||current?.id!==data.problemId)return;firstElapsed=null;void outcome('timeout',null,data)}});
function paintPiece(pc,enemy=false,target=false){let ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 48 52');svg.setAttribute('class',['piece',enemy?'enemy':'',target?'king-target':'',pc.t[0]==='+'?'promoted':''].filter(Boolean).join(' '));let p=document.createElementNS(ns,'path');p.setAttribute('d','M24 3 L40 10 L44 48 L4 48 L8 10 Z');svg.append(p);let t=document.createElementNS(ns,'text');let l=labels[pc.t];t.setAttribute('x','24');t.setAttribute('y',l.length>1?'30':'34');if(l.length>1)t.style.fontSize='16px';t.textContent=l;svg.append(t);return svg;}
function render(){if(!pos)return;let b=$('board');let cells=[];for(let j=0;j<81;j++){let i=attack==='b'?j:80-j;let pc=pos.board[i],el=document.createElement('button');el.type='button';el.dataset.i=i;el.setAttribute('aria-label',coord(i)+(pc?`${pc.side===attack?'攻方':'玉方'}${labels[pc.t]}`:'空き'));el.setAttribute('role','gridcell');if(pc)el.append(paintPiece(pc,pc.side!==attack,pc.side!==attack&&pc.t==='K'));if(selected?.from===i)el.classList.add('selected');if(tip?.from===i||tip?.to===i)el.classList.add('hint');if(last===i)el.classList.add('last');if(selected&&pos.side===attack&&!busy&&!ended&&selected.from!==i&&[false,true].some(pro=>legal(pos,{...selected,to:i,pro})))el.classList.add('dest');cells.push(el)}b.replaceChildren(...cells);for(let [side,id] of [[other(attack),'defhand'],[attack,'atkhand']]){let host=$(id),lbl=document.createElement('span');lbl.className='side';lbl.textContent=side===attack?'攻方':'玉方';let h=[lbl];for(let t of types){let n=pos.hand[side][t]||0;if(!n)continue;let e=document.createElement('button');e.dataset.drop=t;e.setAttribute('aria-label',`${labels[t]} ${n}枚`);e.disabled=side!==attack||busy||ended||pos.side!==attack;if(selected?.drop===t&&side===attack)e.classList.add('selected');if(tip?.drop===t&&side===attack)e.classList.add('hint');e.append(paintPiece({t,side},side!==attack));if(n>1){let q=document.createElement('span');q.className='qty';q.textContent=n;e.append(q)}h.push(e)}if(h.length===1){let empty=document.createElement('span');empty.className='side';empty.textContent='持駒なし';h.push(empty)}host.replaceChildren(...h)}$('star').textContent=saveMap.get(current.id)?.star?'★':'☆';$('star').setAttribute('aria-pressed',String(Boolean(saveMap.get(current.id)?.star)));for(let x of ['retry','hint','answer','star','next'])$(x).disabled=busy; $('hint').disabled=busy||ended;$('clockBtn').disabled=busy||ended||!current;$('menu').disabled=busy;refreshHeader();}
function closeDialog(id){const d=$(id);if(d.open)d.close()}
function openDialog(id,pauses=true){if(pauses){clock.pause(id);if(busy){clock.resume(id);return}}if(!$(id).open)$(id).showModal()}
for(let id of ['menuDlg','answerDlg','testSetupDlg','testResultDlg'])$(id).addEventListener('close',()=>clock.resume(id));document.querySelectorAll('[data-close]').forEach(x=>x.onclick=()=>closeDialog(x.dataset.close));
document.addEventListener('visibilitychange',()=>{document.hidden?clock.pause('hidden'):clock.resume('hidden')});
function key(d,i,collection=prefs.collection){return collection==='hon'?manifest?.hon?.[d]?.ids?.[i]:`${d}-${i}`}
async function puzzle(d,i,collection=prefs.collection){
  if(!Number.isInteger(i)||i<0||i>=problemCount(d,collection))throw Error('問題番号が範囲外です');
  const chunk=Math.floor(i/50),k=`${collection}-${d}-${chunk}`,elementId=`${collection==='hon'?'hon-':''}bank-${d}-${chunk}`;
  if(!cache.has(k)){const r=document.getElementById(elementId);if(!r)throw Error('問題データが見つかりません：'+k);cache.set(k,JSON.parse(r.textContent));while(cache.size>4)cache.delete(cache.keys().next().value)}
  const x=cache.get(k)[i%50];if(!x)throw Error('問題番号が見つかりません');
  const id=key(d,i,collection);if(collection==='hon'&&x[2]?.id!==id)throw Error('本詰将棋の問題IDが一致しません');
  return {id,d,i,collection,sfen:x[0],tree:x[1],...(collection==='hon'?{meta:x[2]}:{})};
}
function prepareQueue(){queue=[...saveMap.values()].map(resolveSaved).filter(x=>x&&collectionOf(x)===prefs.collection&&x.d===prefs.mate&&x[prefs.source]).sort((a,b)=>a.i-b.i);queueAt=0}
async function persistPrefs(){await write(db,[{store:'settings',key:'prefs',value:prefs}])}
async function start({retry=false}={}){if(testSession)return startTestQuestion({restart:retry});busy=true;clock.dispose();feedback.clear();closeDialog('promoteDlg');pending=null;render();try{if(!retry){if(prefs.source==='bank'){let i=readPosition();if(i>=problemCount(prefs.mate)){i=0;prefs.positions[progressKey(prefs.mate)]=0;await persistPrefs()}current=await puzzle(prefs.mate,i)}else{let s=queue[queueAt];if(!s){current=null;ended=true;busy=false;pos=null;$('board').replaceChildren();$('defhand').replaceChildren();$('atkhand').replaceChildren();$('bootNotice').hidden=true;window.__tsumeBooted=true;setStatus(collectionNames[prefs.collection]+'：該当する問題はありません。設定から問題集に戻れます。');$('menu').disabled=false;$('clockBtn').disabled=true;for(let x of ['retry','hint','answer','star','next'])$(x).disabled=true;refreshHeader();return}current=await puzzle(s.d,s.i,collectionOf(s))}}pos=positionForPuzzle(current);node=current.tree;attack=pos.side;selected=last=tip=null;ended=false;assist=false;hadError=false;firstElapsed=null;trace=[];sessionId=uid();failedSave=null;attemptTimed=prefs.timed;attemptLimit=prefs.timed?prefs.limits[current.d]*1000:null;busy=false;render();fitBoard();$('bootNotice').hidden=true;window.__tsumeBooted=true;setStatus('攻方の手を指してください');clock.begin({problemId:current.id,mate:current.d,enabled:prefs.timed,ready:false,limitSeconds:prefs.limits[current.d]});if(document.hidden)clock.pause('hidden');const token=sessionId;requestAnimationFrame(()=>requestAnimationFrame(()=>{if(sessionId!==token)return;initialAt=stepAt=performance.now();clock.resume('loading')}));}catch(e){busy=false;ended=true;setStatus('問題読込エラー：'+e.message);window.tsumeBootError('問題読込エラー：'+e.message);$('menu').disabled=false;$('next').disabled=false}}
async function next(){if(testSession)return;if(prefs.source==='bank'){prefs.positions[progressKey(prefs.mate)]=readPosition()+1;await persistPrefs()}else queueAt++;await start()}
function moveInput(m){if(busy||ended||!current||pos.side!==attack)return;if(!legal(pos,m)){if(testSession)void testIllegalMove(m);else setStatus('その手は指せません');return}void submit(m)}
$('board').addEventListener('click',e=>{let c=e.target.closest('button[data-i]');if(!c||busy||ended||!pos||pos.side!==attack)return;let i=+c.dataset.i,pc=pos.board[i];tip=null;if(pc?.side===attack){selected=selected?.from===i?null:{from:i};render();return}if(!selected)return;if(selected.drop){moveInput({...selected,to:i,pro:false});return}let n={...selected,to:i,pro:false},y={...n,pro:true},ln=legal(pos,n),ly=legal(pos,y);if(ln&&ly){pending={n,y};openDialog('promoteDlg',false)}else if(ln||ly)moveInput(ln?n:y);else if(testSession)void testIllegalMove(n);else setStatus('その手は指せません')});
$('atkhand').addEventListener('click',e=>{let c=e.target.closest('button[data-drop]');if(!c||busy||ended)return;tip=null;selected=selected?.drop===c.dataset.drop?null:{drop:c.dataset.drop};render()});
for(let [id,k] of [['promote','y'],['noPromote','n']])$(id).onclick=()=>{let m=pending?.[k];pending=null;closeDialog('promoteDlg');if(m)moveInput(m)};$('cancelPromote').onclick=()=>{pending=null;closeDialog('promoteDlg')};$('promoteDlg').addEventListener('cancel',()=>{pending=null});
async function submit(m){if(busy||ended||!legal(pos,m))return;let isFirst=firstElapsed===null&&trace.length===0;if(isFirst){if(!clock.confirmFirstMove())return;firstElapsed=attemptTimed?clock.snapshot().firstMoveElapsedMs:Math.round(performance.now()-initialAt)}let code=encode(m),branch=node[1].find(x=>x[0]===code);let rec={move:code,position:sfen(pos),thinkMs:Math.round(performance.now()-stepAt),correct:Boolean(branch)};trace.push(rec);selected=tip=null;if(!branch){hadError=true;await outcome('wrong',rec);return}busy=true;pos=apply(pos,m);node=branch[1];last=m.to;render();if(node[0]===0){await outcome('correct',rec);return}await sleep(testSession?70:140);let best=node[1].reduce((a,b)=>!a||b[1][0]>a[1][0]?b:a,null);if(!best){setStatus('解答データ不整合');busy=false;render();return}trace.push({move:best[0],position:sfen(pos),defense:true});last=decode(best[0]).to;pos=apply(pos,best[0]);node=best[1];if(testSession){await persistTestMoves();if(failedSave)return;}busy=false;stepAt=performance.now();render();setStatus('次の王手を指してください')}
async function outcome(kind,rec,timeoutData){if(ended||!current)return;if(testSession)return testOutcome(kind,rec);busy=true;pending=null;closeDialog('promoteDlg');clock.finish();if(kind!=='correct')hadError=true;let old=saveMap.get(current.id)||{id:current.id,d:current.d,i:current.i,collection:current.collection,review:false,star:false,wrong:0,timeouts:0};let saved={...old};if(kind!=='correct'){saved.review=true;saved.wrong++;if(kind==='timeout')saved.timeouts++}let event={id:uid(),sessionId,problemId:current.id,d:current.d,index:current.i,collection:current.collection,theme:current.meta?.theme||null,tags:current.meta?.tags||[],sfen:current.sfen,kind,timestamp:new Date().toISOString(),timed:attemptTimed,firstMoveLimitMs:attemptLimit,firstMoveElapsedMs:firstElapsed,elapsedAtTimeoutMs:timeoutData?.elapsedAtTimeoutMs??null,elapsedMs:Math.max(0,Math.round(performance.now()-initialAt)),assisted:assist||hadError,trace:[...trace],wrongMove:rec?.correct===false?rec.move:null};let advance=mode()==='continuous'||kind==='timeout';let finish=kind==='correct'||advance;let nextPrefs=JSON.parse(JSON.stringify(prefs));if(advance&&prefs.source==='bank')nextPrefs.positions[progressKey(prefs.mate)]=readPosition()+1;let items=[{store:'events',value:event}];if(kind!=='correct')items.push({store:'saved',value:saved});if(advance&&prefs.source==='bank')items.push({store:'settings',key:'prefs',value:nextPrefs});const show=feedback.show(kind);render();setStatus(kind==='correct'?'正解':kind==='timeout'?'時間切れ・要復習':'不正解・要復習');let save=async()=>{await write(db,items);prefs=nextPrefs;if(kind!=='correct')saveMap.set(current.id,saved);failedSave=null;await show;if(advance){if(prefs.source!=='bank')queueAt++;await start()}else{busy=false;ended=finish;render();setStatus(kind==='correct'?'正解！ 次の問題へ':'要復習に保存しました。考え直せます。');if(!ended)stepAt=performance.now()}};try{await save()}catch(e){await show;failedSave=save;busy=false;ended=true;render();setStatus('保存に失敗しました。「次へ」で再試行します');$('next').disabled=false}}
$('clockBtn').onclick=async()=>{if(testSession)return;if(busy||ended||!current)return;const nextTimed=!prefs.timed;const snapshot=clock.setEnabled(nextTimed);if(busy||snapshot.phase==='timeout')return;prefs.timed=nextTimed;prefs.manualMode=null;if(firstElapsed===null&&trace.length===0){attemptTimed=prefs.timed;attemptLimit=prefs.timed?prefs.limits[current.d]*1000:null;if(prefs.timed){initialAt=stepAt=performance.now()}}$('countdown').hidden=!prefs.timed||snapshot.phase!=='waiting';$('countdown').textContent=`${Math.ceil(snapshot.remainingMs/1000)}秒`;refreshHeader();await persistPrefs().catch(()=>setStatus('設定を保存できませんでした'))};
$('retry').onclick=()=>{if(busy||!current||failedSave)return;if(testSession){void startTestQuestion({restart:true});return;}let errored=hadError,used=assist;void start({retry:true}).then(()=>{hadError=errored;assist=used||errored})};
$('next').onclick=async()=>{if(failedSave){busy=true;try{await failedSave()}catch(e){busy=false;setStatus('保存に失敗しました。もう一度お試しください')}return}if(busy||testSession)return;busy=true;clock.finish();try{await next()}catch(e){busy=false;setStatus(e.message)}};
$('hint').onclick=()=>{if(testSession)return;if(busy||ended||!node?.[1]?.length)return;assist=true;tip=decode(node[1][0][0]);render();setStatus('ヒント：'+notation(pos,node[1][0][0]))};
$('answer').onclick=()=>{
  if(busy||!current||testSession)return;assist=true;let p=positionForPuzzle(current),n=current.tree,a=[];
  while(n[0]>0&&n[1].length){let x=p.side===attack?n[1][0]:n[1].reduce((a,b)=>b[1][0]>a[1][0]?b:a);a.push(notation(p,x[0]));p=apply(p,x[0]);n=x[1]}
  const text=$('answerText');text.replaceChildren();const solution=document.createElement('p');solution.textContent=a.map((x,i)=>`${i+1}. ${x}`).join('　')+'　まで。ほかの最短正解も採点対象です。';text.append(solution);
  if(current.collection==='hon'){
    const title=document.createElement('b');title.textContent=current.meta.theme||'本詰将棋';text.append(title);
    for(const value of [current.meta.teaching_note,...(current.meta.commentary_notes||[])])if(typeof value==='string'&&value){const p=document.createElement('p');p.textContent=value;text.append(p)}
    const note=document.createElement('p');note.className='note';note.textContent=`問題ID：${current.id}。作意・変化を検査済み。`;text.append(note);
  }
  openDialog('answerDlg');
};
$('star').onclick=async()=>{
  if(busy||!current)return;const problemId=current.id,previous=saveMap.get(problemId);
  const saved={...(previous||{id:problemId,d:current.d,i:current.i,collection:current.collection,review:false,wrong:0,timeouts:0})};saved.star=!saved.star;
  // Update the in-memory record before starting the transaction so that a
  // simultaneous timeout/error preserves the newly selected bookmark.
  saveMap.set(problemId,saved);render();
  try{await write(db,[{store:'saved',value:saved}])}
  catch(e){
    if(saveMap.get(problemId)===saved){if(previous)saveMap.set(problemId,previous);else saveMap.delete(problemId)}
    if(current?.id===problemId)render();setStatus('保存できませんでした');
  }
};
async function showStats(){let es=await all(db,'events');let rows=mates.map(d=>{let a=es.filter(x=>collectionOf(x)===prefs.collection&&x.d===d),ok=a.filter(x=>x.kind==='correct'&&!x.assisted).length,err=a.filter(x=>x.kind==='wrong').length,to=a.filter(x=>x.kind==='timeout').length,rv=[...saveMap.values()].filter(x=>collectionOf(x)===prefs.collection&&x.d===d&&x.review).length;return `<tr><td>${d}手</td><td>${ok}</td><td>${err}</td><td>${to}</td><td>${rv}</td></tr>`});$('stats').innerHTML='<b>'+collectionNames[prefs.collection]+'の成績</b><table><thead><tr><th>手数</th><th>自力正解</th><th>誤答</th><th>時間切れ</th><th>要復習</th></tr></thead><tbody>'+rows.join('')+'</tbody></table>'+(current&&saveMap.get(current.id)?.review?'<p><button id="clearReview">この問題の要復習を解除</button></p>':'');let c=$('clearReview');if(c)c.onclick=async()=>{let s={...saveMap.get(current.id),review:false};await write(db,[{store:'saved',value:s}]);saveMap.set(s.id,s);await showStats()}};
$('menu').onclick=()=>{if(busy||failedSave||settingsBusy)return;if(testSession){showTestControl();return;}openDialog('menuDlg');if(!$('menuDlg').open)return;refreshHeader();fillLimits();$('limitMessage').textContent='';void showStats().catch(()=>setStatus('成績を読み込めません'))};
async function change(options={}){
  if(busy||failedSave||settingsBusy||testSession)return;
  testReview=null;
  const collection=options.collection??prefs.collection;
  if(!Object.hasOwn(collectionNames,collection))return;
  const switching=collection!==prefs.collection;
  let mate=options.mate??(switching?(prefs.collectionMates[collection]||prefs.mate):prefs.mate);
  if(!problemCount(mate,collection)){if(options.mate!==undefined)return;mate=3;}
  const source=options.source??prefs.source;if(!['bank','review','star'].includes(source))return;
  const nextPrefs=JSON.parse(JSON.stringify(prefs));nextPrefs.collectionMates[prefs.collection]=prefs.mate;
  Object.assign(nextPrefs,{mate,source,collection});nextPrefs.collectionMates[collection]=mate;
  if(!switching)nextPrefs.manualMode=null;
  clock.pause('changing');if(busy){clock.resume('changing');return}busy=true;setSettingsBusy(true);refreshHeader();
  try{
    await write(db,[{store:'settings',key:'prefs',value:nextPrefs}]);prefs=nextPrefs;clock.dispose();closeDialog('menuDlg');
    if(source!=='bank')prepareQueue();await start();
  }catch(e){busy=false;clock.resume('changing');render();setStatus('設定を保存できませんでした。もう一度お試しください。')}
  finally{setSettingsBusy(false)}
}
$('collectionBtn').onclick=()=>{void change({collection:prefs.collection==='hon'?'practical':'hon'})};
for(const el of $('collections').children)el.onclick=()=>{void change({collection:el.dataset.collection})};
for(let d of mates){let b=document.createElement('button');b.textContent=`${d}手`;b.dataset.mate=d;b.onclick=()=>{void change({mate:d})};$('mates').append(b)}for(let [id,source] of [['bankMode','bank'],['reviewMode','review'],['starMode','star']])$(id).onclick=()=>{void change({source})};for(let id of ['continuous','deliberate'])$(id).onclick=()=>{if(!prefs.timed&&!settingsBusy){prefs.manualMode=id;refreshHeader();void persistPrefs()}};
async function exportRecords(){return {format:'tsume-standalone-v1',version:3,prefs,events:await all(db,'events'),saved:await all(db,'saved'),testHistory,activeTest:testSession}}
$('export').onclick=async()=>{if(settingsBusy)return;let obj=await exportRecords();let blob=new Blob([JSON.stringify(obj)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`tsume-records-${new Date().toISOString().slice(0,10)}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)};
async function importRecords(o){
  if(o.format!=='tsume-standalone-v1'||!Array.isArray(o.events)||!Array.isArray(o.saved))throw Error('この独立版の成績ファイルではありません');
  const items=[];let eventCount=0,savedCount=0;
  for(const ev of o.events){
    if(!ev||typeof ev.id!=='string'||!mates.includes(ev.d)||!['practical','hon',undefined].includes(ev.collection))continue;
    const collection=collectionOf(ev);
    if(collection==='hon'&&!manifest.hon[ev.d]?.ids?.includes(ev.problemId))continue;
    items.push({store:'events',value:{...ev,collection}});eventCount++;
  }
  for(const record of o.saved){
    let s=resolveSaved(record);if(!s)continue;const a=saveMap.get(s.id);
    s={...s,review:Boolean(s.review||a?.review),star:Boolean(s.star||a?.star),wrong:Math.max(Number(s.wrong)||0,Number(a?.wrong)||0),timeouts:Math.max(Number(s.timeouts)||0,Number(a?.timeouts)||0)};
    items.push({store:'saved',value:s});savedCount++;
  }
  const historyById=new Map(testHistory.map(x=>[x.id,x]));let testCount=0;
  for(const raw of Array.isArray(o.testHistory)?o.testHistory:[]){
    const result=validateTestSession(raw,testIds(raw?.mate));
    if(result&&result.status!=='active'&&!historyById.has(result.id)){historyById.set(result.id,result);testCount++;}
  }
  const mergedHistory=[...historyById.values()];
  if(testCount)items.push({store:'settings',key:'testHistory',value:mergedHistory});
  const incomingActive=validateTestSession(o.activeTest,testIds(o.activeTest?.mate));
  const restoreActive=!testSession&&incomingActive?.status==='active'&&!historyById.has(incomingActive.id);
  if(restoreActive)items.push({store:'settings',key:'testActive',value:incomingActive});
  if(items.length)await write(db,items);saveMap=await loadSaved();testHistory=mergedHistory;
  if(restoreActive){testSession=incomingActive;clock.dispose();closeDialog('menuDlg');beginTestTicker();await startTestQuestion();}
  return {events:eventCount,saved:savedCount,tests:testCount,activeTestRestored:Boolean(restoreActive)};
}
$('import').onchange=async(e)=>{let file=e.target.files[0];if(!file||settingsBusy)return;setSettingsBusy(true);try{await importRecords(JSON.parse(await file.text()));await showStats();setStatus('両方の問題集の成績を読み込みました')}catch(err){setStatus('読み込めません：'+err.message)}finally{e.target.value='';setSettingsBusy(false)}};
// Settings changes and destructive reset are serialized while a dialog is open.
let settingsBusy=false;
function setSettingsBusy(value){settingsBusy=value;$('menuDlg').querySelectorAll('button,input').forEach(el=>el.disabled=value);if(!value)refreshHeader();}
$('menuDlg').addEventListener('cancel',e=>{if(settingsBusy)e.preventDefault()});
for(const d of mates){const row=document.createElement('label');row.className='limit-row';const title=document.createElement('span');title.textContent=d+'手詰';const input=document.createElement('input');input.type='number';input.inputMode='numeric';input.min='1';input.max='300';input.step='1';input.id='limit-'+d;input.setAttribute('aria-label',d+'手詰の制限時間（秒）');const unit=document.createElement('span');unit.textContent='秒';row.append(title,input,unit);$('limitFields').append(row)}
function fillLimits(values=prefs.limits){for(const d of mates)$('limit-'+d).value=values[d]}
$('defaultLimits').onclick=()=>{fillLimits(LIMIT_SECONDS);$('limitMessage').textContent='初期値を入力しました。保存すると反映されます。'};
$('saveLimits').onclick=async()=>{
  if(settingsBusy)return;const limits=Object.fromEntries(mates.map(d=>[d,$('limit-'+d).valueAsNumber]));
  if(!mates.every(d=>validLimit(limits[d]))){$('limitMessage').textContent='すべて1〜300秒の整数を入力してください。';return}
  const changed=mates.some(d=>limits[d]!==prefs.limits[d]);if(!changed){$('limitMessage').textContent='変更はありません。';return}
  const nextPrefs={...prefs,limits};setSettingsBusy(true);
  try{await write(db,[{store:'settings',key:'prefs',value:nextPrefs}]);const changedCurrent=current&&limits[current.d]!==prefs.limits[current.d];prefs=nextPrefs;
    if(changedCurrent&&!ended&&firstElapsed===null&&trace.length===0&&clock.snapshot().phase==='waiting'){
      clock.setLimitSeconds(limits[current.d]);attemptLimit=prefs.timed?limits[current.d]*1000:null;
    }
    $('limitMessage').textContent='制限時間を保存しました。';
  }catch(e){$('limitMessage').textContent='保存できませんでした。もう一度お試しください。'}finally{setSettingsBusy(false)}
};
$('resetOpen').onclick=()=>{if(settingsBusy)return;$('resetConfirmText').value='';$('resetMessage').textContent='';$('resetExecute').disabled=true;$('resetDlg').showModal();};
$('resetConfirmText').oninput=()=>{$('resetExecute').disabled=settingsBusy||$('resetConfirmText').value.trim()!=='リセット'};
$('resetCancel').onclick=()=>{if(!settingsBusy)closeDialog('resetDlg')};
$('resetDlg').addEventListener('cancel',e=>{if(settingsBusy)e.preventDefault()});
$('resetExecute').onclick=async()=>{
  if(settingsBusy||$('resetConfirmText').value.trim()!=='リセット')return;
  setSettingsBusy(true);$('resetCancel').disabled=$('resetConfirmText').disabled=$('resetExecute').disabled=true;
  const nextPrefs={...prefs,source:'bank',positions:{}};let resetDone=false;
  try{await resetResults(db,nextPrefs);resetDone=true;testSession=null;testHistory=[];testReview=null;prefs=nextPrefs;saveMap=new Map([...saveMap].filter(([,s])=>s.star).map(([id,s])=>[id,{...s,review:false,wrong:0,timeouts:0}]));queue=[];queueAt=0;clock.dispose();busy=true;closeDialog('resetDlg');closeDialog('menuDlg');await start();setStatus('成績をリセットしました。最初の問題から開始します。')}
  catch(e){$('resetMessage').textContent=resetDone?'成績の消去は完了しましたが、画面の更新に失敗しました。ページを再読み込みしてください。':'リセットできませんでした。成績は変更していません。';}
  finally{setSettingsBusy(false);$('resetCancel').disabled=$('resetConfirmText').disabled=false;$('resetExecute').disabled=resetDone||$('resetConfirmText').value.trim()!=='リセット'}
};
// The test uses the existing database, without changing practice positions or preferences.
function testIds(mate){return manifest?.hon?.[mate]?.ids||[];}
function testSavedItem(){return saveMap.get(current.id)||{id:current.id,d:current.d,i:current.i,collection:'hon',review:false,star:false,wrong:0,timeouts:0};}
function testMovePrefix(){return trace.filter(x=>x.correct||x.defense).map(x=>x.move);}
function tickTest(){if(testSession){$('testElapsed').textContent=formatTestTime(testElapsedMs(testSession));if($('testControlDlg').open)$('testControlTime').textContent=formatTestTime(testElapsedMs(testSession));}}
function beginTestTicker(){if(testTicker!==null)clearInterval(testTicker);testTicker=setInterval(tickTest,200);tickTest();}
function endTestTicker(){if(testTicker!==null)clearInterval(testTicker);testTicker=null;}
function testSaveFailure(retry){failedSave=retry;busy=false;ended=true;render();setStatus('記録を保存できません。「保存を再試行」を押してください。');}
async function startTest(mate){
  if(busy||settingsBusy||failedSave||testSession)return;
  const created=createTestSession({id:uid(),mate:Number(mate),ids:testIds(Number(mate))});
  busy=true;setSettingsBusy(true);$('testSetupMessage').textContent='';
  try{
    await write(db,[{store:'settings',key:'testActive',value:created}]);
    testSession=created;testReview=null;clock.dispose();closeDialog('testSetupDlg');closeDialog('menuDlg');
    beginTestTicker();await startTestQuestion();
  }catch(e){busy=false;$('testSetupMessage').textContent='テストを開始できません：'+e.message;render();}
  finally{setSettingsBusy(false);}
}
async function startTestQuestion({restart=false}={}){
  if(!testSession||testSession.status!=='active')return;
  busy=true;clock.dispose();feedback.clear();pending=null;closeDialog('promoteDlg');render();
  try{
    if(restart){
      const clean={...testSession,moves:[],updatedAt:Date.now()};
      const saveRestart=async()=>{await write(db,[{store:'settings',key:'testActive',value:clean}]);testSession=clean;failedSave=null;await startTestQuestion();};
      try{await saveRestart();}catch(e){testSaveFailure(saveRestart);}
      return;
    }
    const id=testSession.order[testSession.index],i=testIds(testSession.mate).indexOf(id);
    current=await puzzle(testSession.mate,i,'hon');pos=positionForPuzzle(current);node=current.tree;attack=pos.side;
    trace=[];last=null;
    for(const code of testSession.moves){
      const branch=node[1].find(x=>x[0]===code);
      if(!branch||!legal(pos,decode(code)))throw Error('途中局面を復元できません。テストの操作から中止できます。');
      trace.push({move:code,position:sfen(pos),...(pos.side===attack?{correct:true,thinkMs:0}:{defense:true})});
      last=decode(code).to;pos=apply(pos,code);node=branch[1];
    }
    selected=tip=null;ended=false;assist=false;hadError=testSession.currentErrors>0;
    firstElapsed=trace.length?0:null;sessionId=uid();failedSave=null;attemptTimed=false;attemptLimit=null;
    initialAt=stepAt=performance.now();busy=false;render();fitBoard();$('bootNotice').hidden=true;window.__tsumeBooted=true;
    setStatus(hadError?'同じ問題を続けてください。正解すると次へ進みます。':'攻方の手を指してください');
    clock.begin({problemId:current.id,mate:current.d,enabled:false,ready:false,limitSeconds:prefs.limits[current.d]});
    const token=sessionId;requestAnimationFrame(()=>requestAnimationFrame(()=>{if(sessionId===token)clock.resume('loading')}));
  }catch(e){busy=false;ended=true;render();setStatus(e.message);$('menu').disabled=false;refreshHeader();}
}
async function persistTestMoves(){
  if(!testSession)return;
  const nextTest={...testSession,moves:testMovePrefix(),updatedAt:Date.now()};
  const save=async()=>{await write(db,[{store:'settings',key:'testActive',value:nextTest}]);testSession=nextTest;failedSave=null;busy=false;ended=false;render();setStatus('次の王手を指してください');};
  try{await save();}catch(e){testSaveFailure(save);}
}
async function testIllegalMove(m){
  if(!testSession||busy||ended)return;
  const rec={move:encode(m),position:sfen(pos),correct:false,illegal:true,thinkMs:Math.round(performance.now()-stepAt)};
  trace.push(rec);selected=tip=null;await testOutcome('wrong',rec);
}
async function testOutcome(kind,rec){
  if(!testSession||busy&&ended)return;
  busy=true;pending=null;closeDialog('promoteDlg');selected=tip=null;
  const now=Date.now(),previous=testSession,correct=kind==='correct';
  let nextTest=correct?completeTestQuestion(previous,now):recordTestError(previous,now);
  if(!correct){hadError=true;nextTest.moves=testMovePrefix();}
  const finished=nextTest.status==='completed';
  const history=finished?[...testHistory.filter(x=>x.id!==nextTest.id),nextTest]:testHistory;
  const saved={...testSavedItem()};if(!correct){saved.review=true;saved.wrong=(saved.wrong||0)+1;}
  const event={id:uid(),sessionId,problemId:current.id,d:current.d,index:current.i,collection:'hon',
    testId:previous.id,practice:'test300',theme:current.meta?.theme||null,tags:current.meta?.tags||[],sfen:current.sfen,
    kind:correct?'correct':'wrong',timestamp:new Date(now).toISOString(),timed:false,firstMoveLimitMs:null,
    firstMoveElapsedMs:firstElapsed,elapsedMs:Math.max(0,now-previous.questionStartedAt),
    assisted:previous.currentErrors>0||!correct,trace:[...trace],wrongMove:correct?null:rec?.move||null};
  const items=[{store:'events',value:event},finished?{store:'settings',key:'testActive',del:true}:{store:'settings',key:'testActive',value:nextTest}];
  if(!correct)items.push({store:'saved',value:saved});
  if(finished)items.push({store:'settings',key:'testHistory',value:history});
  const show=feedback.show(correct?'correct':'wrong',correct?140:280);render();
  setStatus(correct?'正解':'不正解。同じ問題を続けてください。');
  const save=async()=>{
    await write(db,items);testSession=finished?null:nextTest;testHistory=history;failedSave=null;
    if(!correct)saveMap.set(current.id,saved);
    if(finished){endTestTicker();clock.finish();}
    await show;
    if(finished){await start();showTestResults(nextTest);}
    else if(correct){await startTestQuestion();}
    else{busy=false;ended=false;stepAt=performance.now();render();setStatus('× 同じ問題を続けてください。正解すると次へ進みます。');}
  };
  try{await save();}catch(e){await show;testSaveFailure(save);}
}
function testMetric(label,value){const box=document.createElement('div');box.className='test-metric';const small=document.createElement('span');small.textContent=label;const strong=document.createElement('strong');strong.textContent=value;box.append(small,strong);return box;}
function showTestResults(result){
  if(!result||testSession)return;
  viewedTest=result;const summary=testSummary(result),box=$('testSummary');box.replaceChildren();
  $('testResultTitle').textContent=`${result.mate}手詰・${summary.completed?'300問テスト結果':'中止したテスト'}`;
  box.append(testMetric('総所要時間',formatTestTime(summary.elapsedMs)),testMetric('解き終えた問題',`${summary.answered} / 300問`),
    testMetric('誤答なし',`${summary.clean}問`),testMetric('間違えた問題',`${summary.wrongQuestions}問`));
  $('testResultNote').textContent=`誤答操作は計${summary.wrongAttempts}回。1問で何度間違えても、間違えた問題数は1問です。`+
    (summary.meanMs!==null?`1問平均${(summary.meanMs/1000).toFixed(1)}秒。`:'')+
    '総時間には、解答操作・やり直し・画面を閉じていた時間を含みます。';
  const rows=$('testMistakeRows');rows.replaceChildren();
  for(const [i,item] of summary.mistakes.entries()){
    const row=document.createElement('tr');
    for(const value of [String(item.order),`第${testIds(result.mate).indexOf(item.id)+1}問`,`${item.errors}回`]){const cell=document.createElement('td');cell.textContent=value;row.append(cell);}
    const action=document.createElement('td'),button=document.createElement('button');button.type='button';button.textContent='復習';
    button.setAttribute('aria-label',`${result.mate}手詰 第${testIds(result.mate).indexOf(item.id)+1}問を復習`);
    button.onclick=()=>{void reviewTestMistakes(result,i)};action.append(button);row.append(action);rows.append(row);
  }
  $('testMistakeTable').hidden=summary.mistakes.length===0;
  $('testNoMistakes').hidden=summary.mistakes.length!==0;
  $('testNoMistakes').textContent=summary.completed?'全300問を誤答なしで解けました。':'ここまで誤答はありません。';
  $('testReviewAll').hidden=summary.mistakes.length===0;
  openDialog('testResultDlg');
}
function renderTestHistory(){
  const host=$('testHistory');host.replaceChildren();
  if(!testHistory.length){const p=document.createElement('p');p.textContent='完了したテストの記録がここに残ります。';host.append(p);return;}
  for(const result of [...testHistory].sort((a,b)=>b.startedAt-a.startedAt)){
    const summary=testSummary(result),button=document.createElement('button');button.type='button';button.className='test-history-item';
    button.textContent=`${new Date(result.startedAt).toLocaleString('ja-JP')}　${result.mate}手　${summary.completed?'完了':`${summary.answered}/300問で中止`}　${formatTestTime(summary.elapsedMs)}　誤答${summary.wrongQuestions}問`;
    button.onclick=()=>{closeDialog('testSetupDlg');showTestResults(result);};host.append(button);
  }
}
function showTestSetup(){
  if(testSession||busy||failedSave||settingsBusy)return;
  closeDialog('menuDlg');$('testSetupMessage').textContent='';
  for(const button of $('testStarts').children)button.disabled=testIds(+button.dataset.testMate).length!==TEST_SIZE;
  renderTestHistory();openDialog('testSetupDlg');
}
function showTestControl(){
  if(!testSession||busy||failedSave)return;
  $('testControlProgress').textContent=`${testSession.mate}手詰：${testSession.index} / 300問を完了。誤答のある問題は${testSummary(testSession).wrongQuestions}問です。`;
  $('testStopConfirm').hidden=true;tickTest();openDialog('testControlDlg',false);
}
async function stopCurrentTest(){
  if(!testSession||busy||failedSave)return;
  busy=true;$('testStopExecute').disabled=true;
  const stopped=stopTestSession(testSession),history=[...testHistory.filter(x=>x.id!==stopped.id),stopped];
  try{
    await write(db,[{store:'settings',key:'testActive',del:true},{store:'settings',key:'testHistory',value:history}]);
    testSession=null;testHistory=history;endTestTicker();closeDialog('testControlDlg');await start();showTestResults(stopped);
  }catch(e){busy=false;$('testControlProgress').textContent='中止結果を保存できませんでした。もう一度お試しください。';}
  finally{$('testStopExecute').disabled=false;}
}
async function reviewTestMistakes(result,at=0){
  if(testSession||busy||failedSave)return;
  const mistakes=testSummary(result).mistakes;if(!mistakes.length)return;
  busy=true;clock.dispose();closeDialog('testResultDlg');closeDialog('testSetupDlg');
  const nextPrefs={...prefs,collection:'hon',mate:result.mate,source:'review',collectionMates:{...prefs.collectionMates,hon:result.mate}};
  try{
    await write(db,[{store:'settings',key:'prefs',value:nextPrefs}]);prefs=nextPrefs;testReview=result.id;
    queue=mistakes.map(x=>({id:x.id,d:result.mate,i:testIds(result.mate).indexOf(x.id),collection:'hon',review:true}));queueAt=at;await start();
  }catch(e){busy=false;setStatus('復習を開始できません：'+e.message);render();}
}
$('testOpen').onclick=showTestSetup;
for(const button of $('testStarts').children)button.onclick=()=>{void startTest(+button.dataset.testMate)};
$('testStopOpen').onclick=()=>{$('testStopConfirm').hidden=false;};
$('testStopExecute').onclick=()=>{void stopCurrentTest()};
$('testReviewAll').onclick=()=>{if(viewedTest)void reviewTestMistakes(viewedTest)};
$('testAgain').onclick=()=>{closeDialog('testResultDlg');showTestSetup();};
// Board fits measured available space; explicit pixel sizing avoids intrinsic grid width expanding the arena in iOS Safari.
const arena=$('arena'), host=$('boardHost');
function fitBoard(){const cs=getComputedStyle(arena),gap=parseFloat(cs.gap)||0,def=$('defhand'),atk=$('atkhand');const landscape=cs.flexDirection==='row';const width=arena.clientWidth,height=arena.clientHeight;const size=landscape?Math.min(width-def.offsetWidth-atk.offsetWidth-2*gap,height):Math.min(width,height-def.offsetHeight-atk.offsetHeight-2*gap);host.style.setProperty('--board-size',Math.max(1,Math.floor(size))+'px');}
if(typeof ResizeObserver==='function'){const observer=new ResizeObserver(fitBoard);for(const el of [arena,$('defhand'),$('atkhand')])observer.observe(el);}window.addEventListener('resize',fitBoard);fitBoard();
if(window.__TSUME_TEST__){window.__tsumeTest={
  ready:false,
  startTest,stopCurrentTest,testSummary,showTestResults,reviewTestMistakes,testHistory:()=>testHistory,testActive:()=>testSession,
  state:()=>JSON.parse(JSON.stringify({prefs,current,pos,node,attack,queue,queueAt,busy,ended,assist,hadError,mode:mode(),clock:clock.snapshot(),saved:[...saveMap.values()],testSession,testReview,testHistory})),
  change,puzzle,start,next,submit:move=>submit(typeof move==='string'?decode(move):move),
  exportRecords,importRecords,showStats,records:()=>all(db,'events'),saved:()=>all(db,'saved'),
  persistPrefs,prepareQueue,key,progressKey,collectionOf,problemCount,clock,
};}
try{
  db=await openStore();
  const honManifest=JSON.parse($('hon-manifest').textContent);
  manifest={practical:{"3":{"count":3000,"chunks":60},"5":{"count":3000,"chunks":60},"7":{"count":3000,"chunks":60},"9":{"count":1000,"chunks":20},"11":{"count":1000,"chunks":20}},hon:honManifest.mates};
  prefs=normalizePrefs(await get(db,'settings','prefs'));saveMap=await loadSaved();
  const storedHistory=await get(db,'settings','testHistory');
  testHistory=(Array.isArray(storedHistory)?storedHistory:[]).map(x=>validateTestSession(x,testIds(x?.mate))).filter(x=>x&&x.status!=='active');
  const storedTest=await get(db,'settings','testActive');
  const resumed=validateTestSession(storedTest,testIds(storedTest?.mate));
  if(resumed?.status==='active'){testSession=resumed;beginTestTicker();}
  if(prefs.source!=='bank')prepareQueue();await start();
  if(window.__tsumeTest)window.__tsumeTest.ready=true;
  if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js?v=7',{updateViaCache:'none'}).catch(()=>{});
}catch(e){setStatus('開始できません：'+e.message);window.tsumeBootError('開始できません：'+e.message);$('menu').disabled=true}

})().catch(function(e){window.tsumeBootError(e.message||e);});
