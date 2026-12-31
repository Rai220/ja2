import {functionRow,virtualKey} from './keys.js';

// Use the physical PC keys for game shortcuts on both Russian and Latin layouts.
const rows=[
  [1,'Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace Tab'],
  [16,'KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter ControlLeft'],
  [30,'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote ShiftLeft Backslash'],
  [44,'KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight NumpadMultiply AltLeft Space CapsLock'],
  [59,'F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 NumLock ScrollLock'],
  [71,'Numpad7 Numpad8 Numpad9 NumpadSubtract Numpad4 Numpad5 Numpad6 NumpadAdd Numpad1 Numpad2 Numpad3 Numpad0 NumpadDecimal'],
  [87,'F11 F12']
];
const scans={ControlRight:285,AltRight:312,ArrowUp:328,ArrowDown:336,ArrowLeft:331,ArrowRight:333,
  Home:327,End:335,PageUp:329,PageDown:337,Insert:338,Delete:339,NumpadEnter:284,NumpadDivide:309};
for(const [n,names] of rows)names.split(' ').forEach((s,i)=>scans[s]=n+i);
export function keyInfo(e,code=e.code){
  // F11/F12 remain browser shortcuts on a real keyboard. Only the Fn
  // row sends them to JA2, so they aren't assignable physical keys.
  const vk=code==='F11'?122:code==='F12'?123:virtualKey(code)||e.keyCode;
  return {type:'key',vk,scan:scans[code]||0};
}
export function connectInput({canvas,send,playing,gesture,escape,right,hand,mapHeight=()=>0,controls,help,fnMode=()=>false}){
  const surface=canvas.parentElement;
  const held=new Map(),buttons=new Map();
  let point={x:400,y:300},altClick=false,pickup=false,reset;
  const down=[513,519,516],up=[514,520,517];
  function map(e){
    clearTimeout(reset);
    const r=canvas.getBoundingClientRect();
    const w=canvas.width,h=canvas.height,bottom=mapHeight();
    let x=Math.min(w-1,Math.max(0,Math.floor((e.clientX-r.left)*w/r.width)));
    let y=Math.min(h-1,Math.max(0,Math.floor((e.clientY-r.top)*h/r.height)));
    // JA2 checks only the outermost 2–5 pixels. Allow for jitter
    // between button down and button up without snapping HUD buttons.
    if(bottom&&y<bottom){
      const band=e.pointerType==='touch'?24:15;
      if(x<band+(point.x===0?6:0))x=0;
      else if(w-x<=band+(point.x===w-1?6:0))x=w-1;
      if(y<band+(point.y===0?6:0))y=0;
      // South is triggered at the bottom of the screen. Also let
      // players target it above the portraits, where JA2 draws it.
      else if(bottom-y<=band+(point.y===h-1?6:0))y=h-1;
    }else if(bottom&&h-y<=5)y=h-1;
    return {x,y};
  }
  function mouse(msg,data=0){send({type:'mouse',msg,...point,data});}
  function move(e){
    const next=map(e);
    if(e.type==='pointermove'&&next.x===point.x&&next.y===point.y&&mapHeight())return;
    point=next;mouse(512);
  }
  function stopScroll(){
    clearTimeout(reset);
    const x=Math.min(canvas.width-20,Math.max(20,point.x));
    const y=Math.min(canvas.height-20,Math.max(20,point.y));
    if(x!==point.x||y!==point.y){
      point={x,y};send({type:'mouse',msg:512,x,y,release:true});
    }
  }
  function mode(value){right.setAttribute('aria-pressed',String(altClick=value));}
  // Let a touch or mouse user hold Ctrl for one action without a keyboard.
  function setHand(active){
    if(active===pickup)return;
    pickup=active;
    hand.setAttribute('aria-pressed',String(active));
    if(!held.has('ControlLeft')&&!held.has('ControlRight')){
      send({type:'key',vk:17,scan:29,down:active});
    }
  }
  if(hand)hand.onclick=()=>{
    if(!playing()||!mapHeight())return;
    mode(false);setHand(!pickup);canvas.focus({preventScroll:true});
  };
  right.onclick=()=>{setHand(false);mode(!altClick);};
  surface.oncontextmenu=e=>{if(playing())e.preventDefault();};
  surface.addEventListener('pointermove',e=>{if(playing()&&e.isPrimary)move(e);},true);
  surface.onpointerdown=e=>{
    if(!playing()||!e.isPrimary||e.button>2)return;
    e.preventDefault();gesture();canvas.focus({preventScroll:true});
    surface.setPointerCapture(e.pointerId);
    move(e);
    const which=altClick||e.ctrlKey&&e.pointerType==='touch'?2:e.button;
    if(altClick)mode(false);
    buttons.set(e.pointerId,which);mouse(down[which]);
  };
  surface.onpointerup=surface.onpointercancel=surface.onlostpointercapture=e=>{
    if(!buttons.has(e.pointerId))return;
    if(e.type==='pointerup')point=map(e);
    mouse(up[buttons.get(e.pointerId)]);buttons.delete(e.pointerId);
    setHand(false);
    if(e.type!=='pointerup')stopScroll();
    // Leave time for JA2 to process the tap before moving off the edge.
    else if(e.pointerType==='touch')reset=setTimeout(stopScroll,120);
  };
  surface.onpointerleave=e=>{
    if(playing()&&!buttons.size&&e.pointerType!=='touch')stopScroll();
  };
  canvas.addEventListener('wheel',e=>{
    if(!playing()||e.ctrlKey||!e.deltaY)return;
    e.preventDefault();point=map(e);mouse(522,(e.deltaY<0?120:-120)<<16);
  },{passive:false});
  function release(){
    setHand(false);
    for(const key of held.values())send({...key,down:false});
    held.clear();
    for(const button of buttons.values())mouse(up[button]);
    buttons.clear();
    if(altClick)mode(false);
    stopScroll();
  }
  release.cancelHand=()=>setHand(false);
  function resolve(e,code){
    // Preserve JA2's modifier shortcuts, and normal typing on the laptop.
    if(!mapHeight()||e.ctrlKey||e.altKey||e.shiftKey)return keyInfo(e,code);
    const index=fnMode()?functionRow.indexOf(code):-1;
    if(index!==-1)code='F'+(index+1);
    return keyInfo(e,controls?controls.action(code):code);
  }
  release.functionKey=(code,e)=>{
    if(!playing())return;
    gesture();setHand(false);
    const key=resolve(e,code);
    if(![...held.values()].some(k=>k.vk===key.vk)){
      send({...key,down:true});send({...key,down:false});
    }
    canvas.focus({preventScroll:true});
  };
  window.addEventListener('blur',release);
  window.addEventListener('keydown',e=>{
    if(!playing()){
      if(e.key==='Escape')escape();
      return;
    }
    if(e.metaKey||['F11','F12'].includes(e.code)||e.altKey&&e.code==='Tab')return;
    if(pickup)setHand(false);
    if(e.target instanceof HTMLButtonElement&&['Space','Enter'].includes(e.code))return;
    if(help&&mapHeight()&&e.key==='?'&&!e.ctrlKey&&!e.altKey){
      e.preventDefault();if(!e.repeat)help();return;
    }
    const key=resolve(e,e.code);if(!key.vk)return;
    e.preventDefault();
    if(e.repeat)return;
    gesture();held.set(e.code,key);send({...key,down:true});
  });
  window.addEventListener('keyup',e=>{
    const key=held.get(e.code);
    if(!key)return;
    e.preventDefault();send({...key,down:false});held.delete(e.code);
  });
  return release;
}
