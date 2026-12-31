// Use local fixtures. Compare the sealed module to the interpreter
// with one virtual clock and the same inputs, regardless of machine speed.
// JA2_REPLAY=1 also plays through several enemy and player turns.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {crc32} from 'node:zlib';
import {release} from '../release.js';
import {importKey,unlock,createStore} from '../src/storage.js';
import {createMachine} from '../src/vm.js';
import {createSession} from '../src/worker.js';
import {hasGameCursor} from '../src/graphics.js';

const keyFile='_private/key';
const enabled=file=>fs.existsSync(keyFile)&&fs.existsSync(file);
const move=(tick,x,y)=>[tick,512,x,y];
const click=(tick,x,y)=>[move(tick,x,y),[tick+4,513,x,y],[tick+8,514,x,y]];
const press=(tick,key)=>[[tick,256,key],[tick+2,257,key]];
const turn=tick=>press(tick,68);

function replay(events){
  let next=0;
  return (m,tick)=>{
    while(events[next]?.[0]===tick){
      const [,msg,x,y]=events[next++];
      if(msg===256||msg===257)m.key(x,msg===256);
      else m.mouse(msg,x,y);
    }
    return next;
  };
}

async function fixture(file){
  const key=await importKey(fs.readFileSync(keyFile,'utf8').trim());
  const load=async id=>fs.readFileSync('data/'+id+'.bin');
  const index=await unlock(key,release,load);
  const store=createStore(key,index,load);
  const [exe,bytes]=await Promise.all([index.exe,index.aot].map(info=>store.record(info)));
  const snap=fs.readFileSync(file);
  const offset=4*(4+2*snap.readUInt32LE(8)+snap.readUInt32LE(12));
  const initial=JSON.parse(snap.toString('utf8',offset,offset+snap.readUInt32LE(4)));
  return {store,exe,bytes,snap,initial};
}

function compare(title,file,limit,events){
  test(title,{skip:!enabled(file),timeout:300000},async t=>{
    const {store,exe,bytes,snap,initial}=await fixture(file);
    async function play(tactical){
      const frames=[],sounds=[],input=replay(events);
      let tick=0,event=0;
      const m=await createMachine(exe,{
        files:store.files,read:store.read,sound:store.sound,tactical,
        audio(op,s){if(op==='play')sounds.push([tick,s.path]);},
        frame(s,m){frames.push(crc32(m.mem.subarray(s.addr,s.addr+s.pitch*s.h)));},
        pump(m){
          if(m.pc!==0x521cbd||m.get(0x11effe9c)!==0x113)return;
          event=input(m,++tick);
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

test('Cursor follows the displayed sprite through movement, pickup and first enemy contact',{
  skip:!enabled('_work/tactical.snap'),timeout:60000
},async()=>{
  const {store,exe,bytes,snap,initial}=await fixture('_work/tactical.snap');
  const input=replay([
    move(1,259,212),move(10,22,534),move(19,302,262),[19,256,17],[31,257,17],move(31,420,215)
  ]);
  let tick=0,frames=0,contact=false,clock=false;
  const m=await createMachine(exe,{
    tactical:bytes,files:store.files,read:store.read,sound:store.sound,
    frame(s,m){
      frames++;
      const sprite=hasGameCursor(m,s);
      if(tick>=2&&tick<10)assert.equal(sprite,false,'transparent movement sprite');
      if(tick>=11&&tick<19)assert.equal(sprite,true,'squad panel arrow');
      if(tick>=21&&tick<31)assert.equal(sprite,true,'pickup hand');
      if(m.get(0x9b18a8)===15){
        if(!sprite&&!clock)contact=true;
        if(sprite&&contact)clock=true;
      }
    },
    pump(m){
      if(m.pc!==0x521cbd||m.get(0x11effe9c)!==0x113)return;
      input(m,++tick);
      if(tick===300)m.stop=true;
    }
  });
  try{
    m.restore(snap);
    m.now=()=>initial.host.now+15*frames+3*tick;
    await m.run();
    assert.ok(contact,'no cursor sprite at first contact');
    assert.ok(clock,'the game takes over when the clock appears');
  }finally{m.cpu.close();}
});

test('A runner can collapse, recover at rest, stand and move again in real time',{
  skip:!enabled('_work/tactical.snap'),timeout:90000
},async()=>{
  const {store,exe,bytes,snap,initial}=await fixture('_work/tactical.snap');
  const merc=0x4688b00,breath=merc+0x2d,debt=merc+0x30,grid=merc+0x64,down=merc+0x78;
  const input=replay([
    move(5,116,46),...press(9,82),...click(15,116,46),...click(28,116,46),
    move(290,261,181),...press(910,83),...click(996,310,60),...click(1009,310,60)
  ]);
  let tick=0,fallTile,debtBeforeMoving;
  const m=await createMachine(exe,{
    tactical:bytes,files:store.files,read:store.read,sound:store.sound,
    pump(m){
      if(m.pc!==0x521cbd||m.get(0x11effe9c)!==0x113)return;
      input(m,++tick);
      if(tick===300){
        assert.equal(m.mem[breath],0);
        assert.equal(m.mem[down],1);
        fallTile=m.get(grid);
      }
      if(tick===600){
        assert.ok(m.mem[breath]>0&&m.mem[breath]<10);
        assert.equal(m.mem[down],1);
      }
      if(tick===910){
        assert.equal(m.mem[down],0);
        assert.ok(m.mem[breath]>=10&&m.mem[breath]<20);
        assert.equal(m.get(grid),fallTile);
      }
      if(tick===996){
        assert.equal(m.word(merc+0x80),1); // Standing animation
        debtBeforeMoving=m.word(debt);
      }
      if(tick===1200)m.stop=true;
    }
  });
  try{
    m.restore(snap);
    m.now=()=>initial.host.now+14*(m.frames||0)+3*tick;
    // Keep this test sector out of turn-based combat. Start close to
    // exhaustion to exercise the real fall without running hundreds of tiles.
    for(let i=38;i<=41;i++){
      const enemy=merc+i*0xa38;
      m.mem[enemy+0x1e]=m.mem[enemy+0x28]=0;
    }
    m.mem[breath]=4;m.pw(debt,9600);
    await m.run();
    assert.equal(tick,1200);
    assert.notEqual(m.get(grid),fallTile);
    assert.equal(m.mem[down],0);
    assert.ok(m.word(debt)>debtBeforeMoving);
  }finally{m.cpu.close();}
});

if(process.env.JA2_REPLAY){
  test('An instant edge tap followed by confirmation transfers the squad from A9 to A10',{
    skip:!enabled('_work/atEast.snap'),timeout:90000
  },async()=>{
    const {store,exe,bytes,snap,initial}=await fixture('_work/atEast.snap');
    let tick=0,session;
    function tap(x,y){
      for(const msg of [512,513,514])session.input({type:'mouse',msg,x,y});
    }
    const m=await createMachine(exe,{
      files:store.files,read:store.read,sound:store.sound,tactical:bytes,
      pump(m){
        if(m.pc!==0x521cbd||m.get(0x11effe9c)!==0x113||m.events.length)return;
        session.tick();
        tick++;
        if(tick===10)tap(799,177);
        if(tick===20)session.input({type:'mouse',msg:512,x:780,y:177,release:true});
        if(tick===50)session.input({type:'mouse',msg:512,x:360,y:232});
        if(tick===65)tap(360,232);
        if(tick===600)m.stop=true;
      }
    });
    try{
      m.restore(snap);
      m.now=()=>initial.host.now+15*(m.frames||0)+3*tick;
      session=createSession(m);
      const p=0x4688b00;
      assert.equal(m.word(p+0x398),9);
      await m.run();
      assert.equal(m.word(p+0x398),10);
      assert.equal(m.word(p+0x39a),1);
      assert.equal(m.mem[p+0x28],1);
      assert.equal(m.get(0xbd5198),5);
    }finally{m.cpu.close();}
  });

  compare('Combat, weapon fire and turn changes match the CPU','_work/gameSave.snap',2218,[
    move(25,238,160),...click(45,238,160),...click(58,238,160),
    move(191,370,190),move(311,0,150),move(341,238,200),...click(371,434,318),
    move(384,418,172),move(684,144,244),...click(698,144,244),...click(711,144,244),
    ...click(824,144,244),...click(837,144,244),move(950,414,210),
    ...turn(950),...turn(1356),...turn(1772)
  ]);
}
