import {open,seal,gzip} from './storage.js';

// Each slot is committed by a single transaction. If the tab closes while
// compression is still running, the preceding save remains readable.
export const manualSlots=Object.freeze(Array.from({length:30},(_,i)=>i?'manual'+(i+1):'manual'));
const table='sessions',meta='meta/';
const browserSlots=new Set([...manualSlots,'auto']);
const range=prefix=>IDBKeyRange.bound(prefix,prefix+'\uffff');
let db;
function connect(){
  if(!db)db=new Promise((resolve,reject)=>{
    const r=indexedDB.open('ja2-web-7609',1);
    r.onupgradeneeded=()=>r.result.createObjectStore(table,{keyPath:'slot'});
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>reject(r.error);
    r.onblocked=()=>reject(Error('Хранилище занято'));
  });
  return db;
}
export async function listSaves(){
  const database=await connect();
  return new Promise((resolve,reject)=>{
    // Keep the v1 store usable by other open tabs. Only its original two
    // slots can lack a header. Backfill those once, without cloning every
    // encrypted snapshot or visiting native file/* entries on each listing.
    const tx=database.transaction(table,'readwrite'),store=tx.objectStore(table);
    const rows=new Map(),headers=store.getAll(range(meta));
    headers.onsuccess=()=>{
      for(const row of headers.result){
        const slot=row.slot.slice(meta.length);
        if(browserSlots.has(slot))rows.set(slot,{slot,time:row.time,name:row.name});
      }
      for(const slot of ['manual','auto']){
        if(rows.has(slot))continue;
        const req=store.get(slot);
        req.onsuccess=()=>{
          if(!req.result)return;
          const {time,name=''}=req.result;
          rows.set(slot,{slot,time,name});
          store.put({slot:meta+slot,time,name});
        };
      }
    };
    tx.oncomplete=()=>resolve([...rows.values()].sort((a,b)=>b.time-a.time));
    tx.onabort=()=>reject(tx.error);
  });
}
const context=(slot,time)=>'snapshot-7609/'+slot+'/'+time;
async function readEntry(key,slot){
  const database=await connect();
  const row=await new Promise((resolve,reject)=>{
    const req=database.transaction(table).objectStore(table).get(slot);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  if(!row)throw Error('Нет сохранения');
  const data=await gzip(await open(key,row.bytes,context(slot,row.time)),true);
  return {data,time:row.time};
}
export async function readSave(key,slot){
  return (await readEntry(key,slot)).data;
}
export async function readSlots(key){
  const database=await connect();
  const names=await new Promise((resolve,reject)=>{
    const req=database.transaction(table).objectStore(table).getAllKeys(range('file/'));
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  const slots=[];
  for(const name of names){
    slots.push({name:name.slice(5),...await readEntry(key,name)});
  }
  return slots;
}
// Check the version of the actual snapshot inside the writing transaction.
// A different tab can replace it while a dialog is open or data is compressing.
async function update(slot,apply){
  const database=await connect();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction(table,'readwrite'),store=tx.objectStore(table);
    const req=store.get(slot);
    let changed=false;
    req.onsuccess=()=>{changed=apply(store,req.result);};
    tx.oncomplete=()=>resolve(changed);
    tx.onabort=()=>reject(tx.error);
  });
}
export async function writeSave(key,slot,data,time=Date.now(),name,expectedTime){
  const listed=browserSlots.has(slot);
  if(!listed&&!slot.startsWith('file/'))return false;
  const compressed=await gzip(data);data=null;
  const bytes=await seal(key,compressed,context(slot,time));
  return update(slot,(store,old)=>{
    if(expectedTime!==undefined&&(expectedTime===0?!!old:old?.time!==expectedTime))return false;
    if(old?.time>time)return false;
    if(listed){
      const label=slot==='auto'?'':typeof name==='string'?name.trim():old?.name??'';
      store.put({slot,time,bytes,name:label});
      store.put({slot:meta+slot,time,name:label});
    }else store.put({slot,time,bytes});
    return true;
  });
}
export async function deleteSave(slot,time){
  if(!manualSlots.includes(slot))return false;
  return update(slot,(store,old)=>{
    if(!old||old.time!==time)return false;
    store.delete(slot);
    store.delete(meta+slot);
    return true;
  });
}
