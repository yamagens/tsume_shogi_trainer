// Integration component, not a replacement for the existing shogi application.
export const LIMIT_SECONDS = Object.freeze({3:6,5:10,7:15,9:20,11:30});
export function validLimit(value) { return Number.isInteger(value)&&value>=1&&value<=300; }
export function normalizeLimits(values) { return Object.fromEntries(Object.entries(LIMIT_SECONDS).map(([m,v])=>[m,validLimit(values?.[m])?values[m]:v])); }
export function defaultMode(mate) { return Number(mate) <= 7 ? 'continuous' : 'deliberate'; }
export function practiceMode(mate, enabled) { return enabled ? 'continuous' : defaultMode(mate); }

export class FirstMoveClock {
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
