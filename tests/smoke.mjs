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
  assert.ok(store.sound('speech/000_108.wav').ms>1000);
  assert.equal(store.sound('speech/186_108.ogg'),null);
  assert.equal(store.sound('npc_speech/159_084.ogg').ms,store.sound('npc_speech/159_084.wav').ms);
  const [exe,menu]=await Promise.all([store.record(index.exe),store.record(index.menu)]);
  const machine=await createMachine(exe,{
    files:store.files,read:store.read,sound:store.sound,
    pump(m){if(m.frames>=5)m.stop=true;}
  });
  try{
    machine.restore(menu);
    const start=machine.pc,oldEsp=machine.reg('ESP');
    const buttons=machine.get(0x3a03208);
    const button=machine.get(buttons+machine.get(0xc2e2b8)*4);
    assert.equal(machine.get(button+0x64)&1,0);
    await mountSlots(machine,[{name:'savegame20.sav',data:new Uint8Array(2048)}]);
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
