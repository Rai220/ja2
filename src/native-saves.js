// JA2 maintains its own VFS registry above the Win32 file APIs. A restored
// menu has already scanned the profile. Register saved slots through the
// game's FileOpen/FileClose pair before handing control back to the menu.
export const directory='profiles/userprofile_ja2113/savedgames/';
export const validName=name=>/^[a-z0-9_ -]{1,100}\.sav$/i.test(name);
const menu={open:0x513380,close:0x513050,anySaves:0x461420,enable:0x508d40,button:0xc2e2b8};
const scratch=0xd000;

// In 7609 the Continue button checks the current page only. If there
// are no saves on that page, find the first nonempty campaign slot.
// The eight reserved slots precede SaveGame01.sav.
export function firstSlot(m){
  if(m.mem[0xc32f34])return -1;
  const files=m.fs.dirs.get(directory.slice(0,-1));
  let first=248;
  if(files)for(const [name,f] of files){
    if(f.size<0x52c)continue;
    if(/^(?:quicksave|autosavegame\d+|autosavegameendturn\d+)\.sav$/.test(name))return 0;
    const match=/^savegame(\d+)\.sav$/.exec(name);
    if(match)first=Math.min(first,+match[1]+7);
  }
  return first<248?first:-1;
}
export function installSavePages(m){
  m.fast(0x46147a,()=>{
    if(firstSlot(m)>=0)return 0x46148b;
    m.set('EAX',m.reg('EAX')&~255);return 0x46147c;
  });
  m.fast(0x464bd4,()=>{
    const current=m.get(0xbd6158)|0,first=firstSlot(m);
    const later=first>=m.word(0xc357dc)&&current<first;
    m.set('EAX',later?first:current);
    return 0x464bd9;
  });
}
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
