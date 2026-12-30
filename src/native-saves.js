// JA2 maintains its own VFS registry above the Win32 file APIs. A restored
// menu has already scanned the profile. Register saved slots through the
// game's FileOpen/FileClose pair before handing control back to the menu.
export const directory='profiles/userprofile_ja2113/savedgames/';
export const validName=name=>/^[a-z0-9_ -]{1,100}\.sav$/i.test(name);
const menu={open:0x513380,close:0x513050,anySaves:0x461420,enable:0x508d40,button:0xc2e2b8};
const scratch=0xd000;
async function guest(m,fn,args){
  const regs=['EAX','ECX','EDX','EBP','ESP','ESI','EDI','EBX','EFLAGS'];
  const saved=regs.map(m.reg);
  let value,done=false;
  m.invoke(fn,args,v=>{done=true;value=v;});
  while(!done){
    const wait=m.step();if(wait)await wait;
  }
  regs.forEach((k,i)=>m.set(k,saved[i]));
  return value;
}
export async function mountSlots(m,slots){
  if(!slots.length)return;
  for(const {name,data,time} of slots){
    if(!validName(name)||!data?.length)continue;
    m.write(scratch,'SavedGames\\'+name);
    const handle=await guest(m,menu.open,[scratch,0x22,0,0]);
    if(!handle)throw Error('Не удалось открыть игровой слот');
    await guest(m,menu.close,[handle]);
    m.fs.insert(directory+name,{size:data.length,data,dirty:true,modified:time});
  }
  m.mem.fill(0,scratch,scratch+160);
  if(await guest(m,menu.anySaves,[])&255)await guest(m,menu.enable,[m.get(menu.button)]);
}
