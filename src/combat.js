// Offsets refer to the same 7609ru+fix build as the CPU module.
export const inCombatView=m=>m.get(0xbd5198)===5;

// Start the three first-frame requests in parallel with snapshot decoding.
// A restored battle needs the turn bar before the first update can finish.
const firstFrame=new Set(['data-1.13/scripts/overhead.lua',
  'data/interface/rect_800x600.sti','data/interface/timebargreen_800x600.sti']);
export function resumeGroups(files){
  return files.filter(f=>firstFrame.has(f.path.toLowerCase()))
    .flatMap(f=>f.spans?.map(span=>span[2])??[]);
}

// Byte ranges in ANIMS.SLF for the three human animation sets in this
// release. Prioritize idle actions and doors, then aiming, movement, cover
// and hits. This avoids downloading the entire 59 MB archive.
const modelByType=['s','m','s','f'];
const animations={
  s:[[49047386,49117985],[42184214,43784092],[46388564,51808552]],
  m:[[27939792,28023760],[22350677,22459893],[24860940,31263692]],
  f:[[18371956,18432092],[13583047,14230987],[16200993,20565270]]
};
function teamInSector(m){
  const members=[],models=new Set(),mem=m.mem;
  const first=mem[0x4687c54],last=mem[0x4687c55];
  for(let slot=0;slot<255;slot++){
    const p=0x4688b00+slot*0xa38;
    // Check ID, active flag, presence in the sector and merc profile.
    if(mem[p]!==slot||!mem[p+0x1e]||!mem[p+0x28])continue;
    const model=modelByType[mem[p+0x16]];
    if(model)models.add(model);
    if(slot<first||slot>last)continue;
    const profile=mem[p+0x32d];
    if(profile<200)members.push(String(profile).padStart(3,'0'));
  }
  return {members,models:[...models]};
}

// The first contact can otherwise request the turn indicator, subtitles,
// speech index, voice and stance animations serially during a single frame.
// Warm the same stores used for real reads. No game time or input waits here.
export function combatLoader(m,warmFiles,warmVoices){
  let last;
  return ()=>{
    if(!inCombatView(m)){last=undefined;return;}
    const {members,models}=teamInSector(m),key=members.join(',')+'|'+models.join('');
    if(key===last)return;
    last=key;
    const groups=new Set(),voices=[];
    function add(path,pos,end=pos){
      for(const [offset,size,group] of m.fs.files.get('data/'+path)?.spans??[]){
        if(pos===undefined||end>=offset&&pos<offset+size)groups.add(group);
      }
    }
    // A nearby enemy can open a door before the player's first action.
    for(const model of models)add('anims.slf',...animations[model][0]);
    add('interface/rect_800x600.sti');
    add('interface/timebargreen_800x600.sti');
    add('interface.slf',6481127); // TACTPOPUPBACKGROUND.PCX
    add('speech.slf');
    for(const id of members){
      add('mercedt/'+id+'.edt');
      voices.push('speech/'+id+'_001.wav','battlesnds/'+id+'_attn.wav','battlesnds/'+id+'_ok1.wav');
    }
    if(voices.length)warmVoices(voices);
    add('npcdata/civ37.edt');
    add('interface.slf',5387234); // POPUPBUTTONS.STI
    add('cursors.slf',110454); // CUR_WALK.STI
    for(const model of models){
      add('anims/'+model+'_merc/'+model+'_n_shot2.sti');
      add('anims/'+model+'_merc/'+model+'_p_run.sti');
      for(const range of animations[model])add('anims.slf',...range);
    }
    warmFiles([...groups]);
  };
}
