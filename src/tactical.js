// Optional translated routines for the verified 7609ru+fix build. See
// tools/tactical.py. Registers, stack, heap and surfaces are shared with
// the interpreter. No second emulated process or copy of game RAM.
export async function createTactical(machine,bytes,regs){
  const module=bytes instanceof WebAssembly.Module?bytes:await WebAssembly.compile(bytes);
  const {cpu,alloc,release}=machine;
  const meta=new Uint32Array(WebAssembly.Module.customSections(module,'entries')[0]);
  const [count,guards]=meta;
  if(!count||guards>count||2+count*2+guards!==meta.length)throw Error('Неверная таблица модуля');
  const stops=meta.slice(2+count*2);
  const {exports}=await WebAssembly.instantiate(module,{env:{
    memory:cpu.memory,atan2:Math.atan2,allocate:(n,z)=>alloc(n>>>0,!!z),release:p=>release(p>>>0)
  }});
  // The first 12 words match State in tools/tactical.py. The dispatch
  // table lives outside guest RAM and is rebuilt on each session.
  const capacity=1<<Math.ceil(Math.log2(count*3));
  const state=cpu.malloc(48+8*capacity);
  if(!state)throw Error('Недостаточно памяти для ускорения');
  let words=new Uint32Array(cpu.memory.buffer);
  const base=state>>>2,start=base+12,mask=capacity-1;
  words.fill(0,base,start+capacity*2);
  words[base+8]=cpu.translate(0,1);
  words[base+9]=mask;
  const known=new Set();
  for(let i=0;i<count;i++){
    const pc=meta[2+2*i];
    known.add(pc);
    let slot=Math.imul(pc,2654435761)>>>12;
    while(words[start+2*(slot&mask)])slot++;
    const p=start+2*(slot&mask);
    words[p]=pc;words[p+1]=meta[3+2*i];
  }
  return {
    stops,has:pc=>known.has(pc),
    run(pc){
      if(words.buffer!==cpu.memory.buffer)words=new Uint32Array(cpu.memory.buffer);
      for(let i=0;i<8;i++)words[base+i]=words[regs+2*i];
      words[base+10]=cpu.reg_read('EFLAGS');
      words[base+11]=cpu.reg_read('FPCW');
      const next=exports.run(state,pc)>>>0;
      for(let i=0;i<8;i++)words[regs+2*i]=words[base+i];
      cpu.reg_write('EFLAGS',words[base+10]);
      return next;
    }
  };
}
