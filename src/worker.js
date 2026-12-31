import {createMachine} from './vm.js';
import {hasGameCursor} from './graphics.js';
import {createPacer} from './pacing.js';
import {tacticalCamera} from './camera.js';
import {combatLoader,inCombatView,resumeGroups,exitGroups} from './combat.js';
import {createStore} from './storage.js';
import {mountSlots,directory,validName} from './native-saves.js';
import {readSave,writeSave,readSlots} from './saves.js';

const now=()=>performance.now();
const post=(type,values={},transfer=[])=>postMessage({type,...values},transfer);
const jobs=new Map(),pacer=createPacer();
let machine,warmCombat,session,paused=false,started=false;
let lastFrame=0,lastStatus=0;
let frames=[],outstanding=0;
let movie=null,skipping=false,seq=0;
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
  // The tactical viewport shrinks when opening the inventory.
  const mapHeight=inCombatView(m)?m.word(0xe2613ec):0;
  post('frame',{data,w:s.w,h:s.h,stride:s.pitch/2,mapHeight,gameCursor:hasGameCursor(m,s)},[data]);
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
  session?.suspend();
  movie=ask('movie',{name,mode}).then(skip=>{skipping=skip;movie=null;});
}
// Snapshots have no physical keyboard or mouse attached on restore. Wait for
// releases and for the guest to consume its queue before capturing the game.
export function createSession(m,write,notify=post,preload){
  const follow=tacticalCamera(m);
  const nativeChanges=new Set(),buttons=new Set();
  const releaseFor={513:514,516:517,519:520};
  let lastSave=now(),request,saving,dirty=false;
  const pointer=[];
  let edge=0,hover=0,settle=0;
  function drain(){
    while(pointer.length&&!settle){
      if(pointer[0].type==='key'){
        const key=pointer.shift();
        m.key(key.vk,key.down,key.scan);
        continue;
      }
      const d=pointer[0],up=releaseFor[d.msg],tactical=inCombatView(m);
      // The exit cursor is polled more slowly than the display. Allow
      // one full polling cycle on a fresh edge tap. A settled hover
      // needs no extra delay, nor does a click on the squad panel.
      const side=!tactical?0:d.y===599?4:d.y>=m.word(0xe2613ec)?0:
        d.y===0?3:d.x===0?1:d.x===799?2:0;
      if(side!==edge){edge=side;hover=side?12:0;}
      if(up&&hover)break;
      pointer.shift();
      m.mouse(d.msg,d.x,d.y,d.data);
      if(d.msg===512)continue;
      // Tactical controls poll button state once per update. Preserve a
      // down/up pair even when both arrived during a single refresh.
      if(up)buttons.add(up);else buttons.delete(d.msg);
      // This runs just before WM_TIMER. Keep the release position and
      // Ctrl state through the next update so a pickup can't change tiles.
      if(tactical&&d.msg!==522)settle=up?1:2;
      dirty=true;
    }
  }
  function tick(){
    if(hover)hover--;
    if(settle)settle--;
    drain();
    follow();
  }
  function suspend(){
    const reset=pointer.findLast(d=>d.release);
    for(const d of pointer)if(d.type==='key'&&!d.down&&m.keys.has(d.vk))m.key(d.vk,false,d.scan);
    pointer.length=0;edge=hover=settle=0;
    for(const msg of buttons)m.mouse(msg,...m.cursor);
    buttons.clear();
    if(reset)m.mouse(512,reset.x,reset.y);
  }
  function changed(path,data){
    if(!data?.length||!path.startsWith(directory))return;
    if(nativeChanges.has(path)||validName(path.slice(directory.length))){
      nativeChanges.add(path);request||={slot:'auto'};
    }
  }
  function input(d,blocked){
    if(d.type==='save'){request=d;return;}
    if(d.type==='background'&&dirty)request||={slot:'auto'};
    // The browser releases held controls after the worker starts a movie.
    // Accept those releases even though new input is already blocked.
    if(d.type==='key'){
      if(blocked&&(d.down||!m.keys.has(d.vk)))return;
      if(d.vk===17&&!blocked&&(settle||pointer.length))pointer.push(d);
      else m.key(d.vk,d.down,d.scan);
      if(d.down)dirty=true;
    }
    if(d.type==='mouse'){
      if(blocked&&!buttons.has(d.msg)&&!(d.msg===512&&d.release))return;
      if(releaseFor[d.msg])follow.cancel(d.y);
      if(d.msg===513&&(!d.x||d.x===799||!d.y||d.y===599))preload?.(d.x,d.y);
      if(d.msg===512&&pointer.at(-1)?.msg===512)pointer.pop();
      pointer.push(d);drain();
    }
  }
  async function save({slot,name,expectedTime}){
    const time=Date.now(),files=[...nativeChanges];
    nativeChanges.clear();
    notify('saving',{slot});
    try{
      const jobs=[write(slot,m.snapshot(),time,name,expectedTime)];
      for(const name of files){
        const f=m.fs.files.get(name);
        if(f?.size)jobs.push(write('file/'+name.slice(directory.length),f.data.slice(0,f.size),f.modified??time));
      }
      const results=await Promise.allSettled(jobs);
      const failure=results.find(r=>r.status==='rejected');
      if(failure)throw failure.reason;
      notify('saved',{slot,time,ok:results[0].value});
    }catch{
      // Retry on the next native save or autosave interval, without a
      // busy loop when IndexedDB is full or unavailable.
      for(const name of files)nativeChanges.add(name);
      dirty=true;
      notify('saveError',{slot});
    }
  }
  function update(t){
    if(saving||(!request&&(!dirty||t-lastSave<90000)))return;
    if(m.events.length||m.keys.size||buttons.size||pointer.length)return;
    const next=request||{slot:'auto'};
    lastSave=t;request=null;dirty=false;
    saving=save(next).finally(()=>{saving=null;});
    return saving;
  }
  return {changed,input,update,tick,suspend,get saving(){return saving;}};
}
async function waitForResume(m){
  const at=now();
  while(paused||movie){
    if(movie)await movie;
    else await pacer.pause();
  }
  m.delayClock(now()-at);pacer.reset();
}
function pump(m){
  const t=now(),boundary=m.pc===0x521cbd;
  if(boundary){
    if(t-lastStatus>400){post('tick');lastStatus=t;warmCombat();}
    session.update(t);
  }
  if(paused||movie)return waitForResume(m);
  // Only throttle WM_TIMER. Queued keyboard and mouse messages must be
  // delivered before the next update, even on a slow frame.
  const timer=boundary&&m.get(0x11effe9c)===0x113&&!m.events.length;
  if(timer)session.tick();
  return pacer.pump(t,timer,timer&&inCombatView(m));
}
async function boot(d){
  const {index,key}=d;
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
    changed:(path,data)=>session?.changed(path,data),pump,movie:video,message:text=>post('message',{text})
  });
  machine.restore(snap);
  if(!d.slot){
    try{await mountSlots(machine,await readSlots(key));}
    catch(e){
      if(e.name!=='SecurityError'&&e.name!=='InvalidStateError')throw e;
    }
  }
  const warm=list=>store.warm(list,()=>!paused).catch(()=>{});
  session=createSession(machine,writeSave.bind(null,key),post,(x,y)=>{
    const groups=exitGroups(machine,index.hot?.maps,x,y);
    if(groups)warm(groups);
  });
  draw(machine.primary,machine,true);
  lastStatus=now();pacer.reset(lastStatus);
  post('ready');
  warmCombat=combatLoader(machine,warm,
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
    const {saving}=session;session=null;
    if(saving)await saving;
    post('exit');
  }catch(e){
    session=null;
    post('failed',{text:e.name==='OperationError'?'Не удалось открыть сохранение':e.message,pc:machine?.pc.toString(16)});
  }
}
if(typeof self!=='undefined')self.onmessage=({data:d})=>{
  if(d.type==='init'&&!started){started=true;run(d);return;}
  if(d.type==='recycle'){outstanding--;frames.push(d.data);return;}
  if(d.type==='reply'){jobs.get(d.id)?.(d.value);jobs.delete(d.id);return;}
  if(d.type==='pause'){paused=d.value;if(paused)session?.suspend();pacer.wake();return;}
  session?.input(d,paused||movie);
  if(d.type==='save')pacer.wake();
};
