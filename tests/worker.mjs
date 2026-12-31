import test from 'node:test';
import assert from 'node:assert/strict';
import {directory} from '../src/native-saves.js';
import {installWindows} from '../src/windows.js';
import {createSession} from '../src/worker.js';

function setup(write=async()=>true){
  const messages=[];
  const m={host:{},install(){},calls(){},get:()=>0,word:()=>254,mem:{},write(){},fs:{files:new Map()},snapshot:()=>Uint8Array.of(1)};
  installWindows(m);
  m.events.length=0;
  const session=createSession(m,write,(type,{slot})=>messages.push([type,slot]));
  return {m,session,messages};
}

test('Movie and pause accept releases, ignore new input and unblock queued saves',async()=>{
  const {m,session,messages}=setup();
  const key={type:'key',vk:38,scan:328};
  const mouse=msg=>({type:'mouse',msg,x:200,y:150});
  session.input({...key,down:true});
  for(const msg of [513,516,519])session.input(mouse(msg));
  m.events.length=0;
  session.input({type:'save',slot:'manual'});
  assert.equal(session.update(0),undefined);

  session.input({...key,vk:37,down:true},true);
  session.input({...key,down:false},true);
  session.input(mouse(512),true);
  session.input(mouse(513),true);
  assert.equal(m.keys.size,0);
  assert.deepEqual(m.events.map(e=>e[0]),[257]);
  m.events.length=0;
  assert.equal(session.update(1),undefined); // Mouse is still held.
  for(const msg of [514,517,520,520])session.input(mouse(msg),true);
  assert.deepEqual(m.events.map(e=>e[0]),[514,517,520]);
  assert.equal(session.update(2),undefined); // Guest has yet to consume the releases.
  m.events.length=0;
  await session.update(3);
  assert.deepEqual(messages,[['saving','manual'],['saved','manual']]);
});

test('Rewriting a native slot after a failed write schedules the newest bytes immediately',async()=>{
  const writes=[];
  const {m,session,messages}=setup(async(slot,bytes,time)=>{
    writes.push([slot,bytes[0],time]);
    if(writes.length===2)throw Error('quota');
    return true;
  });
  const path=directory+'savegame01.sav';
  const file={size:1,data:Uint8Array.of(7),modified:55};
  m.fs.files.set(path,file);
  session.changed(path,file.data);
  await session.update(10);
  assert.deepEqual(messages.at(-1),['saveError','auto']);
  assert.equal(session.update(11),undefined);
  file.data[0]=9;file.modified=60;
  session.changed(path,file.data);
  await session.update(12);
  assert.deepEqual(messages.at(-1),['saved','auto']);
  assert.deepEqual(writes.filter(([slot])=>slot.startsWith('file/')),
    [['file/savegame01.sav',7,55],['file/savegame01.sav',9,60]]);
});

test('A failed snapshot retries on the next autosave interval without further input',async()=>{
  const {m,session,messages}=setup();
  const snapshot=m.snapshot;
  m.snapshot=()=>{throw Error('callback in progress');};
  session.input({type:'save',slot:'manual'});
  await session.update(0);
  assert.deepEqual(messages.at(-1),['saveError','manual']);
  m.snapshot=snapshot;
  assert.equal(session.update(89999),undefined);
  await session.update(90000);
  assert.deepEqual(messages.at(-1),['saved','auto']);
  assert.equal(session.update(180000),undefined);
});

test('Input and background requests during an in-flight save are retained',async()=>{
  let finish;
  const {m,session,messages}=setup(slot=>slot==='auto'?true:new Promise(resolve=>{finish=resolve;}));
  session.input({type:'save',slot:'manual'});
  const pending=session.update(0);
  for(const down of [true,false])session.input({type:'key',vk:83,down});
  m.events.length=0;
  session.input({type:'background'});
  assert.equal(session.update(1),undefined);
  finish(true);await pending;
  await session.update(2);
  assert.deepEqual(messages,[['saving','manual'],['saved','manual'],['saving','auto'],['saved','auto']]);
});

test('A fast tactical tap survives to the next update and cannot leave a held button on pause',()=>{
  const {m,session}=setup();
  m.get=a=>a===0xbd5198?5:0;
  m.word=a=>a===0xe2613ec?480:254;
  const send=(msg,x,y,release=false)=>session.input({type:'mouse',msg,x,y,release});
  send(512,117,121);send(513,117,121);send(514,117,121);
  assert.deepEqual(m.events.map(e=>e[0]),[512,513]);
  m.events.length=0;
  session.tick();
  assert.deepEqual(m.events.map(e=>e[0]),[514]);
  session.tick();m.events.length=0;
  send(512,799,150);
  for(let i=0;i<12;i++)session.tick();
  send(513,799,150);send(514,799,150);send(512,780,150,true);
  session.suspend();
  assert.deepEqual(m.events.map(e=>e[0]),[512,513,514,512]);
  assert.deepEqual(m.cursor,[780,150]);
  m.events.length=0;
  session.tick();
  assert.equal(m.events.length,0);
});
