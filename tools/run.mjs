import {createMachine,hex} from '../src/vm.js';
import {local} from './local.mjs';
import fs from 'node:fs';
const start=performance.now(),time=()=>((performance.now()-start)/1000).toFixed(2);
const log=(...a)=>console.log(time(),...a);
const verbose=+process.env.VERBOSE||1;
const host={...local(),log,verbose};
let t=0,at=Number(process.env.SAVE||0);
function save(m,label){
  const b=m.snapshot();
  fs.writeFileSync('_work/'+label+'.snap',b);
  log('saved',label,b.length);
}
host.frame=(s,m)=>{
  if(m.frames<5||m.frames%25===0)log('frame',m.frames);
  if(m.frames<4||m.frames%10===0)fs.writeFileSync('_work/frame.bin',m.mem.subarray(s.addr,s.addr+s.h*s.pitch));
};
host.pump=m=>{
  if(m.messages&&m.pc===0x521cbd){
    if(m.messages===1&&process.env.MSG)save(m,'msg');
    if(m.messages===+process.env.MSG)save(m,'msg'+m.messages);
    if(m.messages%25===0)log('tick',m.messages,m.frames);
  }
  if(!host.gotTimer&&m.frames){
    host.gotTimer=true;
    if(process.env.ATFRAME)save(m,'splash');
    if(process.env.BUDGET)m.budget=+process.env.BUDGET;
  }
  if(process.env.ATFILE&&!host.seen&&[...m.fs.handles.values()].some(v=>v.f?.key.endsWith(process.env.ATFILE))){
    host.seen=true;save(m,'file');
  }
  if(at&&performance.now()-start>=at*1000){
    save(m,process.env.OUT||'stage');at=0;
  }
  if(performance.now()-t>2000){
    t=performance.now();
    log('step',m.count,hex(m.pc),'heap',m.heap>>20,'MB',JSON.stringify([...m.stats].sort((a,b)=>b[1]-a[1]).slice(0,6)));
  }
  if(performance.now()-start>Number(process.env.LIMIT||30)*1000)throw Error('Time limit');
};
host.changed=(key,data)=>{
  if(data&&/\.log$|\.txt$/i.test(key))log(key,new TextDecoder('windows-1251').decode(data.slice(-500)));
};
const m=await createMachine(host.exe,host);
try{
  if(process.env.LOAD)m.restore(fs.readFileSync('_work/'+process.env.LOAD+'.snap'));
  await m.run();log('finished');
}catch(e){
  log(e.stack);log(m.trace());
  const sp=m.reg('ESP');
  log('STACK',Array.from({length:36},(_,i)=>hex(m.get(sp+4*i))).join(' '));
  log('stats',JSON.stringify([...m.stats].sort((a,b)=>b[1]-a[1]).slice(0,20)));
  process.exitCode=1;
}
