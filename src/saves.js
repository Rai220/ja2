import {open,seal,gzip} from './storage.js';

// Each slot is committed by a single transaction. If the tab closes while
// compression is still running, the preceding save remains readable.
const table='sessions';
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
    const tx=database.transaction(table),rows=[];
    const req=tx.objectStore(table).openCursor();
    req.onsuccess=()=>{
      const row=req.result;
      if(!row)return;
      const {slot,time}=row.value;
      if(slot==='manual'||slot==='auto')rows.push({slot,time});
      row.continue();
    };
    tx.oncomplete=()=>resolve(rows.sort((a,b)=>b.time-a.time));
    tx.onabort=()=>reject(tx.error);
  });
}
const context=(slot,time)=>'snapshot-7609/'+slot+'/'+time;
export async function readSave(key,slot){
  const database=await connect();
  const row=await new Promise((resolve,reject)=>{
    const req=database.transaction(table).objectStore(table).get(slot);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  if(!row)throw Error('Нет сохранения');
  return gzip(await open(key,row.bytes,context(slot,row.time)),true);
}
export async function writeSave(key,slot,data,time=Date.now()){
  const database=await connect();
  const compressed=await gzip(data);data=null;
  const bytes=await seal(key,compressed,context(slot,time));
  return new Promise((resolve,reject)=>{
    const tx=database.transaction(table,'readwrite'),store=tx.objectStore(table);
    const req=store.get(slot);
    let saved=false;
    req.onsuccess=()=>{
      if(req.result?.time>time)return;
      store.put({slot,time,bytes});saved=true;
    };
    tx.oncomplete=()=>resolve(saved);
    tx.onabort=()=>reject(tx.error);
  });
}
