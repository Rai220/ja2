import assert from 'node:assert/strict';
import test from 'node:test';
import {hasGameCursor,installGraphics} from '../src/graphics.js';

test('Missing, clipped and overwritten sprites keep the system cursor visible',()=>{
  const blit=0x3a00c88,mem={},read=p=>mem[p]??0;
  const screen={addr:1000,w:20,h:16,pitch:44};
  const sprite={addr:2000,w:14,h:17,pitch:32,key:0xf81f};
  const m={mem,word:read,get:read,graphics:new Map([[1,sprite]])};
  mem[blit]=1;
  [3,4,2,1,7,6].forEach((v,i)=>mem[blit+2+i*2]=v);
  assert.equal(hasGameCursor(m,screen),false);
  mem[0x3a0150c]=1;
  for(let y=0;y<5;y++)for(let x=0;x<5;x++){
    mem[sprite.addr+(1+y)*sprite.pitch+2*(2+x)]=sprite.key;
    mem[screen.addr+(4+y)*screen.pitch+2*(3+x)]=sprite.key;
  }
  assert.equal(hasGameCursor(m,screen),false);
  for(let i=0;i<10;i++){
    const x=i%5,y=Math.floor(i/5);
    mem[sprite.addr+(1+y)*sprite.pitch+2*(2+x)]=i+1;
    mem[screen.addr+(4+y)*screen.pitch+2*(3+x)]=i+1;
  }
  assert.equal(hasGameCursor(m,screen),true);
  mem[blit+12]=3;
  assert.equal(hasGameCursor(m,screen),false,'only two rows at the edge');
  mem[blit+12]=6;
  for(let i=0;i<5;i++)mem[screen.addr+4*screen.pitch+2*(3+i)]=0;
  assert.equal(hasGameCursor(m,screen),false,'cursor mostly erased');
});

function surface(w,h,padding=0){
  const stride=w+padding,addr=4096;
  const mem=new Uint8Array(addr+stride*h*2),view=new DataView(mem.buffer);
  const put=(p,v)=>view.setUint32(p,v,true),api={};
  let next=128;
  const m={mem,get:p=>view.getUint32(p,true),put,bind:()=>0,
    alloc:n=>{next+=n;return next-n;},install:(name,n,fn)=>{api[name]=fn;}};
  installGraphics(m);
  const pixels=new Uint16Array(mem.buffer,addr);
  for(let i=0;i<pixels.length;i++)pixels[i]=(i*449+Math.floor(i/stride)*11)&65535;
  m.graphics.set(1,{w,h,pitch:stride*2,addr,key:0});
  function rect(p,values){values.forEach((v,i)=>put(p+4*i,v));return p;}
  return {pixels,
    fast:(x,y,src,key=0)=>api['surface.BltFast'](1,x,y,1,rect(16,src),key),
    blt:(dst,src,key=0)=>api['surface.Blt'](1,rect(32,dst),1,rect(16,src),key,0)
  };
}

test('DirectDraw scrolls overlapping map strips in all eight directions',()=>{
  const {pixels,fast}=surface(800,600);
  const before=pixels.slice();
  for(const dy of [20,-20,0])for(const dx of [0,40,-40]){
    if(!dx&&!dy)continue;
    pixels.set(before);
    const l=Math.max(0,-dx),r=Math.min(800,800-dx);
    const t=Math.max(0,-dy),b=Math.min(480,480-dy);
    const expected=before.slice();
    for(let y=t;y<b;y++)
      expected.set(before.subarray(y*800+l,y*800+r),(y+dy)*800+l+dx);
    fast(l+dx,t+dy,[l,t,r,b]);
    assert.ok(Buffer.from(pixels.buffer,pixels.byteOffset).equals(Buffer.from(expected.buffer)),
      'Incorrect viewport or HUD after shift by '+[dx,dy]);
  }
});

test('Overlapping copy respects pitch, clipping, scaling and transparency',()=>{
  const {pixels,fast,blt}=surface(4,3,1);
  const image=[1,0,3,4,99, 5,6,7,8,99, 9,10,11,12,99];
  pixels.set(image);
  fast(1,1,[0,0,4,3],1);
  assert.deepEqual([...pixels],[1,0,3,4,99, 5,1,7,3,99, 9,5,6,7,99]);
  pixels.set(image);
  blt([0,0,4,3],[0,0,2,2]);
  assert.deepEqual([...pixels],[1,1,0,0,99, 1,1,0,0,99, 5,5,6,6,99]);
  pixels.set(image);
  blt([-1,1,3,3],[0,0,4,2]);
  assert.deepEqual([...pixels],[1,0,3,4,99, 0,3,4,8,99, 6,7,8,12,99]);
});
