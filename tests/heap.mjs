import test from 'node:test';
import assert from 'node:assert/strict';
import {createHeap} from '../src/heap.js';
function setup(end){
  const mem=new Uint8Array(end);
  return {mem,heap:createHeap(16,end,()=>mem)};
}
test('Reuse a larger gap after a snapshot and clear only the new allocation',()=>{
  const {mem,heap}=setup(176);
  const first=heap.alloc(64),last=heap.alloc(64);
  mem.fill(0xcc,first,heap.end);
  heap.release(first);
  heap.rebuild();
  const small=heap.alloc(32);
  assert.equal(small,first);
  assert.equal(heap.alloc(32,false),first+32);
  assert.equal(mem[small],0);
  assert.equal(mem[small+31],0);
  assert.equal(mem[small+32],0xcc);
  assert.equal(mem[last],0xcc);
  assert.equal(heap.end,last+64);
});
test('Coalesce adjacent free ranges when memory would run out',()=>{
  const {heap}=setup(144);
  const a=heap.alloc(16),b=heap.alloc(32),c=heap.alloc(64);
  heap.release(a);heap.release(b);
  assert.equal(heap.alloc(48),a);
  assert.equal(heap.blocks.get(c),64);
  assert.throws(()=>heap.alloc(64),/памяти/);
  heap.release(c);
  assert.equal(heap.alloc(80),c);
});
test('Repeated save and load cycles do not grow the live heap',()=>{
  const {mem,heap}=setup(8192);
  const live=heap.alloc(100);
  mem[live+80]=71;
  for(let i=0;i<300;i++){
    const a=heap.alloc(1010+i%2);
    const p=heap.resize(a,1776,true);
    heap.release(p);
    heap.rebuild();
    assert.equal(heap.end,128);
    assert.equal(mem[live+80],71);
  }
});
test('Sparse block sizes survive a snapshot across page boundaries',()=>{
  const {heap}=setup(0x80000);
  const a=heap.alloc(65520);
  const b=heap.alloc(32);
  const c=heap.alloc(65536);
  heap.release(b);
  assert.equal(heap.blocks.get(b),undefined);
  assert.equal(heap.blocks.get(c+1),undefined);
  heap.release(c+4);
  assert.equal(heap.blocks.size,2);
  const end=heap.end,entries=[...heap.blocks];
  heap.blocks.clear();
  for(const [p,n] of entries.reverse())heap.blocks.set(p,n);
  heap.rebuild(end);
  assert.deepEqual([...heap.blocks],[[a,65536],[c,65536]]);
  for(let i=0;i<5000;i++){
    const p=heap.alloc(24,false);
    assert.equal(p,b);
    heap.release(p);
  }
  assert.equal(heap.end,end);
  assert.equal(heap.blocks.size,2);
  assert.throws(()=>heap.blocks.set(c+1,16),/блок/);
  assert.throws(()=>heap.blocks.set(c,0),/блок/);
});
