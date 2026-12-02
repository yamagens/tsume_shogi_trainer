import assert from 'node:assert/strict';
import {FirstMoveClock,LIMIT_SECONDS,practiceMode,normalizeLimits,validLimit} from './first-move-clock.mjs';
let time=0,seq=0,queue=new Map(),errors=[];
const clock=new FirstMoveClock({now:()=>time,schedule:(fn,ms)=>{let id=++seq;queue.set(id,{fn,t:time+ms});return id;},cancel:id=>queue.delete(id),onTimeout:e=>errors.push(e)});
function advance(ms){const end=time+ms;while(true){const n=[...queue].sort((a,b)=>a[1].t-b[1].t)[0];if(!n||n[1].t>end)break;queue.delete(n[0]);time=n[1].t;n[1].fn();}time=end;}
for(const [mate,limit] of Object.entries(LIMIT_SECONDS)){
  clock.begin({problemId:`m${mate}`,mate,enabled:true});advance(limit*1000-1);assert.equal(clock.snapshot().phase,'waiting');assert.equal(clock.confirmFirstMove(),true);assert.equal(clock.snapshot().firstMoveElapsedMs,limit*1000-1);advance(60000);assert.equal(clock.snapshot().phase,'confirmed');
  clock.begin({problemId:`late${mate}`,mate,enabled:true});const before=errors.length;advance(limit*1000);assert.equal(clock.snapshot().phase,'timeout');assert.equal(errors.length,before+1);assert.equal(errors.at(-1).problemId,`late${mate}`);assert.equal(clock.confirmFirstMove(),false);advance(60000);assert.equal(errors.length,before+1);
  assert.equal(practiceMode(mate,true),'continuous');assert.equal(practiceMode(mate,false),Number(mate)<=7?'continuous':'deliberate');
}
clock.begin({problemId:'load',mate:3,enabled:true,ready:false});advance(8000);assert.equal(clock.snapshot().remainingMs,6000);clock.resume('loading');advance(2000);clock.pause('menu');clock.pause('hidden');advance(10000);assert.equal(clock.snapshot().remainingMs,4000);clock.resume('menu');advance(10000);assert.equal(clock.snapshot().remainingMs,4000);clock.resume('hidden');advance(4000);assert.equal(clock.snapshot().phase,'timeout');
clock.begin({problemId:'toggle',mate:5,enabled:true});advance(4000);clock.setEnabled(false);advance(10000);assert.equal(clock.snapshot().phase,'waiting');clock.setEnabled(true);assert.equal(clock.snapshot().remainingMs,10000);advance(1000);assert(clock.confirmFirstMove());clock.setEnabled(false);clock.setEnabled(true);advance(20000);assert.equal(clock.snapshot().phase,'confirmed');
clock.begin({problemId:'old',mate:3,enabled:true});advance(4000);clock.begin({problemId:'new',mate:7,enabled:true});advance(1000);assert.equal(clock.snapshot().remainingMs,14000);assert.equal(clock.snapshot().phase,'waiting');
// A delayed browser timer must not allow a late first move.
const count=errors.length;time+=15000;assert.equal(clock.confirmFirstMove(),false);assert.equal(errors.length,count+1);advance(10000);assert.equal(errors.length,count+1);
clock.begin({problemId:'off',mate:11,enabled:false});advance(100000);assert(clock.confirmFirstMove());assert.equal(clock.snapshot().firstMoveElapsedMs,null);clock.dispose();assert.equal(queue.size,0);
assert.deepEqual(normalizeLimits({3:12,5:0,7:3.5,9:301,11:1}),{3:12,5:10,7:15,9:20,11:1});
assert.equal(validLimit(0),false);assert.equal(validLimit(300),true);
clock.begin({problemId:'custom',mate:3,enabled:true,limitSeconds:12});advance(3000);assert.equal(clock.snapshot().remainingMs,9000);clock.pause('settings');clock.setLimitSeconds(4);advance(5000);assert.equal(clock.snapshot().remainingMs,4000);clock.resume('settings');advance(3999);assert(clock.confirmFirstMove());assert.equal(clock.snapshot().firstMoveElapsedMs,3999);clock.setLimitSeconds(20);assert.equal(clock.snapshot().phase,'confirmed');assert.equal(clock.snapshot().limitSeconds,4);
clock.dispose();console.log('PASS: custom time, settings validation, paused change, next attempt semantics');
console.log('PASS: 5 time limits, exact deadline, first move stop, timeout once, mode defaults, nested pauses, toggle, next problem, delayed callback, disabled mode, disposal.');
