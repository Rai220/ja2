// Shortcuts for measured bottlenecks of 7609ru+fix. The emulator still
// performs the clipping, animation timing and all game decisions.
export function accelerate(m){
  const {get,put,reg,set,fast}=m;
  // Both screen shadow strengths use the exact color table built by JA2.
  for(const [entry,table,end] of [[0x51cf0d,0x3a3b618,0x51cf35],[0x51ce3d,0x3a1b618,0x51ce65]]){
    fast(entry,()=>{
      const frame=reg('EBP');
      const width=get(frame+8),height=get(frame+16),step=width+((get(frame+12)|0)>>1);
      const pixels=new Uint16Array(m.mem.buffer,m.mem.byteOffset,m.mem.byteLength/2);
      let start=get(frame-4)>>>1;
      for(let y=0;y<height;y++){
        const limit=start+width;
        for(let i=start;i<limit;i++)pixels[i]=pixels[(table>>>1)+pixels[i]];
        start+=step;
      }
      set('EAX',pixels[start-step+width-1]);set('ECX',0);set('EDX',0);
      return end;
    });
  }
  // Copy the already-clipped rows of RGB565. Preserve forward MOVS order
  // for overlapping spans, including the initial word for odd widths.
  fast(0x51f0c5,()=>{
    const frame=reg('EBP'),mem=m.mem;
    let src=get(frame-0x4c),dst=get(frame-0x50);
    const n=2*get(frame+0x28),h=get(frame+0x2c);
    const sourcePitch=n+(get(frame-0x38)|0),destPitch=n+(get(frame-0x34)|0);
    for(let i=0;i<h;i++){
      if(src<dst&&src+n>dst){
        let j=0;
        if(n&2){m.pw(dst,m.word(src));j=2;}
        for(;j<n;j+=4)put(dst+j,get(src+j));
      }else mem.copyWithin(dst,src,src+n);
      src+=sourcePitch;dst+=destPitch;
    }
    set('EDI',dst);set('ESI',src);set('EBX',0);set('ECX',0);
    return 0x51f0fe;
  });
  // The isometric renderer visits many consecutive cells with no nodes
  // in the current layer. Fast-forward only the empty run. Leave special
  // terrain, objects, people, occlusion, and the last cell to the renderer.
  fast(0x7c2810,()=>{
    const frame=reg('EBP'),mem=m.mem;
    const left=get(frame-0x80)|0,right=get(frame+0x1c)|0;
    const index=get(frame-0xcc);
    const count=get(0x9b7270)*get(0x9b7274),tiles=get(0xe3bb570);
    const layer=mem[0xe261bc0+get(frame-0x94)];
    const test=get(frame+8)&0x10000000,check=get(frame-0xbc)&&mem[frame-0x3f];
    let n=0;
    while(left+40*(n+1)<right){
      const tile=get(0xe2613f0+4*(index+n));
      if(tile>=count)break;
      const cell=tiles+60*tile;
      if(check&&get(cell+12))break;
      if((!test||m.word(cell+44)&0x400)&&get(cell+4*layer))break;
      n++;
    }
    if(n){
      put(frame-0x18,0);mem[frame-0x45]=mem[frame-0x43]=0;put(frame-0xc4,0);
      put(frame-0xd4,test);
      put(frame-0x3c,get(frame-0x3c)+n);put(frame-0x38,get(frame-0x38)-n);
      put(frame-0x80,left+40*n);put(frame-0xcc,index+n);
      set('EBX',left+40*n);
    }
    set('EAX',index+n);
    return 0x7c2816;
  });
  // Fill and copy are cdecl operations, with overlapping moves supported.
  for(const entry of [0x891900,0x892120]){
    fast(entry,()=>{
      const sp=reg('ESP'),dst=get(sp+4),src=get(sp+8),n=get(sp+12);
      if(n>m.mem.length||dst+n>m.mem.length||(entry===0x891900&&src+n>m.mem.length))
        throw Error('Выход за пределы памяти игры');
      if(entry===0x891900)m.mem.copyWithin(dst,src,src+n);
      else m.mem.fill(src&255,dst,dst+n);
      set('EAX',dst);set('ESP',sp+4);
      return get(sp);
    });
  }
}
