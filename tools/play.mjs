import {createMachine,hex} from '../src/vm.js';
import {local} from './local.mjs';
import fs from 'node:fs';
import {performance} from 'node:perf_hooks';
const env=process.env;
const [start='msg40',name='trial',actions='120',secs='180']=process.argv.slice(2);
const tracks=JSON.parse(fs.readFileSync('_work/tracks.json','utf8'));
const t=performance.now(),elapsed=()=>((performance.now()-t)/1000).toFixed(2);
const log=(...a)=>console.log(elapsed(),...a);
const host={...local(),log,verbose:+env.VERBOSE||1,accelerate:!env.REFERENCE};
host.sound=key=>tracks[key]?{ms:tracks[key][1]}:undefined;
host.changed=(key,data)=>{
  if(!key.endsWith('.log')&&!key.endsWith('.dat')&&!key.endsWith('.tmp')&&data?.length>0&&data?.length<256)log('write',key,data.length);
};
let packed,archive;
const loaded=new Set(),publicFiles=new Set();
if(env.SEALED){
  const {release}=await import('../release.js');
  const {importKey,unlock,createStore}=await import('../src/storage.js');
  const key=await importKey(fs.readFileSync('_private/key','utf8').trim());
  const load=async id=>{publicFiles.add(id);return fs.readFileSync('data/'+id+'.bin');};
  archive=await unlock(key,release,load);
  packed=createStore(key,archive,load,{miss(i,path){loaded.add(i);if(env.TRACE)log('miss',i,path);}});
  Object.assign(host,{files:packed.files,read:packed.read,exe:await packed.record(archive.exe),sound:packed.sound});
}
if(env.MOVIES)host.movie=(id,mode)=>log('movie',mode,id);
const m=await createMachine(host.exe,host);
const queue=[];
for(const a of actions.split(';')){
  const [key,...args]=a.split(',');const [x,y]=args.map(Number);
  if(!isNaN(Number(key)))queue.push(['wait',Number(key)]);
  else if(key==='click'||key==='right')queue.push(['move',x,y],['wait',4],[key==='click'?'down':'rdown',x,y],['wait',4],[key==='click'?'up':'rup',x,y],['wait',5]);
  else if(key==='key')queue.push(['kd',x],['wait',2],['ku',x],['wait',4]);
  else queue.push([key,...args]);
}
function dump(label){
  const s=m.primary;if(s)fs.writeFileSync('_work/'+label+'.bin',m.mem.subarray(s.addr,s.addr+s.pitch*s.h));
}
function save(label){
  const bytes=m.snapshot();fs.writeFileSync('_work/'+label+'.snap',bytes);log('save',label,bytes.length);dump(label);
}
let next=0,at=0,startClock,last=0,frameTimes=[],saved=false;
host.frame=(s,m)=>{
  if(env.FRAMES&&m.frames<=1200&&m.frames%Number(env.FRAMES)===0)dump(name+'_'+m.frames);
};
host.pump=m=>{
  if(performance.now()-last>2500){
    last=performance.now();
    log('step',m.count,hex(m.pc),'heap',m.heap>>20,'MB','messages',m.messages,'frames',m.frames,JSON.stringify([...m.stats].sort((a,b)=>b[1]-a[1]).slice(0,5)));
  }
  if(!saved&&env.SAVE&&performance.now()-t>=Number(env.SAVE)*1000){
    save(name+'Stage');saved=true;
  }
  if(performance.now()-t>Number(secs)*1000)throw Error('Time limit');
  if(m.pc!==0x521cbd)return;
  if(!startClock)startClock=m.messages;
  if(getTimer()){
    at++;
    frameTimes.push(performance.now());
  }
  while(at>=next&&queue.length){
    const [action,...args]=queue.shift();
    const [x,y]=args.map(Number);
    if(action==='wait'){next=at+x;continue;}
    if(action==='shot'){dump(args[0]);continue;}
    if(action==='save'){save(args[0]);continue;}
    if(action==='kd'||action==='ku'){m.key(x,action==='kd');continue;}
    log(action,x,y);
    m.mouse({move:512,down:513,up:514,rdown:516,rup:517}[action],x,y);
  }
  if(!queue.length&&at>=next){
    dump(name);log('finished',m.messages,m.frames,at,'fps',Math.round(at*1000/(performance.now()-frameTimes[0])));
    if(env.END)save(name);
    m.stop=true;
  }
};
function getTimer(){return m.get(0x11effe98+4)===0x113;}
try{
  m.restore(start==='public'?await packed.record(archive.menu):fs.readFileSync('_work/'+start+'.snap'));
  if(env.FIXED){
    const base=m.now(),frame=m.frames||0,step=+env.FIXED;
    m.now=()=>base+((m.frames||0)-frame)*step+at*3;
  }else if(env.WALL){
    const base=m.now(),real=performance.now();m.now=()=>base+performance.now()-real+at*Number(env.WALL);
  }
  await m.run();
  if(env.SEALED){
    fs.writeFileSync('_work/'+name+'.groups.json',JSON.stringify([...loaded]));
    log('downloaded',publicFiles.size,[...publicFiles].reduce((a,id)=>a+fs.statSync('data/'+id+'.bin').size,0));
  }
}catch(e){
  log(e.stack);log(m.trace());
  log('stats',JSON.stringify([...m.stats].sort((a,b)=>b[1]-a[1]).slice(0,12)));
  dump(name);process.exitCode=1;
}
