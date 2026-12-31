import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {importKey,seal,open,unlock,createStore,gzip} from '../src/storage.js';
import {normalize,installFiles} from '../src/files.js';
import {keyInfo} from '../src/input.js';
import {combatLoader,resumeGroups,exitGroups} from '../src/combat.js';

const makeKey=()=>importKey(randomBytes(32).toString('base64url'));
test('Exit clicks warm the adjacent surface sector, skipping HUD clicks and underground travel',()=>{
  const p=0x4688b00;
  const mem={0xbd5198:5,0x9b05e8:0,0x4687ee8:p,0xe2613ec:480,
    [p+0x28]:1,[p+0x398]:9,[p+0x39a]:1};
  const get=a=>mem[a]??0;
  const m={mem,get,word:get,fs:{files:new Map([['data/loadscreens.slf',{spans:[[9800000,700000,213]]}]])}};
  const maps={a8:[246],a10:[243],b9:[12,13]};
  assert.deepEqual(exitGroups(m,maps,799,177),[243,213]);
  assert.deepEqual(exitGroups(m,maps,0,177),[246]);
  assert.deepEqual(exitGroups(m,maps,410,599),[12,13]);
  assert.equal(exitGroups(m,maps,799,520),undefined);
  assert.equal(exitGroups(m,maps,410,0),undefined);
  mem[p+0x39c]=1;
  assert.equal(exitGroups(m,maps,799,177),undefined);
});
test('Only a complete canonical key opens the authenticated index',async()=>{
  const text=randomBytes(32).toString('base64url');
  for(const bad of ['',text+'=',text.slice(0,-1),text.slice(0,-1)+'b'])await assert.rejects(importKey(bad));
  const key=await importKey(text);
  assert.equal(key.extractable,false);
  const blob=await seal(key,await gzip(new TextEncoder().encode('{"version":1}')),'index');
  const load=async()=>blob;
  await assert.rejects(unlock(await makeKey(),'',load));
  assert.equal((await unlock(key,'',load)).version,1);
  await assert.rejects(open(key,blob,'piece'));
  blob[13]^=1;
  await assert.rejects(unlock(key,'',load));
});
test('Segmented VFS reads span blocks, fill holes and deduplicate concurrent downloads',async()=>{
  const key=await makeKey();
  const blocks=await Promise.all([[1,2,3],[4,5,6]].map(async b=>seal(key,await gzip(Uint8Array.from(b)),'piece')));
  const index={files:{mapping:[['a',7,[[0,3,0,0],[4,3,1,0]]]],groups:[[0],[1]]}};
  const hits=[];
  const s=createStore(key,index,async i=>{hits.push(i);return blocks[i];});
  const [a,b]=await Promise.all([s.read(s.files[0],1,5),s.read(s.files[0],4,3)]);
  assert.deepEqual([...a],[2,3,0,4,5]);
  assert.deepEqual([...b],[4,5,6]);
  assert.deepEqual(hits,[0,1]);
  assert.deepEqual([...s.read(s.files[0],2,4)],[3,0,4,5]);
});
test('Combat preloading follows active mercs and reuses encrypted voice groups',async()=>{
  const key=await makeKey();
  assert.deepEqual(resumeGroups([
    {path:'data-1.13/Scripts/Overhead.lua',spans:[[0,100,91,0]]},
    {path:'data/Interface/Rect_800x600.sti',spans:[[0,80,92,0]]},
    {path:'data/other.bin',spans:[[0,80,93,0]]}
  ]),[91,92]);
  const packet=await seal(key,Uint8Array.of(5,6,7),'piece');
  const tracks={'speech/004_001.ogg':[0,0,2,200],'battlesnds/004_attn.wav':[0,2,1,480]};
  const index={files:{mapping:[],groups:[]},audio:{groups:['a'],tracks}};
  const hits=[],s=createStore(key,index,async id=>{hits.push(id);return packet;});
  let screen=15;
  const mem={0x4687c54:0,0x4687c55:1};
  const p=0x4688b00;
  mem[p]=0;mem[p+0x1e]=1;mem[p+0x28]=1;mem[p+0x32d]=4;
  mem[p+0xa38]=1;mem[p+0xa38+0x1e]=1;mem[p+0xa38+0x32d]=5;
  const files=new Map([
    ['data/mercedt/004.edt',{spans:[[0,12,1,0]]}],
    ['data/mercedt/005.edt',{spans:[[0,12,2,0]]}],
    ['data/speech.slf',{spans:[[0,1,1,0]]}]
  ]);
  const groups=[],voices=[];
  const warm=combatLoader({get:()=>screen,mem,fs:{files,dirs:new Map()}},list=>groups.push(list),list=>voices.push(list));
  warm();
  assert.deepEqual(groups,[]);
  screen=5;warm();warm();
  assert.deepEqual(groups,[[1]]);
  assert.equal(voices.length,1);
  assert.equal(voices[0].length,4);
  assert.equal(voices[0].at(-1),'speech/004_065.wav');
  assert.ok(voices[0].every(path=>path.includes('/004_')));
  await Promise.all([s.warmVoices(voices[0]),s.warmVoices(voices[0])]);
  assert.deepEqual([...await s.track('speech/004_001.wav')],[5,6]);
  assert.deepEqual([...await s.track('battlesnds/004_attn.wav')],[7]);
  assert.deepEqual(hits,['a']);
  mem[p+0xa38+0x28]=1;
  warm();assert.deepEqual(groups,[[1],[1,2]]);
});
test('A tactical resume prioritizes movement and ignores actors outside the sector',()=>{
  const p=0x4688b00,q=p+38*0xa38;
  const mem={0x4687c54:0,0x4687c55:33};
  for(const [ptr,slot,type] of [[p,0,3],[q,38,0]]){
    mem[ptr]=slot;mem[ptr+0x16]=type;mem[ptr+0x1e]=1;mem[ptr+0x28]=1;
    mem[ptr+0x32d]=slot+1;
  }
  const files=new Map([
    ['data/anims.slf',{spans:[[18371000,3000,26],[27939000,3000,35],[42184000,3000,49],[44040192,1048576,51],[49047000,3000,55]]}],
    ['data/interface/rect_800x600.sti',{spans:[[0,1,129]]}]
  ]);
  const dirs=new Map([['data/anims/s_merc',new Map([['hit.sti',{spans:[[0,20,6,0]]}]])]]);
  const downloads=[],voices=[];
  const warm=combatLoader({get:()=>5,mem,fs:{files,dirs}},a=>downloads.push(a),a=>voices.push(a));
  warm();
  assert.deepEqual(downloads[0],[26,55,129,49,51,6]);
  assert.ok(voices[0].length&&voices[0].every(path=>path.includes('/001_')));
  mem[q+0x28]=0;
  warm();
  assert.deepEqual(downloads[1],[26,129]);
});
test('VFS snapshots retain in-game files, sizes and offsets',()=>{
  assert.equal(normalize('C:\\JA2\\Data\\..\\Data-1.13\\Text'), 'data-1.13/text');
  const make=()=>{
    const machine={host:{files:[]},install(){},calls(){}};
    installFiles(machine);return machine.fs;
  };
  const first=make();
  const id=first.open('profiles/player/game.sav',0,2);
  const handle=first.handles.get(id);
  handle.pos=2;handle.f.data=Uint8Array.of(80,90,45,0);handle.f.size=3;
  const parts=[],state=first.state(parts);
  const second=make();
  second.restore(state,parts[0]);
  assert.equal(second.handles.get(id).pos,2);
  assert.deepEqual([...second.handles.get(id).f.data],[80,90,45]);
});
test('Physical shortcuts work with the Russian keyboard enabled',()=>{
  assert.deepEqual(keyInfo({code:'KeyS',key:'ы',keyCode:0}),{type:'key',vk:83,scan:31});
  assert.equal(keyInfo({code:'ArrowUp',keyCode:38}).scan,328);
});
test('Page restricts network access and disallows external referrers',async()=>{
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  assert.match(html,/content="no-referrer"/);
  assert.match(html,/connect-src 'self'/);
  assert.doesNotMatch(html,/src="https?:|href="https?:/);
});
