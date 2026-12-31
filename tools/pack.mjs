// Local release builder. Only authenticated ciphertext goes into data/.
// The capability is generated once and kept outside the publishing tree.
import fs from 'node:fs';
import {randomBytes,createCipheriv,createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {paths,exeFile,root} from './local.mjs';
const read=f=>fs.readFileSync(f);
const json=f=>JSON.parse(read(f));
const hash=b=>createHash('sha256').update(b).digest('hex');
const write=(file,b)=>fs.writeFileSync(file,b);
for(const dir of ['_private','_work','data'])fs.mkdirSync(dir,{recursive:true});
const secretFile='_private/key';
if(!fs.existsSync(secretFile)){
  if(fs.existsSync('release.js'))throw Error('Missing release key');
  fs.writeFileSync(secretFile,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600});
}
const key=Buffer.from(read(secretFile).toString().trim(),'base64url');
if(key.length!==32)throw Error('Expected 256-bit key');
const cacheFile='_work/cache-'+hash(key).slice(0,20)+'.json';
const cache=fs.existsSync(cacheFile)?json(cacheFile):{};
const keep=new Set();
let size=0;
function cipher(data,domain='piece'){
  const sig=domain+':'+hash(data);
  let id=cache[sig];
  if(!id||!fs.existsSync('data/'+id+'.bin')){
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from('ja2/1/'+domain));
    const buf=Buffer.concat([iv,cipher.update(data),cipher.final(),cipher.getAuthTag()]);
    id=hash(buf).slice(0,32);
    write('data/'+id+'.bin',buf);cache[sig]=id;
  }
  if(!keep.has(id))size+=data.length+28;
  keep.add(id);
  return id;
}
function remember(){write(cacheFile,JSON.stringify(cache));console.log(keep.size,'blocks',size,'bytes');}
const block=2*1024*1024;
function record(data,compress=true){
  const raw=compress?gzipSync(data,{level:6}):data;
  const chunks=[];
  for(let i=0;i<raw.length;i+=block)chunks.push(cipher(raw.subarray(i,i+block)));
  return {length:data.length,z:compress,chunks};
}
function slf(data,sparse){
  const spans=[];
  const n=data.readUInt32LE(512);
  for(let i=data.length-n*280;i<data.length;i+=280){
    const name=data.toString('latin1',i,i+256).split('\0')[0].toLowerCase();
    const start=data.readUInt32LE(i+256),size=data.readUInt32LE(i+260);
    if(/\.(wav|ogg|mp3|smk|bik|exe)$/i.test(name)&&start>=532&&start+size<=data.length){
      // Keep the SLF index, offsets and sizes. The browser reads media
      // separately by VFS name. No Windows programs in archive payloads.
      if(!sparse)data.fill(0,start,start+size);
    }else if(sparse&&size)spans.push([start,size]);
  }
  if(sparse){
    spans.push([0,532],[data.length-n*280,n*280]);
    spans.sort((a,b)=>a[0]-b[0]);
    return spans;
  }
}
function files(){
  const mapping=[],groups=[];
  let pending=[],used=0;
  function flush(){
    if(!used)return;
    const raw=Buffer.concat(pending);
    const packed=gzipSync(raw,{level:5});
    groups.push([cipher(packed),used]);
    pending=[];used=0;
  }
  const small=1024*1024;
  for(const f of paths()){
    if(f.dir){mapping.push([f.path,-1]);continue;}
    const name=f.path.toLowerCase();
    const spans=[];
    mapping.push([f.path,f.size,spans]);
    if(/\.(wav|mp3|ogg|smk|bik|log|sfk)$/i.test(name)||name.startsWith('multiplayer/')||name.includes('error_report.'))continue;
    const b=f.data??read(f.source);
    if(name.endsWith('.slf')){
      const ranges=slf(b,/\/(speech|npc_speech|battlesnds|music|ambient|intro|sounds)\.slf$/.test(name));
      if(ranges){
        for(const [start,n] of ranges){
          if(used+n>small)flush();
          spans.push([start,n,groups.length,used]);pending.push(b.subarray(start,start+n));used+=n;
        }
        continue;
      }
    }
    if(b.length<512*1024){
      if(used+b.length>small)flush();
      spans.push([0,b.length,groups.length,used]);pending.push(b);used+=b.length;
    }else{
      flush();
      for(let i=0;i<b.length;i+=small){
        const piece=b.subarray(i,i+small);
        const compressed=gzipSync(piece,{level:5});
        if(compressed.length<=1120&&!piece.some(v=>v))continue;
        spans.push([i,piece.length,groups.length,0]);
        groups.push([cipher(compressed),piece.length]);
      }
    }
  }
  flush();return {mapping,groups};
}
function audio(){
  const tracks={},data=json('_work/tracks.json'),groups=[];
  const seen=new Map();
  let pending=[],used=0;
  function flush(){
    if(!used)return;
    groups.push(cipher(Buffer.concat(pending)));
    pending=[];used=0;
  }
  const entries=Object.entries(data).sort(([a],[b])=>a.localeCompare(b,'en'));
  for(const [key,[tag,ms]] of entries){
    if(!seen.has(tag)){
      const raw=read('_work/audio/'+tag.slice(0,2)+'/'+tag+'.ogg');
      if(used+raw.length>384*1024)flush();
      seen.set(tag,[groups.length,used,raw.length]);
      pending.push(raw);used+=raw.length;
    }
    tracks[key]=[...seen.get(tag),ms];
  }
  flush();return {tracks,groups};
}
function movies(){
  const out={};
  for(const name of fs.readdirSync('_work/movies').filter(s=>s.endsWith('.mp4'))){
    out[name.slice(0,-4)]=record(read('_work/movies/'+name),false);
  }
  return out;
}
// Keep prefetch hints in the sealed index. JA2 still chooses the
// actual map, including alternate and underground maps.
function sectorGroups({mapping}){
  const result={};
  const [path,,spans]=mapping.find(([name])=>name.toLowerCase()==='data/maps.slf');
  const archive=read(root+'/'+path),count=archive.readUInt32LE(512);
  for(let i=archive.length-count*280;i<archive.length;i+=280){
    const name=archive.toString('latin1',i,i+256).split('\0')[0].toLowerCase();
    if(!/^[a-p]\d{1,2}\.dat$/.test(name))continue;
    const start=archive.readUInt32LE(i+256),end=start+archive.readUInt32LE(i+260);
    result[name.slice(0,-4)]=spans.filter(([pos,n])=>pos<end&&pos+n>start).map(s=>s[2]);
  }
  for(const [path,,parts] of mapping){
    const match=/^data(?:-1\.13)?\/maps\/([a-p]\d{1,2})\.dat$/.exec(path.toLowerCase());
    if(match&&parts?.length)result[match[1]]=parts.map(s=>s[2]);
  }
  return result;
}
function component(name,make){
  const file='_work/'+name+'-manifest.json';
  if(!process.argv.includes('--quick')||process.argv.includes('--'+name)||!fs.existsSync(file)){
    const value=make();write(file,JSON.stringify(value));remember();return value;
  }
  const value=json(file);
  for(const [id] of JSON.stringify(value).matchAll(/\b[0-9a-f]{32}\b/g)){
    if(!keep.has(id)){size+=fs.statSync('data/'+id+'.bin').size;keep.add(id);}
  }
  return value;
}
const exe=read(exeFile);
if(hash(exe)!=='ba3ab5f2b6a403832fa6a9de343fb773c8aed7a8cc66a69456dfa550c17f34b0')throw Error('Wrong build');
const manifest={version:1,exe:record(exe),menu:record(read('_work/menu.snap')),
  files:component('files',files),audio:component('audio',audio),movies:component('movies',movies)};
if(fs.existsSync('_work/hot.json'))manifest.hot={...json('_work/hot.json'),maps:sectorGroups(manifest.files)};
if(fs.existsSync('_work/aot.wasm'))manifest.aot=record(read('_work/aot.wasm'));
const raw=Buffer.from(JSON.stringify(manifest));
const id=cipher(gzipSync(raw,{level:7}),'index');
console.log('index',id,'logical bytes',raw.length);
remember();
if(size>945000000)throw Error('Release too big for Pages');
write('_work/keep.json',JSON.stringify([...keep]));
write('release.js',"export const release='"+id+"';\n");
