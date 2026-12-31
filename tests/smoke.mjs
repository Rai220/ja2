import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {release} from '../release.js';
import {importKey,unlock,createStore} from '../src/storage.js';
import {createMachine} from '../src/vm.js';
import {mountSlots,directory} from '../src/native-saves.js';

const privateKey='_private/key';
test('The sealed release boots and the game indexes a restored native slot',{
  skip:!fs.existsSync(privateKey),timeout:90000
},async()=>{
  const key=await importKey(fs.readFileSync(privateKey,'utf8').trim());
  const load=async id=>fs.readFileSync('data/'+id+'.bin');
  const index=await unlock(key,release,load);
  const store=createStore(key,index,load);
  assert.ok(!store.files.some(f=>/^data-ub(?:\/|$)/i.test(f.path)));
  const apbp=store.files.find(f=>f.path.toLowerCase()==='data-1.13/apbpconstants.ini');
  const ini=Buffer.from(await store.read(apbp,0,apbp.size)).toString('latin1');
  assert.match(ini,/^BP_RT_BREATH_RECOVER_MODIFIER\s*=\s*700\b/m);
  assert.match(ini,/^BP_RT_BREATH_DEDUCT_MODIFIER\s*=\s*125\b/m);
  assert.ok(store.sound('speech/000_108.wav').ms>1000);
  assert.equal(store.sound('speech/186_108.ogg'),null);
  assert.equal(store.sound('npc_speech/159_084.ogg').ms,store.sound('npc_speech/159_084.wav').ms);
  assert.ok(index.aot?.chunks.length);
  const [exe,menu,tactical]=await Promise.all([index.exe,index.menu,index.aot].map(info=>store.record(info)));
  const machine=await createMachine(exe,{
    tactical,files:store.files,read:store.read,sound:store.sound,
    pump(m){if(m.frames>=5)m.stop=true;}
  });
  try{
    assert.equal(machine.tactical,true);
    machine.restore(menu);
    assert.equal(machine.word(0xbd64b6),700); // Real-time breath recovery
    assert.equal(machine.word(0xbd64b8),125); // Movement cost
    const start=machine.pc,oldEsp=machine.reg('ESP');
    const buttons=machine.get(0x3a03208);
    const button=machine.get(buttons+machine.get(0xc2e2b8)*4);
    assert.equal(machine.get(button+0x64)&1,0);
    const time=Date.UTC(2026,11,30,22,17,40,123);
    await mountSlots(machine,[{name:'savegame20.sav',data:new Uint8Array(2048),time}]);
    const h=machine.fs.open(directory+'savegame20.sav',0,3);
    const {api,view,word}=machine;
    assert.equal(api.GetFileTime.fn(h,0,0,0xd300),1);
    assert.equal(view.getBigUint64(0xd300,true),(BigInt(time)+11644473600000n)*10000n);
    api.CloseHandle.fn(h);
    assert.equal(api.GetFileTime.fn(h,0,0,0xd300),0);
    assert.equal(api.FileTimeToSystemTime.fn(0xd300,0xd310),1);
    assert.equal(api.SystemTimeToTzSpecificLocalTime.fn(0,0xd310,0xd320),1);
    const d=new Date(time);
    assert.deepEqual(Array.from({length:8},(_,i)=>word(0xd320+i*2)),
      [d.getFullYear(),d.getMonth()+1,d.getDay(),d.getDate(),d.getHours(),d.getMinutes(),d.getSeconds(),123]);
    assert.equal(machine.get(button+0x64)&1,1);
    const bytes=Uint8Array.of(1,3,5);
    await mountSlots(machine,[{name:'quicksave.sav',data:bytes}]);
    assert.equal(machine.pc,start);
    assert.equal(machine.reg('ESP'),oldEsp);
    assert.deepEqual(machine.fs.files.get(directory+'quicksave.sav').data,bytes);
    await machine.run();
    assert.ok(machine.frames>=5);
    assert.equal(machine.primary.w,800);
    assert.equal(machine.primary.h,600);
  }finally{machine.cpu.close();}
});
