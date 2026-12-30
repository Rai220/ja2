// Offsets refer to the same 7609ru+fix build as the CPU module.
export const inCombatView=m=>m.get(0xbd5198)===5;

function teamInSector(m){
  const members=[],mem=m.mem;
  const first=mem[0x4687c54],last=mem[0x4687c55];
  for(let slot=first;slot<=last;slot++){
    const p=0x4688b00+slot*0xa38;
    // Check ID, active flag, presence in the sector and merc profile.
    if(mem[p]!==slot||!mem[p+0x1e]||!mem[p+0x28])continue;
    const profile=mem[p+0x32d];
    if(profile<200)members.push(String(profile).padStart(3,'0'));
  }
  return members;
}

// The first contact can otherwise request the turn indicator, subtitles,
// speech index, voice and stance animations serially during a single frame.
// Warm the same stores used for real reads. No game time or input waits here.
export function combatLoader(m,warmFiles,warmVoices){
  let last;
  return ()=>{
    if(!inCombatView(m)){last=undefined;return;}
    const members=teamInSector(m),key=members.join(',');
    if(key===last)return;
    last=key;
    const groups=new Set(),voices=[];
    function add(path,pos){
      for(const [offset,size,group] of m.fs.files.get('data/'+path)?.spans??[]){
        if(pos===undefined||pos>=offset&&pos<offset+size)groups.add(group);
      }
    }
    add('interface/timebargreen_800x600.sti');
    add('speech.slf');
    for(const id of members){
      add('mercedt/'+id+'.edt');
      voices.push('speech/'+id+'_001.wav','battlesnds/'+id+'_attn.wav','battlesnds/'+id+'_ok1.wav');
    }
    if(voices.length)warmVoices(voices);
    add('npcdata/civ37.edt');
    add('anims/s_merc/s_n_shot2.sti');
    // S_MERC/S_N_C_AI.STI and S_MERC/S_C_DIE.STI in the original SLF.
    add('anims.slf',47868597);
    add('anims.slf',43424953);
    warmFiles([...groups]);
  };
}
