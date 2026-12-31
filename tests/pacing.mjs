import assert from 'node:assert/strict';
import test from 'node:test';
import {createPacer} from '../src/pacing.js';
import {installWindows} from '../src/windows.js';

function clock(hz){
  let time=0,callback,timeout;
  const clear=()=>{callback=timeout=undefined;};
  const pacer=createPacer({
    performance:{now:()=>time},
    requestAnimationFrame:hz?(fn=>{callback=fn;}):undefined,
    cancelAnimationFrame:clear,
    setTimeout(fn,ms){callback=fn;timeout=ms;},
    clearTimeout:clear
  });
  function advance(ms){time+=ms;}
  function fire(){
    assert.ok(callback);
    if(timeout===undefined)time=(Math.floor(time*hz/1000+1e-6)+1)*1000/hz;
    else advance(Math.max(16,timeout));
    const fn=callback;clear();fn();
  }
  return {pacer,advance,fire,now:()=>time,pending:()=>!!callback,
    pump:(timer=true,tactical=true)=>pacer.pump(time,timer,tactical)};
}

test('Tactical pacing stays at 60 Hz on fast displays and skips missed deadlines',async()=>{
  for(const hz of [60,75,90,120,144,165,240,360]){
    const c=clock(hz);
    for(let i=0;i<=180;i++){
      const wait=c.pump();
      while(c.pending())c.fire();
      await wait;
      assert.ok(Math.abs(c.now()-i*1000/60)<17,hz+' Hz at tick '+i);
      c.advance(2);
    }
    c.advance(500);
    const late=c.pump();
    c.fire();await late;
    assert.equal(c.pump(false),undefined);
    assert.equal(c.pending(),false);
  }
});

test('A late timer wake does not cause a second sleep before handling input',async()=>{
  const c=clock();
  c.pump();c.advance(14);
  const pending=c.pump();
  c.fire();await pending;
  assert.equal(c.now(),30);
  assert.equal(c.pump(false),undefined);
  assert.equal(c.pending(),false);
});

test('Pause, resume and manual saves can interrupt both kinds of wait',async()=>{
  const c=clock(144);
  c.pump();c.advance(2);
  let wait=c.pump();
  c.fire(); // The 144 Hz display is early. A second refresh is pending.
  assert.ok(c.pending());
  c.pacer.wake();await wait;
  assert.equal(c.pending(),false);
  wait=c.pacer.pause();
  c.advance(600);c.pacer.wake();await wait;
  assert.equal(c.pending(),false);
  c.pacer.reset();
  const start=c.now();
  c.pump(true,false);c.advance(2);
  wait=c.pump(true,false);c.fire();await wait;
  assert.ok(Math.abs(c.now()-start-1000/36)<0.001);
});

function gameTimer(c,tactical=true){
  const api={},memory=new Map();
  let ticks=0;
  const m={host:{},pending:[],calls(){},write(){},log(){},reg(){},set(){},
    get:p=>memory.get(p)??0,put:(p,v)=>memory.set(p,v),
    install(name,n,fn){api[name]=fn;},
    invoke(fn,args,done){if(fn===42)ticks++;done?.();}
  };
  installWindows(m);
  m.now=c.now;
  m.put(0xbd5198,tactical?5:15);
  m.put(4,123);api.RegisterClassA(0);
  m.put(8,0x113);
  api.timeSetEvent(8,0,42,0,1);
  function step(video=false){
    if(video)m.videoTick();else api.DispatchMessageA(4);
    while(m.pending.length)m.pending.shift()();
    return ticks;
  }
  return step;
}

test('Tactical timer keeps the same 8 ms intervals across refresh rates and frame presents',async()=>{
  for(const hz of [60,75,90,120,144,165,240]){
    const c=clock(hz),step=gameTimer(c);
    for(let i=0;i<=600;i++){
      const wait=c.pump();
      while(c.pending())c.fire();
      await wait;
      assert.equal(step(),Math.floor(c.now()/8),hz+' Hz at frame '+i);
      c.advance(2);step(true);
    }
  }
});

test('Tactical timer caps catch-up after stalls and leaves menu cadence unchanged',()=>{
  const c=clock(60),step=gameTimer(c);
  c.advance(500);
  assert.equal(step(),8);
  assert.equal(step(),8);
  c.advance(8);
  assert.equal(step(),9);
  c.advance(500);
  assert.equal(step(true),10);
  assert.equal(step(),17);
  assert.equal(step(),17);
  const menu=gameTimer(c,false);
  c.advance(27);
  assert.equal(menu(),3);
  c.advance(5);
  assert.equal(menu(true),3);
  assert.equal(menu(),4);
});
