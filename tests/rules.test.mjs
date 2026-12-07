import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parse,positionForPuzzle,apply,check,legal,decode,allLegal} from '../src/rules.mjs';

const bank=JSON.parse(await readFile(new URL('../data/hon_bank.json',import.meta.url),'utf8'));

test('king omission applies only to an identified hon-tsume attacker',()=>{
  const problem=bank.find(p=>p.id==='hon-T3-01');
  const plain=parse(problem.sfen);
  assert.equal(check(plain,'b'),true);
  assert.equal(allLegal(plain).length,0);
  const practical=positionForPuzzle({...problem,collection:'practical'});
  assert.equal(allLegal(practical).length,0);
  const hon=positionForPuzzle({...problem,collection:'hon'});
  assert.equal(check(hon,'b'),false);
  assert.equal(legal(hon,decode('S*2b')),true);
  assert.equal(check(apply(hon,'S*2b'),'w'),true);
  assert.equal(apply(hon,'S*2b').kinglessAttacker,'b');
});

test('a missing defender is never granted the attacker exemption',()=>{
  assert.throws(()=>positionForPuzzle({id:'hon-T3-01',collection:'hon',
    sfen:'9/9/6G2/9/9/9/9/9/9 b SN 1'}),/玉の配置/);
  const p=parse('9/9/6G2/9/9/9/9/9/9 b SN 1');p.kinglessAttacker='b';
  assert.equal(check(p,'w'),true);
});

test('every packaged solution edge is legal, checking, and ends in mate',()=>{
  let positions=0,edges=0,leaves=0;
  for(const problem of bank){
    const initial=positionForPuzzle({...problem,collection:'hon'});
    const attacker=initial.side;
    function visit(p,node){
      positions++;
      if(node[0]===0){
        leaves++;assert.equal(check(p,p.side),true,problem.id);
        assert.deepEqual(allLegal(p),[],problem.id);return;
      }
      for(const [move,next] of node[1]){
        assert.equal(legal(p,decode(move)),true,`${problem.id}: ${move}`);edges++;
        const q=apply(p,move);
        if(p.side===attacker)assert.equal(check(q,q.side),true,`${problem.id}: non-check ${move}`);
        visit(q,next);
      }
    }
    visit(initial,problem.tree);
  }
  console.log(JSON.stringify({questions:bank.length,positions,edges,leaves}));
});
