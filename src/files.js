import {asString} from './vm.js';
export const normalize=path=>{
  const s=path.replaceAll('\\','/').replace(/^(?:[a-z]:)?\/?(?:ja2\/)?/i,'').toLowerCase();
  const a=[];
  for(const part of s.split('/')){
    if(part==='..')a.pop();else if(part&&part!=='.')a.push(part);
  }
  return a.join('/');
};
export function installFiles(m){
  const {host,install:on,calls,str,write,log,get,put,pw,fail}=m;
  const files=new Map(),dirs=new Map(),handles=new Map();
  const removed=new Set(),created=new Set();let id=0x1000;
  const split=k=>{const i=k.lastIndexOf('/');return [k.slice(0,i<0?0:i),k.slice(i+1)];};
  function insert(path,f){
    const key=normalize(path),[dir,name]=split(key);
    f.name=path.replaceAll('\\','/').split('/').at(-1);
    f.key=key;files.set(key,f);removed.delete(key);
    if(f.dir&&!dirs.has(key))dirs.set(key,new Map());
    if(key){
      if(!dirs.has(dir))insert(dir,{dir:true,size:0});
      dirs.get(dir).set(name,f);
    }
    return f;
  }
  function erase(key){
    const [dir,name]=split(key);dirs.get(dir)?.delete(name);files.delete(key);removed.add(key);
  }
  insert('',{dir:true,size:0});
  for(const f of host.files)insert(f.path,f);
  function read(f,pos,n,cb){
    n=Math.min(n,Math.max(f.size-pos,0));
    if(!n)return cb(new Uint8Array());
    const b=f.data?f.data.subarray(pos,pos+n):host.read(f,pos,n);
    return b.then?b.then(cb):cb(b);
  }
  function changed(f){
    f.dirty=true;f.modified=Date.now();host.changed?.(f.key,f.data.subarray(0,f.size));
  }
  function newSize(f,n){
    if(n>128*1024*1024)throw Error('Размер файла '+f.key+': '+n);
    if(!f.data||n>f.data.length){
      const data=new Uint8Array(Math.max(n,f.size,Math.min(2*f.size,32*1024*1024),256));
      if(f.data)data.set(f.data);f.data=data;
    }
    if(f.size<n)f.data.fill(0,f.size,n);
    f.size=n;
  }
  const skip=name=>/^(?:temp|profiles)(?:\/|$)/.test(name);
  function open(key,access,mode){
    let f=files.get(key);
    if(m.verbose>=2&&(!skip(key)||m.verbose>2))log('open',mode,key,!!f);
    if(f?.dir)return fail(5,-1);
    if(f&&mode===1)return fail(80,-1);
    if(!f&&(mode===3||mode===5))return fail(2,-1);
    m.lastError=f&&(mode===2||mode===4)?183:0;
    if(!f||mode===2||mode===5){
      f=insert(key,{data:new Uint8Array(),size:0});changed(f);
    }
    handles.set(++id,{f,pos:0});return id;
  }
  const timestamp=f=>f.modified??Date.UTC(2015,0,1);
  function findNext(h,p,w){
    const s=handles.get(h);
    if(!s||s.idx>=s.list.length)return fail(18);
    const f=s.list[s.idx++];
    m.mem.fill(0,p,p+(w?592:320));
    put(p,f.dir?16:32);put(p+32,f.size);
    for(let i=4;i<28;i+=8)m.putTime(p+i,timestamp(f));
    write(p+44,f.name,w,260);return 1;
  }
  function find(key,p,w){
    let list;
    if(!/[*?]/.test(key))list=files.has(key)?[files.get(key)]:[];
    else{
      const [dir,pattern]=split(key),d=dirs.get(dir);
      list=d?[...d.values()]:[];
      if(pattern!=='*'&&pattern!=='*.*'){
        const re=new RegExp('^'+pattern.replace(/[.+^$(){}|[\]\\]/g,'\\$&').replaceAll('*','.*').replaceAll('?','.')+'$','i');
        list=list.filter(f=>re.test(f.name));
      }
      list.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
      if(d&&(pattern==='*'||pattern==='*.*'))list.unshift({name:'.',dir:true,size:0},{name:'..',dir:true,size:0});
    }
    if(m.verbose>1)log('find',key,list.length);
    if(!list.length)return fail(2,-1);
    handles.set(++id,{list,idx:0});findNext(id,p,w);return id;
  }
  for(const w of [false,true]){
    const suf=w?'W':'A',key=p=>normalize(str(p,w));
    on('CreateFile'+suf,7,(p,a,b,c,mode)=>open(key(p),a,mode));
    on('FindFirstFile'+suf,2,(p,out)=>find(key(p),out,w));
    on('FindNextFile'+suf,2,(h,out)=>findNext(h,out,w));
    on('GetFileAttributes'+suf,1,p=>{
      const k=key(p),f=files.get(k);if(m.verbose>2)log('attr',k,!!f);
      return f?f.dir?16:32:fail(2,-1);
    });
    on('CreateDirectory'+suf,2,p=>{const k=key(p);if(files.has(k))return fail(183);created.add(k);insert(k,{dir:true,size:0});return 1;});
    on('DeleteFile'+suf,1,p=>{const k=key(p);if(!files.has(k))return fail(2);erase(k);host.changed?.(k,null);return 1;});
  }
  on('MoveFileA',2,(p,q)=>{
    const a=normalize(str(p)),b=normalize(str(q));if(files.has(b))return fail(183);
    const f=files.get(a);if(!f)return fail(2);erase(a);insert(b,f);host.changed?.(a,null);if(f.data)changed(f);return 1;
  });
  calls({FindClose:1,CloseHandle:1},h=>{handles.delete(h);return 1;});
  on('GetFileSizeEx',2,(h,p)=>{const f=handles.get(h)?.f;if(!f)return fail(6);put(p,f.size);put(p+4,0);return 1;});
  on('GetFileTime',4,(h,created,accessed,written)=>{
    const f=handles.get(h)?.f;
    if(!f)return fail(6);
    for(const p of [created,accessed,written])if(p)m.putTime(p,timestamp(f));
    return 1;
  });
  function seek(h,lo,hi,mode){
    const s=handles.get(h);if(!s)return fail(6,-1);
    const pos=(lo|0)+(mode===1?s.pos:mode===2?s.f.size:0);
    if(pos<0)return fail(131,-1);
    s.pos=pos;m.lastError=0;return pos;
  }
  on('SetFilePointer',4,(h,lo,p,mode)=>{if(p)put(p,0);return seek(h,lo,0,mode);});
  on('SetFilePointerEx',5,(h,lo,hi,p,mode)=>{const pos=seek(h,lo,hi,mode);if(p){put(p,pos);put(p+4,0);}return +(pos>=0);});
  on('ReadFile',5,(h,p,n,out)=>{
    const s=handles.get(h);if(out)put(out,0);if(!s)return fail(6);
    return read(s.f,s.pos,n,b=>{
      m.mem.set(b,p);if(out)put(out,b.length);s.pos+=b.length;return 1;
    });
  });
  on('WriteFile',5,(h,p,n,out)=>{
    const s=handles.get(h);if(out)put(out,0);if(!s)return fail(6);
    function commit(){
      newSize(s.f,Math.max(s.f.size,s.pos+n));
      s.f.data.set(m.mem.subarray(p,p+n),s.pos);s.pos+=n;
      if(out)put(out,n);changed(s.f);return 1;
    }
    if(!s.f.data&&s.f.size)return read(s.f,0,s.f.size,b=>{s.f.data=b.slice();return commit();});
    return commit();
  });
  on('SetEndOfFile',1,h=>{const s=handles.get(h);if(!s)return fail(6);newSize(s.f,s.pos);changed(s.f);return 1;});
  on('FlushFileBuffers',1,1);
  on('GetPrivateProfileStringA',6,(section,k,def,out,n,p)=>{
    const key=normalize(str(p)),f=files.get(key);
    const group=str(section).trim().toLowerCase(),name=str(k).trim().toLowerCase();
    if(!f)return write(out,str(def),false,n);
    return read(f,0,f.size,b=>{
      let selected=false,v=str(def);
      for(let l of asString(b).split(/\r?\n/)){
        l=l.trim();if(l[0]==='['){selected=l.slice(1,-1).trim().toLowerCase()===group;continue;}
        const at=l.indexOf('=');
        if(selected&&at>=0&&l.slice(0,at).trim().toLowerCase()===name){v=l.slice(at+1).trim();break;}
      }
      if(m.verbose>1)log('ini',key,group,name,v);
      return write(out,v,false,n);
    });
  });
  // Save the bytes separately. Serializing every byte of an in-game save
  // as a JSON number would briefly allocate hundreds of megabytes.
  function state(parts){
    const changed=[];
    for(const f of files.values()){
      if(!f.dirty)continue;
      const bytes=f.data.subarray(0,f.size);
      if(parts)parts.push(bytes);
      changed.push([f.key,parts?f.size:Array.from(bytes),f.modified]);
    }
    const open=[...handles].map(([h,v])=>[h,v.f?[v.f.key,v.pos]:{idx:v.idx,list:v.list.map(f=>f.key??f.name)}]);
    return {id,changed,open,removed:[...removed],created:[...created]};
  }
  function restore(s,bytes){
    id=s.id;let offset=0;
    for(const dir of s.created||[]){created.add(dir);insert(dir,{dir:true,size:0});}
    for(const key of s.removed||[])erase(key);
    for(const [key,b,modified] of s.changed){
      const data=Array.isArray(b)?Uint8Array.from(b):Uint8Array.from(bytes.subarray(offset,offset+=b));
      insert(key,{size:data.length,data,dirty:true,modified});
    }
    for(const [h,v] of s.open){
      if(Array.isArray(v))handles.set(h,{f:files.get(v[0]),pos:v[1]});
      else handles.set(h,{idx:v.idx,list:v.list.map(k=>typeof k==='string'?files.get(k)||{name:k,dir:true,size:0}:k)});
    }
  }
  m.fs={files,dirs,handles,read,insert,open,state,restore};
}
