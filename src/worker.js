import {createMachine} from './vm.js';
import {combatLoader,inCombatView,resumeGroups} from './combat.js';
import {createStore} from './storage.js';
import {mountSlots,directory,validName} from './native-saves.js';
import {readSave,writeSave,readSlots} from './saves.js';

const now=()=>performance.now();
const post=(type,values={},transfer=[])=>postMessage({type,...values},transfer);
const jobs=new Map();
let machine,warmCombat,paused=false,wake,key,ready=false,active=false,started=false;
let target=0,lastYield=0,lastFrame=0,lastStatus=0,lastSave=0;
let saveRequest='',saving,dirty=false,frames=[],outstanding=0;
let movie=null,skipping=false,seq=0;
function sleep(ms){
  return new Promise(resolve=>{
    const id=setTimeout(()=>{wake=null;resolve();},ms);
    wake=()=>{wake=null;clearTimeout(id);resolve();};
  });
}
function ask(type,data,timeout){
  const id=++seq;
  return new Promise(resolve=>{
    const timer=timeout&&setTimeout(()=>{jobs.delete(id);resolve();},timeout);
    jobs.set(id,value=>{clearTimeout(timer);resolve(value);});
    post(type,{...data,id});
  });
}
// Limit transfer pressure during fades while allowing regular tactical frames.
function draw(s,m,force=false){
  const t=now();
  if(!s||!force&&(t-lastFrame<(inCombatView(m)?7:15)||outstanding>=2))return;
  lastFrame=t;
  const n=s.pitch*s.h;
  const old=frames.pop(),data=old?.byteLength===n?old:new ArrayBuffer(n);
  new Uint8Array(data).set(m.mem.subarray(s.addr,s.addr+n));
  outstanding++;
  post('frame',{data,w:s.w,h:s.h,stride:s.pitch/2},[data]);
}
function audio(op,s){post('audio',{op,s});}
function prepare(path){
  if(!/^(?:speech|npc_speech|battlesnds)\//i.test(path))return;
  const t=now();
  return ask('sound',{path},10000).then(()=>machine.delayClock(now()-t));
}
function video(number,mode){
  const name=['rebel_cr','omerta','prague_cr','prague','throne_mig','throne_nomig',
    'heli_flyby','heli_sky','heli_nosky','splashscreen'][number];
  if(!name)return;
  if(number===0||number===4||number===5)skipping=false;
  if(skipping)return;
  movie=ask('movie',{name,mode}).then(skip=>{skipping=skip;movie=null;});
}
const nativeChanges=new Set();
function changed(path,data){
  if(ready&&data?.length&&path.startsWith(directory)&&!nativeChanges.has(path)&&validName(path.slice(directory.length))){
    nativeChanges.add(path);saveRequest||='auto';
  }
}
function save(m,slot){
  const time=Date.now();
  lastSave=now();saveRequest='';dirty=false;
  post('saving',{slot});
  try{
    const jobs=[writeSave(key,slot,m.snapshot(),time)];
    const files=[...nativeChanges];
    nativeChanges.clear();
    for(const name of files){
      const f=m.fs.files.get(name);
      if(f?.size)jobs.push(writeSave(key,'file/'+name.slice(directory.length),f.data.slice(0,f.size),f.modified??time));
    }
    saving=Promise.all(jobs).then(([ok])=>post('saved',{slot,time,ok}),()=>{
      for(const name of files)nativeChanges.add(name);
      post('saveError',{slot});
    }).finally(()=>{saving=null;});
  }catch{post('saveError',{slot});}
}
async function waitForResume(m){
  const at=now();
  while(paused||movie){
    if(movie)await movie;
    else await sleep(60000);
  }
  m.delayClock(now()-at);target=lastYield=now();
}
function pump(m){
  const t=now(),boundary=m.pc===0x521cbd;
  if(boundary){
    if(t-lastStatus>400){post('tick');lastStatus=t;warmCombat();}
    if(!saving&&(saveRequest||dirty&&t-lastSave>90000)&&!m.events.length&&!m.keys.size){
      save(m,saveRequest||'auto');
    }
  }
  if(paused||movie)return waitForResume(m);
  // Only throttle WM_TIMER. Queued keyboard and mouse messages must be
  // delivered before the next update, even on a slow frame.
  if(boundary&&m.get(0x11effe9c)===0x113){
    const period=1000/(inCombatView(m)?60:36);
    const wait=Math.min(period,Math.max(0,target-t));
    target=t+wait+period;
    if(wait>0&&!m.events.length){lastYield=t+wait;return sleep(wait);}
  }
  if(t-lastYield>=13){lastYield=t;return sleep(0);}
}
async function boot(d){
  const index=d.index;
  key=d.key;
  const store=createStore(key,index,undefined,{limit:96*1024*1024});
  const total=index.exe.chunks.length+(index.aot?.chunks.length??0)+(d.slot?0:index.menu.chunks.length);
  let done=0;
  const progress=()=>post('progress',{done:++done,total});
  // A missing optional module or an older browser can still use the CPU.
  const fast=index.aot&&store.record(index.aot,progress)
    .then(bytes=>WebAssembly.compile(bytes)).catch(()=>null);
  const records=Promise.all([store.record(index.exe,progress),
    d.slot?readSave(key,d.slot):store.record(index.menu,progress),fast]);
  if(d.slot)store.warm(resumeGroups(store.files)).catch(()=>{});
  const [exe,snap,tactical]=await records;
  machine=await createMachine(exe,{
    tactical,files:store.files,read:store.read,sound:store.sound,frame:draw,prepare,audio,
    changed,pump,movie:video,message:text=>post('message',{text})
  });
  machine.restore(snap);
  if(!d.slot){
    try{await mountSlots(machine,await readSlots(key));}
    catch(e){
      if(e.name!=='SecurityError'&&e.name!=='InvalidStateError')throw e;
    }
  }
  active=!!d.slot;
  draw(machine.primary,machine,true);
  ready=true;lastSave=lastYield=lastStatus=target=now();
  post('ready');
  warmCombat=combatLoader(machine,list=>store.warm(list,()=>!paused).catch(()=>{}),
    paths=>post('warmVoices',{paths}));
  warmCombat();
  if(index.hot){
    const {start,sector}=index.hot;
    // A tactical resume needs room for the sector's sprites. Save the
    // menu-only downloads for a fresh campaign or a strategic resume.
    const list=inCombatView(machine)?sector:d.slot?[...sector,...start]:[...start,...sector];
    store.warm([...new Set(list)],()=>!paused).catch(()=>{});
  }
}
async function run(d){
  try{
    await boot(d);
    d=null;
    await machine.run();
    ready=false;
    if(saving)await saving;
    post('exit');
  }catch(e){
    ready=false;
    post('failed',{text:e.name==='OperationError'?'Не удалось открыть сохранение':e.message,pc:machine?.pc.toString(16)});
  }
}
onmessage=({data:d})=>{
  if(d.type==='init'&&!started){started=true;run(d);return;}
  if(d.type==='recycle'){outstanding--;frames.push(d.data);return;}
  if(d.type==='reply'){jobs.get(d.id)?.(d.value);jobs.delete(d.id);return;}
  if(d.type==='pause'){paused=d.value;wake?.();return;}
  if(!ready)return;
  if(d.type==='save'){saveRequest=d.slot;wake?.();return;}
  if(d.type==='background'&&active&&dirty&&!saving)saveRequest||='auto';
  if(paused||movie)return;
  if(d.type==='key'){
    machine.key(d.vk,d.down,d.scan);
    if(d.down)dirty=active=true;
  }
  if(d.type==='mouse'){
    machine.mouse(d.msg,d.x,d.y,d.data);
    if(d.msg!==512)dirty=active=true;
  }
};
