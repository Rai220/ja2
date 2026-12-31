import test from 'node:test';
import assert from 'node:assert/strict';
import {controls,commands,caption,commandNames} from '../src/keys.js';
import {keyInfo,connectInput} from '../src/input.js';

test('Binding swaps retain a one-to-one mapping through reload and reset',()=>{
  let value;
  const store=()=>({getItem:()=>value,setItem:(key,v)=>value=v,removeItem:()=>value=undefined});
  const layout=controls(store);
  assert.equal(layout.changed,false);
  assert.equal(layout.swap('KeyR','KeyC'),true);
  assert.equal(layout.swap('KeyR','ArrowUp'),true);
  assert.equal(layout.swap('KeyD','F11'),false);
  const loaded=controls(store);
  assert.equal(loaded.physical('KeyR'),'ArrowUp');
  assert.equal(loaded.action('KeyC'),'ArrowUp');
  assert.equal(loaded.action('KeyR'),'KeyC');
  assert.equal(caption('KeyR',true),'R / К');
  assert.equal(commandNames.size,commands.flatMap(([,list])=>list).length);
  for(const code of commandNames.keys()){
    const key=keyInfo({},loaded.action(loaded.physical(code)));
    assert.ok(key.vk&&key.scan,code);
    assert.deepEqual(key,keyInfo({code}));
  }
  assert.equal(loaded.reset(),true);
  assert.equal(controls(store).changed,false);
  value='[["KeyR","KeyS"]]'; // Incomplete exchange
  assert.equal(controls(store).changed,false);
  const blocked=controls(()=>{throw Error('blocked');});
  assert.equal(blocked.swap('KeyR','KeyZ'),false);
  assert.equal(blocked.action('KeyZ'),'KeyR');
});

test('Physical remaps affect both edges of a tactical keystroke but preserve typing and combinations',t=>{
  const prev=globalThis.window,buttons=globalThis.HTMLButtonElement;
  globalThis.window=new EventTarget();
  globalThis.HTMLButtonElement=class{};
  t.after(()=>{
    if(prev)globalThis.window=prev;else delete globalThis.window;
    if(buttons)globalThis.HTMLButtonElement=buttons;else delete globalThis.HTMLButtonElement;
  });
  const events=[],layout=controls(()=>null);
  let height=480;
  layout.swap('KeyR','KeyC');
  const canvas={parentElement:{addEventListener(){}},addEventListener(){}};
  connectInput({canvas,controls:layout,playing:()=>true,mapHeight:()=>height,gesture(){},right:{},
    send:e=>events.push([e.vk,e.scan,e.down])});
  const press=(down,altKey=false)=>window.dispatchEvent(Object.assign(new Event(down?'keydown':'keyup'),
    {code:'KeyR',key:'к',altKey}));
  press(true);height=0;press(false);
  press(true);press(false);height=480;
  press(true,true);press(false);
  assert.deepEqual(events,[[67,46,true],[67,46,false],[82,19,true],[82,19,false],[82,19,true],[82,19,false]]);
});
