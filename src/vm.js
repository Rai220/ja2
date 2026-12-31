import {createTactical} from './tactical.js';
import {restoreBreathSettings} from './combat.js';
import {installSavePages} from './native-saves.js';
import {createHeap} from './heap.js';
import {accelerate} from './accelerate.js';
import {cuts} from './cuts.js';
import {createCPU} from './cpu/index.js';
import {mapImage} from './pe.js';
import {installWindows} from './windows.js';
import {installFiles} from './files.js';
import {installGraphics} from './graphics.js';
import {installAudio} from './audio.js';

export const hex=n=>(n>>>0).toString(16);
const cp=new TextDecoder('windows-1251');
const wide=new TextDecoder('utf-16le');
const lookup=new Map(Array.from({length:256},(_,i)=>[cp.decode(Uint8Array.of(i)),i]));
export function ansi(s){const a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i)<128?s.charCodeAt(i):lookup.get(s[i])??63;return a;}
export const asString=a=>cp.decode(a);
const STUB=0x11000000, STACK=0x11f00000, HEAP=0x12000000, LIMIT=0x24000000;

export async function createMachine(exe,host){
  const cpu=await createCPU(),verbose=host.verbose||0;
  cpu.mem_map(0,LIMIT);
  const offset=cpu.translate(0,1);
  // Direct views of the eight integer registers avoid a WASM API call for
  // each Win32 argument/return. Use the normal API for control registers.
  const gp=host.accelerate===false?-1:cpu.registers()>>>2;
  const names={EAX:0,ECX:2,EDX:4,EBX:6,ESP:8,EBP:10,ESI:12,EDI:14};
  let mem,d,words;
  const api={},stubs=new Map(),stack=[],services=new Map(),stats=new Map();
  let nextStub=STUB,pc=0,count=0,dirty=false;
  const heap=createHeap(HEAP,LIMIT,()=>mem);
  const {blocks,alloc,resize,release}=heap;
  const log=(...args)=>host.log?.(...args);
  function refresh(){
    if(mem?.buffer===cpu.memory.buffer)return;
    mem=new Uint8Array(cpu.memory.buffer,offset,LIMIT);
    words=new Uint32Array(cpu.memory.buffer);
    d=new DataView(mem.buffer,offset,LIMIT);
  }
  refresh();
  const get=a=>d.getUint32(a,true),word=a=>d.getUint16(a,true);
  const put=(a,v)=>d.setUint32(a,v,true),pw=(a,v)=>d.setUint16(a,v,true);
  const reg=k=>gp>=0&&names[k]!==undefined?words[gp+names[k]]:cpu.reg_read(k);
  const set=(k,v)=>{
    if(gp>=0&&names[k]!==undefined)words[gp+names[k]]=v;
    else cpu.reg_write(k,v);
  };
  function str(p,unicode=false,n=-1){
    if(!p)return '';
    if(unicode){
      let i=p;if(n<0){while(word(i))i+=2;}else i+=n*2;
      return wide.decode(mem.subarray(p,i));
    }
    return cp.decode(mem.subarray(p,n<0?mem.indexOf(0,p):p+n));
  }
  function write(p,s,w=false,size=Infinity){
    if(!p||size<=0)return 0;
    const n=Math.min(s.length,size-1);
    if(w){for(let i=0;i<n;i++)pw(p+i*2,s.charCodeAt(i));pw(p+n*2,0);}
    else{mem.set(ansi(s.substring(0,n)),p);mem[p+n]=0;}
    return n;
  }
  function bind(name,dll='',addr=0){
    if(!addr&&services.has(name))return services.get(name);
    const p=addr||nextStub;
    if(!addr)nextStub+=16;
    services.set(name,p);stubs.set(p,{name,dll});dirty=true;
    return p;
  }
  function install(name,n,fn=1){api[name]={n,fn};}
  function calls(list,fn=1){for(const [name,n] of Object.entries(list))install(name,n,fn);}
  function invoke(fn,args=[],after=null){
    const sp=reg('ESP')-(args.length+1)*4;
    put(sp,callback);
    args.forEach((val,i)=>put(sp+4+i*4,val));
    stack.push({pc,after});set('ESP',sp);pc=fn;
  }
  function trace(){
    const sp=reg('ESP'),back=[];
    for(let p=sp;p<Math.min(sp+4096,STACK);p+=4){
      const v=get(p);
      if(v>=0x401000&&v<0x8cf250&&(mem[v-5]===232||mem[v-6]===255||mem[v-2]===255||mem[v-3]===255))back.push(hex(p)+'='+hex(v));
    }
    return 'pc='+hex(pc)+' '+['EIP','ESP','EAX','EBX','ECX','EDX','ESI','EDI','EBP','EFLAGS'].map(k=>k+'='+hex(reg(k))).join(' ')+'\n'+back.slice(0,24).join(' ');
  }
  const m={cpu,host,reg,set,get,word,put,pw,str,write,alloc,release,resize,blocks,bind,install,calls,invoke,trace,log,services,stats,api,
    get mem(){return mem}, get pc(){return pc},set pc(v){pc=v},get heap(){return heap.end-HEAP},
    get count(){return count},get view(){return d},stop:false,verbose,
    get lastError(){return get(0xb100)},set lastError(v){put(0xb100,v)},fail(err,v=0){m.lastError=err;return v;},pending:[],clock:0};
  const callback=bind('callback'),exit=bind('finish');
  pc=mapImage(exe,mem,bind);
  put(0,-1);put(4,STACK);put(8,0x11100000);put(0x18,0);put(0x30,0x2000);
  set('ESP',STACK-4);put(STACK-4,exit);
  set('FPCW',0x27f);
  installWindows(m);installFiles(m);installGraphics(m);installAudio(m);
  install('finish',0,()=>{m.stop=true;});
  const regs=['EAX','EBX','ECX','EDX','ESI','EDI','EBP','ESP','EFLAGS','FPCW'];
  m.snapshot=()=>{
    if(stack.some(c=>c.after)||m.pending.length)throw Error('callback in progress');
    const parts=[],brk=heap.end;
    const state={pc,brk,stack,regs:regs.map(reg),err:m.lastError,host:m.winState(),audio:m.audio.state(),files:m.fs.state(parts),graphics:[...m.graphics],primary:m.primary?.p};
    const bytes=new TextEncoder().encode(JSON.stringify(state));
    const ints=new Uint32Array(mem.buffer,mem.byteOffset,brk/4);
    const nonzero=[];
    for(let i=0;i<ints.length;i+=1024){
      if(i>=0x401000/4&&i<0x8d0000/4)continue;
      for(let j=i;j<i+1024;j++)if(ints[j]){nonzero.push(i*4);break;}
    }
    const hd=4+2*blocks.size+nonzero.length;
    const result=new Uint8Array(hd*4+bytes.length+4096*nonzero.length+parts.reduce((n,b)=>n+b.length,0));
    const words=new Uint32Array(result.buffer,0,hd);
    words.set([0x32414a,bytes.length,blocks.size,nonzero.length]);
    let i=4;
    for(const [p,n] of blocks){words[i++]=p;words[i++]=n;}
    words.set(nonzero,i);
    let p=hd*4;result.set(bytes,p);p+=bytes.length;
    for(const a of nonzero){result.set(mem.subarray(a,a+4096),p);p+=4096;}
    for(const part of parts){result.set(part,p);p+=part.length;}
    return result;
  };
  m.restore=b=>{
    const words=new Uint32Array(b.buffer,b.byteOffset,Math.floor(b.length/4));
    const [sig,n,num,pages]=words;
    if(sig!==0x32414a)throw Error('Неверный формат снимка');
    const hd=4+2*num+pages;
    let p=hd*4;
    const state=JSON.parse(new TextDecoder().decode(b.subarray(p,p+n)));p+=n;
    pc=state.pc;stack.push(...(state.stack||[]));
    blocks.clear();
    let i=4;
    for(let j=0;j<num;j++)blocks.set(words[i++],words[i++]);
    heap.rebuild(state.brk);
    // Fresh mappings are zeroed. Clear the initial PE data and small
    // preallocated DirectDraw tables, not the untouched reserved space.
    mem.fill(0,0,0x401000);mem.fill(0,0x8d0000,0xc00000);
    mem.fill(0,0x10900000,0x10970000);mem.fill(0,HEAP,HEAP+4096);
    for(;i<hd;i++){mem.set(b.subarray(p,p+4096),words[i]);p+=4096;}
    m.lastError=state.err;regs.forEach((k,i)=>set(k,state.regs[i]));
    m.restoreWin(state.host);m.fs.restore(state.files,b.subarray(p));m.restoreGraphics(state);if(state.audio)m.audio.restore(state.audio);
    restoreBreathSettings(m);
    if(host.movie)put(0xc3b8c0,1);
    dirty=true;
  };
  const quick=new Map();
  m.fast=(a,fn)=>{quick.set(a,fn);dirty=true;};
  // 7609 checks each XML tag against up to 255 formatted Opinion numbers.
  // Parse the same decimal suffix directly for the opening and closing tags.
  for(const [addr,input,yes,no] of [[0x68e850,'EDI',0x68e8a2,0x68e8ae],[0x68ea37,'ESI',0x68ea86,0x68ea81]]){
    m.fast(addr,()=>{
      const match=/^Opinion(0|[1-9][0-9]{0,2})$/.exec(str(reg(input)));
      const n=match?+match[1]:255;
      set('EBX',(reg('EBX')&~255)|Math.min(n,255));
      return n<255?yes:no;
    });
  }
  // The Lua script picks each movie (including the two possible endings).
  // Intercept the presentation step, before the legacy Smacker driver.
  if(host.movie){
    m.fast(0x42f4ab,()=>{
      const number=reg('EAX');
      put(0x994908,number);
      host.movie(number,mem[0x9948fd]);m.yield=true;
      return 0x42f518;
    });
  }
  installSavePages(m);
  if(host.accelerate!==false)accelerate(m);
  const tactical=gp>=0&&host.tactical?await createTactical(m,host.tactical,gp):null;
  m.tactical=!!tactical;
  refresh();
  host.setup?.(m);
  function complete(ret,n,result){
    set('ESP',reg('ESP')+4*(n+1));set('EAX',result??0);
    pc=ret;
    if(m.pending.length){const f=m.pending.shift();f();}
  }
  const args=new Array(12);
  let split=false;
  function splitBlocks(){
    function jump(a,b){mem[a]=0xe9;put(a+1,b-a-5);}
    for(let i=0;i<cuts.length;i+=2){
      const a=cuts[i],n=cuts[i+1],temp=0x11040000+i*16;
      if(n<5||n>27)throw Error('block length');
      mem.copyWithin(temp,a,a+n);jump(temp+n,a+n);jump(a,temp);
    }
    // A single guest thread owns its Win32 last-error value and TLS.
    // Perform these common calls without a round trip to JavaScript.
    if(host.accelerate!==false){
      const inline=(name,code)=>{
        const entry=services.get(name);
        if(!entry||!stubs.has(entry))return;
        stubs.delete(entry);
        if(code.length<=16)mem.set(code,entry);
        else{jump(entry,0x11020000);mem.set(code,0x11020000);}
      };
      const arg=[0x8b,0x44,0x24,4],ret4=[0xc2,4,0];
      inline('GetLastError',[0xa1,0,0xb1,0,0,0xc3]);
      inline('SetLastError',[...arg,0xa3,0,0xb1,0,0,...ret4]);
      inline('TlsGetValue',[...arg,0x8b,0x04,0x85,0,0xb2,0,0,0xc7,5,0,0xb1,0,0,0,0,0,0,...ret4]);
      for(const name of ['EncodePointer','DecodePointer'])inline(name,[...arg,...ret4]);
      for(const name of ['EnterCriticalSection','LeaveCriticalSection','InitializeCriticalSection','DeleteCriticalSection']){
        inline(name,[0xb8,1,0,0,0,...ret4]);
      }
    }
    split=true;
  }
  function step(){
    if(!split)splitBlocks();
    if(dirty){cpu.setExits([...stubs.keys(),...quick.keys(),...(tactical?.stops??[])]);dirty=false;}
    const before=pc;
    // A translated call can return to a normal instruction, a registered
    // host operation, or the interpreter. Keep the hot handoffs synchronous.
    for(;;){
      if(tactical?.has(pc)){
        pc=tactical.run(pc);
        if(quick.has(pc)||stubs.has(pc))break;
      }
      pc=cpu.emu_start(pc,0,0,m.budget||0);
      refresh();
      if(!tactical?.has(pc))break;
    }
    if(quick.has(pc)){pc=quick.get(pc)();return;}
    if(m.budget&&!stubs.has(pc)){
      log('budget',hex(before),hex(pc),trace().slice(0,300));m.yield=true;return;
    }
    if(pc===callback){
      const c=stack.pop();pc=c.pc;c.after?.(reg('EAX'));return;
    }
    const svc=stubs.get(pc);if(!svc)throw Error('Выход '+hex(pc));
    const name=svc.name,op=api[name];
    const sp=reg('ESP'),ret=get(sp);
    for(let i=0;i<12;i++)args[i]=get(sp+4+i*4);
    count++;
    if(verbose||host.profile)stats.set(name,(stats.get(name)||0)+1);
    if(verbose>=3||verbose>=2&&stats.get(name)<4)log(count,hex(ret),name,args.slice(0,op?.n??5).map(hex).join(' '));
    if(!op)throw Error('Вызов '+name+' '+args.slice(0,6).map(hex).join(' '));
    const result=typeof op.fn==='function'?op.fn(...args):op.fn;
    if(result?.then)return result.then(v=>complete(ret,op.n,v));
    complete(ret,op.n,result);
  }
  m.step=step;
  m.run=async()=>{
    while(!m.stop){
      const pending=step();
      if(pending)await pending;
      if((count&2047)===0||m.yield){
        m.yield=false;
        const wait=host.pump?.(m);if(wait)await wait;
      }
    }
  };
  return m;
}
