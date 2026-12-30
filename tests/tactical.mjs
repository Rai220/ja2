// Use private, unmodified saves. Compare the sealed module to the interpreter
// with one virtual clock and the same inputs, regardless of machine speed.
// JA2_REPLAY=1 also plays through several enemy and player turns.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {crc32} from 'node:zlib';
import {release} from '../release.js';
import {importKey,unlock,createStore} from '../src/storage.js';
import {createMachine} from '../src/vm.js';

const keyFile='_private/key';
const enabled=file=>fs.existsSync(keyFile)&&fs.existsSync(file);
const move=(tick,x,y)=>[tick,512,x,y];
const click=(tick,x,y)=>[move(tick,x,y),[tick+4,513,x,y],[tick+8,514,x,y]];
const turn=tick=>[[tick,256,68],[tick+2,257,68]];

function compare(title,file,limit,events){
  test(title,{skip:!enabled(file),timeout:300000},async t=>{
    const key=await importKey(fs.readFileSync(keyFile,'utf8').trim());
    const load=async id=>fs.readFileSync('data/'+id+'.bin');
    const index=await unlock(key,release,load);
    const store=createStore(key,index,load);
    const [exe,bytes]=await Promise.all([index.exe,index.aot].map(info=>store.record(info)));
    const snap=fs.readFileSync(file);
    const offset=4*(4+2*snap.readUInt32LE(8)+snap.readUInt32LE(12));
    const initial=JSON.parse(snap.toString('utf8',offset,offset+snap.readUInt32LE(4)));
    async function play(tactical){
      const frames=[],sounds=[];
      let tick=0,event=0;
      const m=await createMachine(exe,{
        files:store.files,read:store.read,sound:store.sound,tactical,
        audio(op,s){if(op==='play')sounds.push([tick,s.path]);},
        frame(s,m){frames.push(crc32(m.mem.subarray(s.addr,s.addr+s.pitch*s.h)));},
        pump(m){
          if(m.pc!==0x521cbd||m.get(0x11effe9c)!==0x113)return;
          tick++;
          while(events[event]?.[0]===tick){
            const [,msg,x,y]=events[event++];
            if(msg===256||msg===257)m.key(x,msg===256);
            else m.mouse(msg,x,y);
          }
          if(tick===limit)m.stop=true;
        }
      });
      try{
        assert.equal(m.tactical,!!tactical);
        m.restore(snap);
        m.now=()=>initial.host.now+25*frames.length+3*tick;
        const start=performance.now();
        await m.run();
        t.diagnostic((tactical?'WASM':'CPU')+' '+frames.length+' frames in '+Math.round(performance.now()-start)+' ms');
        assert.equal(event,events.length);
        assert.ok(frames.length&&new Set(frames).size>3);
        return {frames,sounds};
      }finally{m.cpu.close();}
    }
    const reference=await play(null),accelerated=await play(bytes);
    assert.deepEqual(accelerated.sounds,reference.sounds);
    assert.equal(accelerated.frames.length,reference.frames.length);
    reference.frames.forEach((crc,i)=>assert.equal(accelerated.frames[i],crc,'frame '+(i+1)));
  });
}

compare('Movement and scrolling preserve every frame and sound','_work/tactical.snap',96,[
  move(13,380,175),...click(21,380,175),...click(34,380,175),
  move(49,798,204),move(70,0,215),move(90,370,212)
]);

if(process.env.JA2_REPLAY){
  compare('Combat, weapon fire and turn changes match the CPU','_work/gameSave.snap',2218,[
    move(25,238,160),...click(45,238,160),...click(58,238,160),
    move(191,370,190),move(311,0,150),move(341,238,200),...click(371,434,318),
    move(384,418,172),move(684,144,244),...click(698,144,244),...click(711,144,244),
    ...click(824,144,244),...click(837,144,244),move(950,414,210),
    ...turn(950),...turn(1356),...turn(1772)
  ]);
}
