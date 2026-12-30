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
    for(const slot of ['manual','auto']){
      const req=tx.objectStore(table).get(slot);
      req.onsuccess=()=>{if(req.result)rows.push({slot,time:req.result.time});};
    }
    tx.oncomplete=()=>resolve(rows.sort((a,b)=>b.time-a.time));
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
    const req=database.transaction(table).objectStore(table).getAllKeys(IDBKeyRange.bound('file/','file/\uffff'));
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  const slots=[];
  for(const name of names){
    slots.push({name:name.slice(5),...await readEntry(key,name)});
  }
  return slots;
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
