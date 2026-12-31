import test from 'node:test';
import assert from 'node:assert/strict';
import {tacticalCamera} from '../src/camera.js';

const p=0x4688b00,slide=0x4687d08,none=0xffffffff;
function scene(){
  // Sparse addresses for a selected merc in the Omerta tactical view.
  const ram={
    0xbd5198:5,0x9b18a8:2,0x9b7270:160,0x9b7274:160,
    0x39fe1b4:400,0x39fe2f4:220,0x4687c55:33,0x4687ee8:p,
    0xe261298:755,0xe26119c:355,0xe2613e8:800,0xe2613e4:480,0xe2613ec:480,
    [slide]:none,[p+0x1e]:1,[p+0x28]:1,[p+0x99d]:85,
    [p+0x64]:4871,[p+0x9d4]:4871,[p+0x54]:715,[p+0x58]:305
  };
  const mem=new Proxy(ram,{get:(ram,address)=>ram[address]??0});
  const get=a=>mem[a],put=(a,v)=>{mem[a]=v;},keys=new Set();
  let time=0;
  const follow=tacticalCamera({get,word:get,put,pw:put,mem,keys,view:{getFloat32:get},now:()=>time});
  follow();
  function walk(){
    mem[p+0x64]+=161;
    mem[p+0x54]+=10;
    mem[p+0x58]+=10;
    follow();
  }
  function run(){
    mem[0xe261298]=1265;mem[0xe26119c]=865;
    mem[p+0x9d4]=15496;
    walk();
  }
  return {mem,keys,follow,walk,run,advance:ms=>{time+=ms;}};
}

test('A confirmed route follows the selected merc only after movement starts',()=>{
  const {mem,follow,walk}=scene();
  mem[0xe261298]=1265;mem[0xe26119c]=865;
  follow();
  assert.equal(mem[slide],none);
  mem[0x9b18a8]=6; // Waiting for confirmation of the new path.
  walk();
  assert.equal(mem[slide],none);
  mem[0x9b18a8]=2;mem[p+0x9d4]=15496;
  walk();
  assert.equal(mem[slide],mem[p+0x64]);
  assert.equal(mem[0x4687d0c],254);
  mem[0xa53ac3d]=1;
  walk();
  assert.equal(mem[slide],mem[p+0x64]);
  assert.equal(mem[0xa53ac3d],0);
  mem[0xe261298]=775;mem[0xe26119c]=375;
  follow();
  assert.equal(mem[slide],none);
});

test('Manual controls keep the chosen view for the rest of this route',()=>{
  for(const input of ['edge','arrow','click']){
    const {mem,keys,follow,walk,run}=scene();
    run();
    assert.notEqual(mem[slide],none);
    if(input==='edge')mem[0x39fe1b4]=799;
    if(input==='arrow')keys.add(38);
    if(input==='click')follow.cancel(512);
    follow();
    assert.equal(mem[slide],none);
    mem[0x39fe1b4]=400;keys.clear();
    walk();
    assert.equal(mem[slide],none);
    mem[p+0x9d4]=13720;
    walk();
    assert.equal(mem[slide],mem[p+0x64]);
  }
});

test('A second click on a moving route keeps the target still, then following resumes',()=>{
  const {mem,follow,walk,run,advance}=scene();
  run();
  follow.cancel(220);
  advance(160);
  walk();
  assert.equal(mem[slide],none);
  follow.cancel(220);
  advance(150);
  walk();
  assert.equal(mem[slide],none);
  advance(100);
  walk();
  assert.equal(mem[slide],mem[p+0x64]);
});

test('A native slide takes priority, including when the player cancels following',()=>{
  const {mem,follow,walk,run}=scene();
  run();
  mem[slide]=6803;
  mem[0xa53ac3d]=2;
  walk();follow.cancel();
  assert.equal(mem[slide],6803);
  assert.equal(mem[0xa53ac3d],2);
});

test('Selection changes, incapacitation, locked UI and leaving tactics end the slide',()=>{
  for(const [addr,value] of [[0x9b05e8,254],[p+0x28,0],[p+0x78,1],[0x9b18a8,15],[0xbd5198,4]]){
    const {mem,follow,run}=scene();
    run();
    mem[addr]=value;
    follow();
    assert.equal(mem[slide],none);
  }
});

test('Inventory, roofs and a blocked map edge affect following',()=>{
  const {mem,follow,walk}=scene();
  mem[p+0x9d4]=15496;
  for(let i=0;i<9;i++)walk();
  assert.equal(mem[slide],none); // y=330, still above the squad panel.
  mem[0xe2613ec]=400;
  walk();
  assert.notEqual(mem[slide],none);
  for(let i=0;i<6;i++)follow();
  walk();
  assert.equal(mem[slide],none);
  const roof=scene();
  roof.mem[p+0x9d8]=1;
  roof.walk();
  assert.notEqual(roof.mem[slide],none); // y=120 on the roof.
});
