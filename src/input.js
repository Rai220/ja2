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
export function keyInfo(e){
  const code=e.code;
  const vk=/^Key[A-Z]$/.test(code)?code.charCodeAt(3):/^Digit[0-9]$/.test(code)?code.charCodeAt(5):e.keyCode;
  return {type:'key',vk,scan:scans[code]||0};
}
export function connectInput({canvas,send,playing,gesture,escape,right}){
  const held=new Map(),buttons=new Map();
  let point={x:400,y:300},altClick=false;
  const down=[513,519,516],up=[514,520,517];
  function map(e){
    const r=canvas.getBoundingClientRect();
    const x=Math.floor((e.clientX-r.left)*canvas.width/r.width);
    const y=Math.floor((e.clientY-r.top)*canvas.height/r.height);
    return {x:Math.min(canvas.width-1,Math.max(0,x)),y:Math.min(canvas.height-1,Math.max(0,y))};
  }
  function mouse(msg,data=0){send({type:'mouse',msg,...point,data});}
  function move(e){point=map(e);mouse(512);}
  function mode(value){right.setAttribute('aria-pressed',String(altClick=value));}
  right.onclick=()=>mode(!altClick);
  canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onpointermove=e=>{if(playing()&&e.isPrimary)move(e);};
  canvas.onpointerdown=e=>{
    if(!playing()||!e.isPrimary||e.button>2)return;
    e.preventDefault();gesture();canvas.focus({preventScroll:true});
    canvas.setPointerCapture(e.pointerId);
    move(e);
    const which=altClick||e.ctrlKey&&e.pointerType==='touch'?2:e.button;
    if(altClick)mode(false);
    buttons.set(e.pointerId,which);mouse(down[which]);
  };
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if(!buttons.has(e.pointerId))return;
    if(e.type==='pointerup')point=map(e);
    mouse(up[buttons.get(e.pointerId)]);buttons.delete(e.pointerId);
  };
  canvas.onpointerleave=e=>{
    if(playing()&&!buttons.size&&e.pointerType==='mouse'){
      // Stop edge scrolling when the pointer leaves the play area.
      point={x:Math.min(canvas.width-20,Math.max(20,point.x)),y:Math.min(canvas.height-20,Math.max(20,point.y))};mouse(512);
    }
  };
  canvas.addEventListener('wheel',e=>{
    if(!playing()||e.ctrlKey||!e.deltaY)return;
    e.preventDefault();point=map(e);mouse(522,(e.deltaY<0?120:-120)<<16);
  },{passive:false});
  function release(){
    for(const key of held.values())send({...key,down:false});
    held.clear();
    for(const button of buttons.values())mouse(up[button]);
    buttons.clear();
  }
  window.addEventListener('blur',release);
  window.addEventListener('keydown',e=>{
    if(!playing()){
      if(e.key==='Escape')escape();
      return;
    }
    if(e.metaKey||['F11','F12'].includes(e.code)||e.altKey&&e.code==='Tab')return;
    if(e.target instanceof HTMLButtonElement&&['Space','Enter'].includes(e.code))return;
    const key=keyInfo(e);if(!key.vk)return;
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
