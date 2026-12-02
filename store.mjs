export function openStore(){return new Promise((res,rej)=>{let r=indexedDB.open('tsume-standalone-v1',1);r.onerror=()=>rej(r.error);r.onupgradeneeded=()=>{let db=r.result;db.createObjectStore('settings');db.createObjectStore('events',{keyPath:'id'});db.createObjectStore('saved',{keyPath:'id'})};r.onsuccess=()=>res(r.result)})}
export function get(db,store,key){return new Promise((res,rej)=>{let r=db.transaction(store).objectStore(store).get(key);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
export function all(db,store){return new Promise((res,rej)=>{let r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
export function write(db,items){return new Promise((res,rej)=>{let tx=db.transaction([...new Set(items.map(x=>x.store))],'readwrite');tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error||new Error('save aborted'));tx.onerror=()=>{};for(let x of items){let s=tx.objectStore(x.store);if(x.del)s.delete(x.key);else if(x.key!==undefined)s.put(x.value,x.key);else s.put(x.value)}})}

// Atomically delete result history and reset progress, while retaining starred problems and preferences.
export function resetResults(db,prefs){return new Promise((res,rej)=>{
  const tx=db.transaction(['settings','events','saved'],'readwrite'), saved=tx.objectStore('saved');
  tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error||new Error('reset aborted'));tx.onerror=()=>{};
  const req=saved.getAll();req.onsuccess=()=>{
    saved.clear();for(const item of req.result){if(item.star)saved.put({...item,review:false,wrong:0,timeouts:0})}
    tx.objectStore('events').clear();tx.objectStore('settings').put(prefs,'prefs');
  };
})}
