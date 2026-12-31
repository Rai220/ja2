import {inCombatView} from './combat.js';

// JA2 7609ru+fix. Let ScrollWorld handle speed, map boundaries, redraws
// and clipping just as it would after clicking a merc's portrait.
const slideTarget=0x4687d08,slideReason=0x4687d0c,mercSlide=254;
const noTarget=0xffffffff;

export function tacticalCamera(m){
  const {get,word,put,pw}=m;
  let selected=-1,lastTile=-1,goal=-1,ours=noTarget,held=false,remaining=0;
  let center,stalled=0,pauseUntil=0;
  function ownsSlide(){
    return ours!==noTarget&&get(slideTarget)===ours&&word(slideReason)===mercSlide;
  }
  function stop(){
    if(ownsSlide())put(slideTarget,noTarget);
    ours=noTarget;
  }
  function cancel(pointerY){
    // Leave time for a second click on the same tile. A manual pan or a
    // minimap click holds the view until a new destination is confirmed.
    if(selected!==-1&&pointerY<word(0xe2613ec))pauseUntil=m.now()+210;
    else held=true;
    stop();
  }
  function follow(){
    const {mem,view,keys}=m;
    const id=word(0x9b05e8);
    if(!inCombatView(m)||id>=254||id<mem[0x4687c54]||id>mem[0x4687c55]){
      selected=-1;
      return stop();
    }
    const p=get(0x4687ee8+id*4);
    if(!p||mem[p]!==id||!mem[p+0x1e]||!mem[p+0x28]||mem[p+0x78]||mem[p+0x99d]<15){
      selected=-1;
      return stop();
    }
    const tile=get(p+0x64),destination=get(p+0x9d4);
    const changed=id!==selected,moved=lastTile!==tile;
    if(changed||goal!==destination){held=false;stalled=0;}
    selected=id;lastTile=tile;goal=destination;
    if(changed||held||tile>=get(0x9b7270)*get(0x9b7274))return stop();

    // Arrow keys, edge scrolling and an explicit SetRenderCenter win.
    const mx=word(0x39fe1b4),my=word(0x39fe2f4);
    if(!mx||!my||mx>=799||my>=599||mem[0xe2613bb]||
       keys.has(37)||keys.has(38)||keys.has(39)||keys.has(40)||
       mem[0x39fe2b5]||mem[0x39fe2b0]||mem[0x39fe2b3]||mem[0x39fe2b2])return cancel();
    // Only ordinary movement mode. Leave aiming, path confirmation,
    // scripted events and JA2's own slides alone.
    if(get(0x9b18a8)!==2||mem[0xe2613b7])return stop();
    if(pauseUntil){
      if(m.now()<pauseUntil)return;
      pauseUntil=0;
    }
    const active=ownsSlide();
    if(!active){
      ours=noTarget;
      if(!moved||get(slideTarget)!==noTarget||mem[0xe2613be]||mem[0xe2613b6])return;
    }

    // Live isometric coordinates. The integer position cache can trail
    // a running merc by many tiles. The inventory covers the lower 80 px.
    const cx=word(0xe261298),cy=word(0xe26119c);
    const dx=view.getFloat32(p+0x54,true)-cx;
    const dy=view.getFloat32(p+0x58,true)-cy;
    const x=word(0xe2613e8)/2+2*(dx-dy);
    const terrain=mem[get(0xe3bb570)+60*tile+0x34];
    const y=word(0xe2613e4)/2+dx+dy+word(0xe2613b8)-terrain-50*mem[p+0x9d8];
    const bottom=word(0xe2613ec);
    const current=cx|cy<<16;
    if(active){
      // Stop well inside the viewport so we can walk several more tiles
      // between pans. Bound the attempt if a map edge blocks scrolling.
      stalled=current===center?stalled+1:0;
      if(stalled>=6||--remaining<=0||Math.abs(x-400)<160&&Math.abs(y-bottom/2)<80)return stop();
    }else{
      if(x>=90&&x<=710&&y>=130&&y<=bottom-75)return;
      // At a map edge, don't retry every step while the merc is visible.
      if(stalled>=6&&current===center&&x>=80&&x<=720&&y>=40&&y<=bottom-16)return;
      remaining=120;stalled=0;
      pw(slideReason,mercSlide);
      mem[0x5718a4c]=1;
    }
    center=current;
    put(slideTarget,ours=tile);
    // A portrait slide normally ends as soon as the tile touches the
    // viewport. Reset that counter only while following our own target.
    mem[0xa53ac3d]=0;
  }
  follow.cancel=cancel;
  return follow;
}
