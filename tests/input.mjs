import test from 'node:test';
import assert from 'node:assert/strict';
import {connectInput} from '../src/input.js';

function game(t){
  const events=[],surface={setPointerCapture(){},addEventListener(name,fn){this['on'+name]=fn;}};
  const canvas={width:800,height:600,parentElement:surface,addEventListener(){},focus(){},
    getBoundingClientRect:()=>({left:32,top:12,width:1200,height:900})};
  let height=480;
  const prev=globalThis.window;
  globalThis.window=new EventTarget();
  t.after(()=>{if(prev)globalThis.window=prev;else delete globalThis.window;});
  connectInput({canvas,send:d=>events.push([d.msg,d.x,d.y]),mapHeight:()=>height,
    playing:()=>true,gesture(){},right:{}});
  const pointer=(action,x,y,pointerType='mouse')=>{
    const type='pointer'+action;
    surface['on'+type]({type,pointerType,pointerId:1,button:0,isPrimary:true,
      clientX:32+1.5*x,clientY:12+1.5*y,preventDefault(){}});
    return events.at(-1);
  };
  return {events,pointer,screen:h=>height=h};
}

test('Sector edges tolerate overshoot and jitter while pressing on a scaled canvas',t=>{
  const {pointer}=game(t);
  assert.deepEqual(pointer('move',786,162),[512,799,162]);
  assert.deepEqual(pointer('down',808,164),[513,799,164]);
  assert.deepEqual(pointer('up',780,165),[514,799,165]);
  assert.deepEqual(pointer('move',770,165),[512,770,165]);
  assert.deepEqual(pointer('move',13,161),[512,0,161]);
  assert.deepEqual(pointer('move',314,11),[512,314,0]);
  assert.deepEqual(pointer('move',345,468),[512,345,599]);
});

test('Edge targeting respects inventory, portraits, the minimap and menu controls',t=>{
  const {pointer,screen}=game(t);
  assert.deepEqual(pointer('move',5,520),[512,5,520]);
  assert.deepEqual(pointer('move',790,499),[512,790,499]);
  screen(400);
  assert.deepEqual(pointer('move',312,468),[512,312,468]);
  assert.deepEqual(pointer('move',312,392),[512,312,599]);
  screen(0);
  assert.deepEqual(pointer('move',787,12),[512,787,12]);
  assert.deepEqual(pointer('move',793,596),[512,793,596]);
});

test('Blur, cancellation and the end of a touch release the scroll direction',async t=>{
  const {events,pointer}=game(t);
  pointer('down',12,210);
  window.dispatchEvent(new Event('blur'));
  assert.deepEqual(events.slice(-2),[[514,0,210],[512,20,210]]);
  pointer('down',778,215,'touch');
  pointer('cancel',778,215,'touch');
  assert.deepEqual(events.slice(-2),[[514,799,215],[512,780,215]]);
  pointer('down',21,251,'touch');
  assert.deepEqual(pointer('up',21,251,'touch'),[514,0,251]);
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.deepEqual(events.at(-1),[512,20,251]);
});
