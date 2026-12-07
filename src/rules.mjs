const base=t=>t.replace(/^\+/,'');
const labels={P:'歩',L:'香',N:'桂',S:'銀',G:'金',B:'角',R:'飛',K:'玉','+P':'と','+L':'成香','+N':'成桂','+S':'成銀','+B':'馬','+R':'龍'};
const types=['R','B','G','S','N','L','P'];
function parse(sfen){let [str,side,h]=sfen.split(' '),board=[],pro=false,hand={b:{},w:{}}; for(let c of str){if(c==='/')continue;if(c==='+'){pro=true;continue}if(/[1-9]/.test(c)){board.push(...Array(+c).fill(null));continue}board.push({side:c===c.toUpperCase()?'b':'w',t:(pro?'+':'')+c.toUpperCase()});pro=false}let n='';for(let c of h){if(/\d/.test(c)){n+=c;continue}if(c!=='-'){hand[c===c.toUpperCase()?'b':'w'][c.toUpperCase()]=+(n||1);n=''}}return {board,side,hand}}
// King omission is a property of a verified hon-tsume problem, never a generic
// fallback for malformed or incomplete positions. A defending king is required.
function positionForPuzzle(problem){
  const p=parse(problem.sfen);
  if(problem.collection==='hon'&&typeof problem.id==='string'&&problem.id.startsWith('hon-')){
    const defenders=p.board.filter(pc=>pc?.side===other(p.side)&&pc.t==='K').length;
    const attackers=p.board.filter(pc=>pc?.side===p.side&&pc.t==='K').length;
    if(p.board.length!==81||defenders!==1||attackers>1)throw Error('本詰将棋の玉の配置が不正です');
    if(attackers===0)p.kinglessAttacker=p.side;
  }
  return p;
}
function other(side){return side==='b'?'w':'b'}
const coord=i=>`${9-i%9}${String.fromCharCode(97+Math.floor(i/9))}`;
const index=s=>(s.charCodeAt(1)-97)*9+9-Number(s[0]);
function decode(m){return m[1]==='*'?{drop:m[0],to:index(m.slice(2,4))}:{from:index(m.slice(0,2)),to:index(m.slice(2,4)),pro:m[4]==='+'}}
function encode(m){return m.drop?`${m.drop}*${coord(m.to)}`:coord(m.from)+coord(m.to)+(m.pro?'+':'')}
function apply(p,m){if(typeof m==='string')m=decode(m);let q={board:p.board.slice(),side:other(p.side),hand:{b:{...p.hand.b},w:{...p.hand.w}}};if(p.kinglessAttacker)q.kinglessAttacker=p.kinglessAttacker;if(m.drop){q.hand[p.side][m.drop]--;q.board[m.to]={side:p.side,t:m.drop}}else{let pc=p.board[m.from],capt=q.board[m.to];if(capt){let t=base(capt.t);q.hand[p.side][t]=(q.hand[p.side][t]||0)+1}q.board[m.from]=null;q.board[m.to]={side:pc.side,t:m.pro?'+'+pc.t:pc.t}}return q}
function motion(p,from,to){let pc=p.board[from];if(!pc||from===to)return false;let x=to%9-from%9,y=Math.floor(to/9)-Math.floor(from/9),s=pc.side==='b'?1:-1,dy=y*s,t=pc.t,step=false,sl=false;let a=Math.abs(x),b=Math.abs(dy);if(['+P','+L','+N','+S'].includes(t))t='G';switch(t){case 'P':step=x===0&&dy===-1;break;case 'L':sl=x===0&&dy<0;break;case 'N':step=a===1&&dy===-2;break;case 'S':step=(dy===-1&&a<=1)||(dy===1&&a===1);break;case 'G':step=(dy===-1&&a<=1)||(dy===0&&a===1)||(dy===1&&a===0);break;case 'K':step=Math.max(a,b)===1;break;case '+B':step=a+b===1;case 'B':sl=a===b;break;case '+R':step=a===1&&b===1;case 'R':sl=x===0||dy===0;break}if(step)return true;if(!sl)return false;let dx=Math.sign(x),dY=Math.sign(y),aX=from%9+dx,aY=Math.floor(from/9)+dY;while(aX!==to%9||aY!==Math.floor(to/9)){if(p.board[aY*9+aX])return false;aX+=dx;aY+=dY}return true}
function check(p,s){let k=p.board.findIndex(x=>x?.side===s&&x.t==='K');if(k<0)return p.kinglessAttacker!==s;return p.board.some((pc,i)=>pc&&pc.side!==s&&motion(p,i,k))}
function dead(t,i,s){let r=Math.floor(i/9);if(s==='w')r=8-r;return (['P','L'].includes(t)&&r===0)||(t==='N'&&r<=1)}
function zone(i,s){let r=Math.floor(i/9);return s==='b'?r<=2:r>=6}
function canPromote(t){return ['P','L','N','S','B','R'].includes(t)}
function legal(p,m,skipPawn=false){let {to,drop,from,pro}=m,side=p.side;if(!Number.isInteger(to)||to<0||to>80)return false;let target=p.board[to];if(target?.side===side||target?.t==='K')return false;if(drop){if(target||!(p.hand[side][drop]>0)||dead(drop,to,side))return false;if(drop==='P'&&p.board.some((x,i)=>i%9===to%9&&x?.side===side&&x.t==='P'))return false}else{let pc=p.board[from];if(pc?.side!==side||!motion(p,from,to))return false;if(pro&&(!canPromote(pc.t)||!(zone(from,side)||zone(to,side))))return false;if(!pro&&dead(pc.t,to,side))return false}let q=apply(p,m);if(check(q,side))return false;if(!skipPawn&&drop==='P'){let k=q.board.findIndex(x=>x?.side===q.side&&x.t==='K');if(k===to+(side==='b'?-9:9)&&!anyLegal(q,true))return false}return true}
function anyLegal(p,skipPawn=false){for(let i=0;i<81;i++)if(p.board[i]?.side===p.side)for(let j=0;j<81;j++){if(legal(p,{from:i,to:j,pro:false},skipPawn)||legal(p,{from:i,to:j,pro:true},skipPawn))return true}for(let t of types)if(p.hand[p.side][t]>0)for(let i=0;i<81;i++)if(legal(p,{drop:t,to:i},skipPawn))return true;return false}
function allLegal(p){let a=[];for(let i=0;i<81;i++)if(p.board[i]?.side===p.side)for(let j=0;j<81;j++)for(let pro of [false,true]){let m={from:i,to:j,pro};if(legal(p,m))a.push(encode(m))}for(let t of types)if(p.hand[p.side][t]>0)for(let i=0;i<81;i++){let m={drop:t,to:i};if(legal(p,m))a.push(encode(m))}return a}
function sfen(p){let rows=[];for(let y=0;y<9;y++){let a='',n=0;for(let x=0;x<9;x++){let pc=p.board[y*9+x];if(!pc){n++;continue}if(n){a+=n;n=0}a+=pc.side==='b'?pc.t:pc.t.toLowerCase()}if(n)a+=n;rows.push(a)}let h='';for(let s of ['b','w'])for(let t of types){let n=p.hand[s][t]||0;if(n)h+=(n>1?n:'')+(s==='b'?t:t.toLowerCase())}return rows.join('/')+' '+p.side+' '+(h||'-')+' 1'}
function notation(p,m){let d=decode(m),t=d.drop||p.board[d.from]?.t;return (p.side==='b'?'☗':'☖')+coord(d.to)[0]+'一二三四五六七八九'[Math.floor(d.to/9)]+(labels[t]||t)+(d.drop?'打':d.pro?'成':'')}

export { base, labels, types, parse, positionForPuzzle, other, coord, index, decode, encode, apply, motion, check, dead, zone, canPromote, legal, anyLegal, allLegal, sfen, notation };
