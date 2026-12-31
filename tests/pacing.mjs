import assert from 'node:assert/strict';
import test from 'node:test';
import {createPacer} from '../src/pacing.js';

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
