import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestSession, shuffleTestIds, recordTestError, completeTestQuestion, stopTestSession, testSummary, testElapsedMs, formatTestTime, validateTestSession } from '../src/test-session.mjs';
const ids = Array.from({length:300},(_,i)=>`hon-T3-${String(i+1).padStart(2,'0')}`);
const make = () => createTestSession({id:'round-1',mate:3,ids,now:1000,random:()=>0.37});
test('one shuffle contains all 300 stable IDs exactly once, changes order, and never mutates the bank',()=>{
  const s=make();assert.equal(s.order.length,300);assert.equal(new Set(s.order).size,300);
  assert.deepEqual([...s.order].sort(),[...ids].sort());assert.notDeepEqual(s.order,ids);
  assert.equal(ids[0],'hon-T3-01');assert.notDeepEqual(shuffleTestIds(ids,()=>0.2),s.order);
  assert.throws(()=>createTestSession({id:'x',mate:3,ids:ids.slice(1)}));
  assert.throws(()=>createTestSession({id:'x',mate:3,ids:[...ids.slice(1),ids[1]]}));
});
test('repeated errors remain on one question and count as one incorrect question',()=>{
  const s=make();const a=recordTestError(s,2000),b=recordTestError(a,2500);
  assert.equal(b.index,0);assert.equal(b.order[0],s.order[0]);assert.equal(b.answers.length,0);
  assert.equal(testSummary(b,3000).wrongQuestions,1);assert.equal(testSummary(b).wrongAttempts,2);
  assert.equal(s.currentErrors,0);
  const c=completeTestQuestion(b,4000);assert.equal(c.index,1);assert.equal(c.currentErrors,0);
  assert.equal(testSummary(c).wrongQuestions,1);assert.equal(testSummary(c).clean,0);
});
test('exactly 300 solves finish the test, freeze total time, preserve all errors and order',()=>{
  let s=make();let t=1000;
  for(let i=0;i<300;i++) { if(i===0||i===174||i===299) {s=recordTestError(s,t+10);s=recordTestError(s,t+20);}t+=2000;s=completeTestQuestion(s,t); }
  const r=testSummary(s,99999999);assert.equal(s.status,'completed');assert.equal(r.answered,300);
  assert.equal(r.clean,297);assert.equal(r.wrongQuestions,3);assert.equal(r.wrongAttempts,6);
  assert.deepEqual(r.mistakes.map(x=>x.order),[1,175,300]);assert.equal(r.elapsedMs,600000);
  assert.equal(r.meanMs,2000);assert.equal(formatTestTime(r.elapsedMs),'10:00');
  assert.throws(()=>completeTestQuestion(s));assert.throws(()=>recordTestError(s));
  assert.deepEqual(validateTestSession(s,ids),s);
});
test('restoring preserves randomized order, error state and time spent away',()=>{
  let s=recordTestError(make(),2000);s.moves=['S*2b','2a1b'];
  const restored=validateTestSession(JSON.parse(JSON.stringify(s)),ids);
  assert.deepEqual(restored,s);assert.equal(testElapsedMs(restored,11000),10000);
  assert.equal(testSummary(restored).wrongQuestions,1);assert.deepEqual(restored.moves,s.moves);
});
test('invalid saved tests are rejected instead of repeating or skipping questions',()=>{
  const s=make();assert.equal(validateTestSession({...s,index:1},ids),null);
  assert.equal(validateTestSession({...s,order:Array(300).fill(ids[0])},ids),null);
  assert.equal(validateTestSession({...s,order:s.order.map((x,i)=>i?x:'hon-T3-999')},ids),null);
  assert.equal(validateTestSession({...s,status:'completed',finishedAt:2000},ids),null);
  assert.equal(validateTestSession({...s,currentErrors:-1},ids),null);
  assert.equal(validateTestSession({...s,moves:['S*2b']},ids),null);
  assert.equal(validateTestSession({...s,questionStartedAt:0},ids),null);
});
test('stopping is distinct from completing and includes an incorrect unfinished problem',()=>{
  let s=completeTestQuestion(make(),2000);s=recordTestError(s,2200);s=stopTestSession(s,2500);
  const r=testSummary(s);assert.equal(r.completed,false);assert.equal(r.answered,1);
  assert.equal(r.wrongQuestions,1);assert.equal(r.mistakes[0].completed,false);assert.equal(r.elapsedMs,1500);
  assert.deepEqual(validateTestSession(s,ids),s);assert.equal(formatTestTime(3665000),'1:01:05');
});
