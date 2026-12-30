// PE32 loader for a single user-supplied image. Every import is handled by
// the web host. No OS binaries are loaded, and there is no native execution.
export function mapImage(b, mem, bind) {
  const inView=new DataView(b.buffer,b.byteOffset,b.byteLength);
  const w=i=>inView.getUint16(i,true),u=i=>inView.getUint32(i,true);
  const h=u(60),o=h+24,s=o+w(h+20),base=u(o+28);
  if(u(h)!==0x4550||w(h+4)!==0x14c||w(o)!==0x10b||base!==0x400000||u(o+56)+base>0x11000000)
    throw Error('Требуется версия 7609ru+fix для x86');
  mem.set(b.subarray(0,u(o+60)),base);
  for(let i=0;i<w(h+6);i++){
    const p=s+i*40;
    mem.set(b.subarray(u(p+20),u(p+20)+u(p+16)),base+u(p+12));
  }
  const data=new DataView(mem.buffer,mem.byteOffset+base);
  const r=i=>data.getUint32(i,true);
  const read=i=>String.fromCharCode(...mem.subarray(base+i,mem.indexOf(0,base+i)));
  for(let d=u(o+104);r(d+12);d+=20){
    const dll=read(r(d+12));let dest=r(d+16);
    for(let p=r(d)||dest;r(p);p+=4,dest+=4){
      const name=r(p)>>>31?'#'+(r(p)&65535):read(r(p)+2);
      data.setUint32(dest,bind(name,dll),true);
    }
  }
  return base+u(o+16);
}
