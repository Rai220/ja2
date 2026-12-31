// DirectDraw 2 and 16-bit RGB565 surfaces in guest memory.
import {hex} from './vm.js';

// JA2 7609ru+fix stores the last cursor blit's destination and clipped
// source rectangle here. Movement uses a transparent 5x5 sprite, and
// the separate tile marker can disappear during scrolling or combat.
export function hasGameCursor(m,screen){
  const {mem,word}=m,blit=0x3a00c88;
  if(!mem[blit])return false;
  const sprite=m.graphics.get(m.get(0x3a0150c));
  if(!sprite?.addr)return false;
  const x=word(blit+2),y=word(blit+4),left=word(blit+6),top=word(blit+8);
  const w=word(blit+10)-left,h=word(blit+12)-top;
  if(w<3||h<3||left+w>sprite.w||top+h>sprite.h||x+w>screen.w||y+h>screen.h)return false;
  // A hot spot clipped to a few pixels isn't usable. Check the actual
  // front buffer too, since a redraw can erase the last cursor.
  let visible=0;
  for(let i=0;i<h;i++){
    const src=sprite.addr+(top+i)*sprite.pitch+left*2;
    const dst=screen.addr+(y+i)*screen.pitch+x*2;
    for(let j=0;j<w*2;j+=2){
      const color=word(src+j);
      if(color!==sprite.key&&word(dst+j)===color&&++visible>=8)return true;
    }
  }
  return false;
}

export function installGraphics(m){
  const {install:on,alloc,release,bind,get,put,log,host}=m;
  const tables=new Map(),objects=new Map();
  function table(type,methods){
    const p=alloc(methods.length*4);
    tables.set(type,p);
    methods.forEach(([key,n,fn=0],i)=>{
      const name=type+'.'+key;put(p+i*4,bind(name));on(name,n,fn);
    });
  }
  function object(type,props={}){
    const p=alloc(16);put(p,tables.get(type));objects.set(p,{type,p,refs:1,...props});return p;
  }
  const common=[
    ['QueryInterface',3,(p,iid,q)=>{objects.get(p).refs++;put(q,p);return 0;}],
    ['AddRef',1,p=>++objects.get(p).refs],
    ['Release',1,p=>{
      const o=objects.get(p);
      if(!o||--o.refs>0)return o?.refs||0;
      if(o.addr&&o.owned)release(o.addr);objects.delete(p);release(p);return 0;
    }]
  ];
  function pf(p){
    [32,0x40,0,16,0xf800,0x07e0,31,0].forEach((v,i)=>put(p+4*i,v));
    return 0;
  }
  function describe(s,p){
    const n=get(p)===124?124:108;
    m.mem.fill(0,p,p+n);put(p,n);put(p+4,0x180f);
    put(p+8,s.h);put(p+12,s.w);put(p+16,s.pitch);
    put(p+36,s.addr);pf(p+72);put(p+104,s.caps);return 0;
  }
  let primary;
  function make(w,h,caps,addr=0,pitch=0){
    if(!w||!h||w>4096||h>4096)throw Error('Поверхность '+w+'×'+h);
    pitch||=w*2;
    const p=object('surface',{addr:addr||alloc(pitch*h),owned:!addr,w,h,pitch,caps,key:0});
    const s=objects.get(p);
    if(caps&512){primary=s;m.primary=s;}
    if(m.verbose>=2)log('surface',hex(p),w,h,hex(caps),hex(s.addr));
    return s;
  }
  function create(_,desc,out){
    const flags=get(desc+4),caps=get(desc+104);
    const w=(flags&4)?get(desc+12):m.width,h=flags&2?get(desc+8):m.height;
    let s=make(w,h,caps,flags&0x800?get(desc+36):0,flags&8?get(desc+16):0);
    if(caps&512&&(flags&0x20||caps&16))s.back=make(w,h,4);
    put(out,s.p);return 0;
  }
  function present(s){
    if(s===primary){
      m.yield=true;m.frames=(m.frames||0)+1;
      m.videoTick();host.frame?.(s,m);
    }
  }
  function rect(r,s){
    return r?[get(r)|0,get(r+4)|0,get(r+8)|0,get(r+12)|0]:[0,0,s.w,s.h];
  }
  function copy(dst,dx,dy,dr,db,src,x,y,r,b,key,fill=0){
    const pixels=new Uint16Array(m.mem.buffer,m.mem.byteOffset,m.mem.length/2);
    const w=dr-dx,h=db-dy,sw=r-x,sh=b-y;
    if(w<=0||h<=0)return 0;
    const left=Math.max(dx,0),right=Math.min(dr,dst.w);
    const top=Math.max(0,dy),bottom=Math.min(db,dst.h);
    if(right<=left||bottom<=top)return 0;
    let first=top,stop=bottom,step=1,source=pixels,base=0;
    const rows=src&&!key&&sw===w&&x+left>=dx&&x+right-dx<=src.w;
    // Scrolling moves the viewport inside the same DirectDraw surface.
    // copyWithin handles overlap within a row. A downward move must also
    // read the bottom rows first or each strip overwrites the next one.
    if(src&&src.addr<dst.addr+dst.pitch*dst.h&&dst.addr<src.addr+src.pitch*src.h){
      if(rows&&sh===h&&src.pitch===dst.pitch){
        if(dst.addr+dy*dst.pitch+2*dx>src.addr+y*src.pitch+2*x){
          first=bottom-1;stop=top-1;step=-1;
        }
      }else{
        // A scaled or color-keyed blit can revisit any source pixel.
        base=src.addr>>>1;
        source=pixels.slice(base,base+((src.pitch*src.h)>>>1));
      }
    }
    for(let i=first;i!==stop;i+=step){
      const d=((dst.addr+dst.pitch*i)>>>1)+left;
      if(!src){pixels.fill(fill,d,d+right-left);continue;}
      const sy=y+Math.floor((i-dy)*sh/h);
      if(sy<0||sy>=src.h)continue;
      const a=((src.addr+sy*src.pitch)>>>1)+x;
      if(rows&&source===pixels){
        pixels.copyWithin(d,a+left-dx,a+right-dx);
      }else{
        for(let j=left;j<right;j++){
          const sx=Math.floor((j-dx)*sw/w);
          if(sx+x<0||sx+x>=src.w)continue;
          const color=source[a+sx-base];
          if(!key||color!==src.key)pixels[d+j-left]=color;
        }
      }
    }
    present(dst);return 0;
  }
  table('draw',[...common,
    ['Compact',1],['CreateClipper',4,(_,f,q)=>{put(q,object('clip'));return 0;}],
    ['CreatePalette',5,(_,flags,p,q)=>{put(q,object('palette'));return 0;}],
    ['CreateSurface',4,create],['DuplicateSurface',3],['EnumDisplayModes',5],['EnumSurfaces',5],
    ['FlipToGDISurface',1],['GetCaps',3,(_,a,b)=>{
      for(const p of [a,b])if(p){put(p+4,0x40|0x10000);put(p+60,0x4000000);put(p+64,0x4000000);}
      return 0;
    }],['GetDisplayMode',2,(_,p)=>describe({w:m.width,h:m.height,pitch:m.width*2,caps:512,addr:0},p)],
    ['GetFourCCCodes',3],['GetGDISurface',2],['GetMonitorFrequency',2,(_,p)=>{put(p,60);return 0;}],
    ['GetScanLine',2],['GetVerticalBlankStatus',2],['Initialize',2],['RestoreDisplayMode',1],
    ['SetCooperativeLevel',3],['SetDisplayMode',6,(_,w,h,bpp)=>{log('display',w,h,bpp);m.width=w;m.height=h;return 0;}],
    ['WaitForVerticalBlank',3],['GetAvailableVidMem',4,(_,caps,a,b)=>{if(a)put(a,0x4000000);if(b)put(b,0x4000000);return 0;}]
  ]);
  table('clip',[...common,['GetClipList',4],['GetHWnd',2],['Initialize',3],['IsClipListChanged',2],['SetClipList',3],['SetHWnd',3]]);
  table('palette',[...common,['GetCaps',2],['GetEntries',5],['Initialize',5],['SetEntries',5]]);
  table('surface',[...common,
    ['AddAttachedSurface',2],['AddOverlayDirtyRect',2],
    ['Blt',6,(p,d,q,r,flags,fx)=>{
      const dst=objects.get(p),src=objects.get(q);
      const [x,y,x2,y2]=rect(d,dst),[l,t,l2,t2]=rect(r,src||dst);
      return copy(dst,x,y,x2,y2,src,l,t,l2,t2,flags&0x8000,fx?get(fx+80):0);
    }],['BltBatch',4],['BltFast',6,(p,dx,dy,q,r,flags)=>{
      const dst=objects.get(p),src=objects.get(q),[x,y,x2,y2]=rect(r,src);
      return copy(dst,dx|0,dy|0,(dx|0)+x2-x,(dy|0)+y2-y,src,x,y,x2,y2,flags&1);
    }],['DeleteAttachedSurface',3],['EnumAttachedSurfaces',3],['EnumOverlayZOrders',4],
    ['Flip',3,(p,q)=>{const s=objects.get(p),back=objects.get(q)||s.back;
      if(back)[s.addr,back.addr]=[back.addr,s.addr];present(s);return 0;}],
    ['GetAttachedSurface',3,(p,caps,q)=>{
      const s=objects.get(p);s.back??=make(s.w,s.h,4);
      put(q,s.back.p);s.back.refs++;return 0;
    }],['GetBltStatus',2],['GetCaps',2,(p,q)=>{put(q,objects.get(p).caps);return 0;}],
    ['GetClipper',2],['GetColorKey',3,(p,f,q)=>{const k=objects.get(p).key;put(q,k);put(q+4,k);return 0;}],
    ['GetDC',2,(p,q)=>{put(q,p);return 0;}],['GetFlipStatus',2],['GetOverlayPosition',3],['GetPalette',2,0x88760234],
    ['GetPixelFormat',2,(_,q)=>pf(q)],['GetSurfaceDesc',2,(p,q)=>describe(objects.get(p),q)],
    ['Initialize',3],['IsLost',1],['Lock',5,(p,r,q)=>{
      const s=objects.get(p);describe(s,q);if(r)put(q+36,s.addr+get(r+4)*s.pitch+get(r)*2);return 0;
    }],['ReleaseDC',2],['Restore',1],['SetClipper',2],
    ['SetColorKey',3,(p,f,q)=>{objects.get(p).key=q?get(q)&65535:0;return 0;}],
    ['SetOverlayPosition',3],['SetPalette',2],['Unlock',2,p=>{present(objects.get(p));return 0;}],
    ['UpdateOverlay',6],['UpdateOverlayDisplay',2],['UpdateOverlayZOrder',3]
  ]);
  on('DirectDrawCreate',3,(_,q)=>{put(q,object('draw'));return 0;});
  on('DirectDrawCreateClipper',3,(_,q)=>{put(q,object('clip'));return 0;});
  m.graphics=objects;
  m.restoreGraphics=state=>{
    for(const [p,v] of state.graphics)objects.set(p,v);
    for(const s of objects.values())if(s.back)s.back=objects.get(s.back.p);
    m.primary=primary=objects.get(state.primary);
  };
}
