import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync,readFileSync} from 'node:fs';

// Run against real IndexedDB in an ephemeral browser profile when available.
const require=createRequire(import.meta.url);
let chromium;
try{({chromium}=require('playwright'));}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;}
const executablePath=chromium&&[process.env.CHROMIUM_PATH,chromium.executablePath(),
  process.env.ProgramFiles+'/Google/Chrome/Application/chrome.exe',
  process.env['ProgramFiles(x86)']+'/Microsoft/Edge/Application/msedge.exe'
].find(p=>p&&existsSync(p));

test('Browser snapshots, v1 compatibility and concurrent edits',{
  skip:!executablePath&&'Requires Playwright and Chromium',timeout:60000
},async t=>{
  const browser=await chromium.launch({executablePath});
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.route('**/*',route=>{
    const file=new URL(route.request().url()).pathname;
    if(file==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
    if(!['/saves.js','/storage.js'].includes(file))return route.abort();
    return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('../src'+file,import.meta.url))});
  });
  async function tab(){
    const page=await context.newPage();
    await page.goto('https://localhost/');
    await page.evaluate(async()=>{
      window.s=await import('/saves.js');
      window.key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      window.save=(slot,time,name,expected)=>s.writeSave(key,slot,Uint8Array.of(time),time,name,expected);
    });
    return page;
  }
  const p=await tab();
  await p.evaluate(async()=>{
    const {seal,gzip}=await import('/storage.js');
    // Leave this v1 connection open throughout the test.
    window.v1=await new Promise(resolve=>{
      const req=indexedDB.open('ja2-web-7609',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('sessions',{keyPath:'slot'});
      req.onsuccess=()=>resolve(req.result);
    });
    const slots=['manual','auto','file/savegame01.sav'];
    const rows=await Promise.all(slots.map(async(slot,i)=>{
      const time=i+1,compressed=await gzip(Uint8Array.of(time));
      return {slot,time,bytes:await seal(key,compressed,'snapshot-7609/'+slot+'/'+time)};
    }));
    const tx=v1.transaction('sessions','readwrite');
    for(const row of rows)tx.objectStore('sessions').put(row);
    await new Promise(resolve=>tx.oncomplete=resolve);
  });
  assert.deepEqual(await p.evaluate(()=>s.listSaves()),[
    {slot:'auto',time:2,name:''},{slot:'manual',time:1,name:''}
  ]);
  assert.deepEqual(await p.evaluate(async()=>[
    (await s.readSave(key,'manual'))[0],(await s.readSave(key,'auto'))[0],(await s.readSlots(key))[0].data[0]
  ]),[1,2,3]);
  const slots=await p.evaluate(()=>s.manualSlots);
  assert.equal(slots.length,30);
  assert.equal(new Set(slots).size,30);
  assert.equal(slots[0],'manual');
  await p.evaluate(()=>Promise.all(s.manualSlots.slice(1).map((slot,i)=>save(slot,i+10,'Отряд '+(i+2),0))));
  const {rows,reads}=await p.evaluate(async()=>{
    const reads=[],proto=IDBObjectStore.prototype,{get,getAll}=proto;
    proto.get=function(slot){reads.push(slot);return get.call(this,slot);};
    proto.getAll=function(range){reads.push(range?.lower);return getAll.call(this,range);};
    try{return {rows:await s.listSaves(),reads};}
    finally{Object.assign(proto,{get,getAll});}
  });
  assert.deepEqual(reads,['meta/']);
  assert.equal(rows.length,31);
  assert.deepEqual(rows[0],{slot:slots[29],time:38,name:'Отряд 30'});
  assert.ok(rows.every((row,i)=>!i||rows[i-1].time>row.time));

  const other=await tab();
  assert.equal(await other.evaluate(()=>save('manual',50,'Занято',0)),false);
  assert.equal(await p.evaluate(()=>save('manual',51,'Омерта',1)),true);
  assert.equal(await other.evaluate(()=>save('manual',52,'Старый диалог',1)),false);
  assert.equal(await p.evaluate(()=>save('manual',53)),true);
  assert.deepEqual(await other.evaluate(async()=>(await s.listSaves())[0]),{slot:'manual',time:53,name:'Омерта'});
  const race=await Promise.all([p.evaluate(()=>save('manual',54,'Первый',53)),
    other.evaluate(()=>save('manual',55,'Второй',53))]);
  assert.equal(race.filter(Boolean).length,1);
  assert.deepEqual(await p.evaluate(()=>Promise.all([
    s.deleteSave('auto',2),s.deleteSave('file/savegame01.sav',3),s.deleteSave('manual',53)
  ])),[false,false,false]);
  assert.equal(await p.evaluate(time=>s.deleteSave('manual',time),race[0]?54:55),true);
  assert.equal(await p.evaluate(()=>save('manual',60,'Свободный',0)),true);

  const rollback=await p.evaluate(async()=>{
    const proto=IDBObjectStore.prototype,{put}=proto;
    proto.put=function(row){
      const request=put.call(this,row);
      if(row.slot==='meta/manual')this.transaction.abort();
      return request;
    };
    let failed=false;
    try{await save('manual',61,'Прервано',60);}
    catch{failed=true;}
    finally{proto.put=put;}
    return [failed,(await s.readSave(key,'manual'))[0],(await s.listSaves())[0]];
  });
  assert.deepEqual(rollback,[true,60,{slot:'manual',time:60,name:'Свободный'}]);
});
