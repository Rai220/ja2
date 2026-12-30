import fs from 'node:fs';
import path from 'node:path';
export const root=path.resolve('_work/app');
export const exeFile=path.join(root,'ja2_7609ru+fix.exe');
export function paths(){
  let files=[];
  function enter(name){
    const f=path.join(root,name),s=fs.statSync(f);
    if(s.isDirectory()){
      files.push({path:name,dir:true,size:0});
      for(const n of fs.readdirSync(f))if(!/\.(exe|bak|dll)$/i.test(n))enter(name+'/'+n);
    }else files.push({path:name,size:s.size,source:f});
  }
  for(const name of ['data','data-1.13','Ja2.ini','vfs_config.JA2113.ini','profiles/UserProfile_JA2113','multiplayer'])enter(name);
  return files;
}
export function config(data,mode=2,intro=0){
  return Buffer.from(data.toString('latin1').replace(/^SCREEN_RESOLUTION\s*=\s*\d+/m,'SCREEN_RESOLUTION = '+mode)
    .replace(/^PLAY_INTRO\s*=\s*\d+/m,'PLAY_INTRO = '+intro),'latin1');
}
export function local(){
  const files=paths();
  const ini=files.find(x=>x.path==='Ja2.ini');
  ini.data=config(fs.readFileSync(ini.source),Number(process.env.MODE||2),Number(process.env.INTRO||0));ini.size=ini.data.length;
  const fd=new Map();
  function read(f,pos,n){
    if(!fd.has(f.source))fd.set(f.source,fs.openSync(f.source,'r'));
    const out=Buffer.alloc(n);
    fs.readSync(fd.get(f.source),out,0,n,pos);
    return out;
  }
  return {files,read,exe:fs.readFileSync(exeFile)};
}
