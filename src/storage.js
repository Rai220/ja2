// Fragment capabilities stay in this browser. Nothing in the page fetches
// third-party content or sends a key, a save or telemetry back to the site.
const encode=s=>new TextEncoder().encode(s);
export const decode=b=>new TextDecoder().decode(b);
export const keyPattern=/^[A-Za-z0-9_-]{43}$/;
export async function importKey(text){
  if(!keyPattern.test(text))throw Error('invalid');
  const raw=atob(text.replaceAll('-','+').replaceAll('_','/')+'=');
  const data=Uint8Array.from(raw,c=>c.charCodeAt(0));
  // Check canonical base64url so edits to the last two pad bits fail too.
  if(btoa(raw).slice(0,-1).replaceAll('+','-').replaceAll('/','_')!==text)throw Error('invalid');
  return crypto.subtle.importKey('raw',data,'AES-GCM',false,['encrypt','decrypt']);
}
export async function seal(key,data,kind){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const result=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode('ja2/1/'+kind)},key,data);
  const out=new Uint8Array(result.byteLength+12);
  out.set(iv);out.set(new Uint8Array(result),12);return out;
}
export async function open(key,b,kind='piece'){
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:b.subarray(0,12),additionalData:encode('ja2/1/'+kind)},key,b.subarray(12));
  return new Uint8Array(data);
}
export async function gzip(bytes,unpack=false){
  const s=new Blob([bytes]).stream().pipeThrough(unpack?new DecompressionStream('gzip'):new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export async function download(id,signal){
  if(!/^[0-9a-f]{32}$/.test(id))throw Error('Файл недоступен');
  for(let i=0;;i++){
    try{
      const res=await fetch(new URL('../data/'+id+'.bin',import.meta.url),{
        credentials:'omit',cache:i?'reload':'default',referrerPolicy:'no-referrer',
        signal:signal?AbortSignal.any([signal,AbortSignal.timeout(60000)]):AbortSignal.timeout(60000)
      });
      if(res.ok)return new Uint8Array(await res.arrayBuffer());
    }catch(e){if(signal?.aborted)throw e;}
    if(i>=3)throw Error('Ошибка сети. Проверьте подключение и повторите попытку.');
    await new Promise(resolve=>setTimeout(resolve,400*2**i));
  }
}
export async function unlock(key,id,load=download){
  const index=JSON.parse(decode(await gzip(await open(key,await load(id),'index'),true)));
  if(index.version!==1)throw Error('Другая версия игры');
  return index;
}
export function createStore(key,index,load=download,options={}){
  const {mapping,groups}=index.files;
  const files=mapping.map(([path,size,spans])=>({path,dir:size<0,size:Math.max(0,size),spans}));
  const cache=new Map(),pending=new Map();
  let used=0;
  async function part(id,signal){return open(key,await load(id,signal));}
  async function record(info,progress=()=>{},signal){
    const blocks=new Array(info.chunks.length);
    let next=0;
    async function read(){
      while(next<blocks.length){
        const i=next++;blocks[i]=await part(info.chunks[i],signal);progress(blocks[i].length);
      }
    }
    await Promise.all(Array.from({length:Math.min(info.chunks.length,5)},read));
    const b=new Blob(blocks);
    const data=await new Response(info.z?b.stream().pipeThrough(new DecompressionStream('gzip')):b).arrayBuffer();
    if(data.byteLength!==info.length)throw Error('Неполная загрузка');
    return new Uint8Array(data);
  }
  function get(id,z=true){
    if(cache.has(id)){
      const b=cache.get(id);cache.delete(id);cache.set(id,b);return b;
    }
    if(!pending.has(id)){
      const task=part(id).then(b=>z?gzip(b,true):b).then(b=>{
        cache.set(id,b);used+=b.byteLength;
        while(used>(options.limit||72*1024*1024)&&cache.size>1){
          const oldest=cache.keys().next().value;used-=cache.get(oldest).length;cache.delete(oldest);
        }
        return b;
      }).finally(()=>pending.delete(id));
      pending.set(id,task);
    }
    return pending.get(id);
  }
  function read(f,pos,n){
    const bytes=new Uint8Array(n);
    const wait=[];
    for(const [start,size,group,offset] of f.spans||[]){
      if(start>=pos+n)break;
      if(start+size<=pos)continue;
      const a=Math.max(start,pos),b=Math.min(start+size,pos+n);
      const [id]=groups[group];
      const data=get(id);
      const add=d=>bytes.set(d.subarray(offset+a-start,offset+b-start),a-pos);
      if(data.then){
        options.miss?.(group,f.path);
        wait.push(data.then(add));
      }else add(data);
    }
    return wait.length?Promise.all(wait).then(()=>bytes):bytes;
  }
  // Some mod overrides use the same character and line number as the
  // localized SLF file, but change the extension from WAV to Ogg.
  function lookup(path){
    const tracks=index.audio.tracks;
    if(tracks[path])return tracks[path];
    if(!/^(?:npc_speech|speech|battlesnds)\/[^/]+\.(?:wav|ogg)$/i.test(path))return;
    return tracks[path.slice(0,-3)+(path.endsWith('ogg')?'wav':'ogg')];
  }
  const sound=path=>{
    const track=lookup(path);
    return track?{ms:track[3]}:null;
  };
  async function track(path){
    const [group,offset,n]=lookup(path);
    const b=await get(index.audio.groups[group],false);
    return b.slice(offset,offset+n);
  }
  async function prefetch(ids,z,parallel,check){
    let next=0;
    async function fill(){
      while(next<ids.length&&check()){
        const id=ids[next++];
        if(id!==undefined)await get(id,z);
      }
    }
    await Promise.all(Array.from({length:Math.min(parallel,ids.length)},fill));
  }
  function warm(list,check=()=>true){
    return prefetch(list.map(i=>groups[i]?.[0]),true,4,check);
  }
  function warmVoices(paths){
    const ids=new Set();
    for(const path of paths){
      const track=lookup(path);
      if(track)ids.add(index.audio.groups[track[0]]);
    }
    return prefetch([...ids],false,2,()=>true);
  }
  return {files,read,record,sound,track,warm,warmVoices,get,cache};
}
