// Offsets refer to the same 7609ru+fix build as the CPU module.
export const inCombatView=m=>m.get(0xbd5198)===5;

// At 100% an exhausted, normally equipped merc recovers only 0.75 points
// per five-second update. 700% reaches the 10-point wake threshold in two
// recovery updates. JA2 still decides who can recover and when to get up.
export const realTimeBreathRecovery=700;

// Old snapshots contain a parsed APBPConstants.ini. Native loads and new
// campaigns instead read the same setting from the packaged file.
export function restoreBreathSettings(m){
  const realTimeRecovery=0xbd64b6; // BP_RT_BREATH_RECOVER_MODIFIER
  if(m.word(realTimeRecovery)===100)m.pw(realTimeRecovery,realTimeBreathRecovery);
}

// Start the three first-frame requests in parallel with snapshot decoding.
// A restored battle needs the turn bar before the first update can finish.
const firstFrame=new Set(['data-1.13/scripts/overhead.lua',
  'data/interface/rect_800x600.sti','data/interface/timebargreen_800x600.sti']);
export function resumeGroups(files){
  return files.filter(f=>firstFrame.has(f.path.toLowerCase()))
    .flatMap(f=>f.spans?.map(span=>span[2])??[]);
}

// Preload only on an exit click, using the selected merc's surface sector.
export function exitGroups(m,maps,x,y){
  if(!maps||!inCombatView(m))return;
  const id=m.word(0x9b05e8);
  if(id<m.mem[0x4687c54]||id>m.mem[0x4687c55]||id>=254)return;
  const p=m.get(0x4687ee8+4*id);
  if(!p||!m.mem[p+0x28]||m.mem[p+0x39c])return;
  let col=m.word(p+0x398),row=m.word(p+0x39a);
  if(y===0)row--;
  else if(y===599)row++;
  else if(y>=m.word(0xe2613ec))return;
  else if(x===0)col--;
  else if(x===799)col++;
  else return;
  const groups=maps[String.fromCharCode(96+row)+col];
  if(!groups)return;
  // The first exit to eastern Omerta also needs the daytime loading screen.
  if(row===1&&(col===9||col===10)){
    const screen=m.fs.files.get('data/loadscreens.slf')?.spans?.find(([a,n])=>a<=9854721&&a+n>9854721);
    if(screen)return [...groups,screen[2]];
  }
  return groups;
}

// Byte ranges in ANIMS.SLF for the three human animation sets in this
// release. Prioritize doors, then warm the full range for each active
// model. Hit reactions and idle animations are chosen at random.
const modelByType=['s','m','s','f'];
const animations={
  s:{door:49047386,start:42184214,end:53332809},
  m:{door:27939792,start:21676654,end:33396791},
  f:{door:18371956,start:13241128,end:21676653}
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
    for(const model of models)add('anims.slf',animations[model].door);
    add('interface/rect_800x600.sti');
    add('interface/timebargreen_800x600.sti');
    add('interface.slf',6481127); // TACTPOPUPBACKGROUND.PCX
    add('speech.slf');
    for(const id of members){
      add('mercedt/'+id+'.edt');
      voices.push('speech/'+id+'_001.wav','battlesnds/'+id+'_attn.wav','battlesnds/'+id+'_ok1.wav');
    }
    // Queue victory lines after every squad member's first-contact cues.
    for(const id of members)voices.push('speech/'+id+'_065.wav');
    if(voices.length)warmVoices(voices);
    add('npcdata/civ37.edt');
    add('interface.slf',5387234); // POPUPBUTTONS.STI
    add('cursors.slf',110454); // CUR_WALK.STI
    for(const model of models){
      const {start,end}=animations[model];
      add('anims.slf',start,end);
      // Loose sprite overrides can be used instead of their SLF entries.
      const overrides=m.fs.dirs.get('data/anims/'+model+'_merc');
      for(const file of overrides?.values()??[]){
        for(const span of file.spans??[])groups.add(span[2]);
      }
    }
    warmFiles([...groups]);
  };
}
