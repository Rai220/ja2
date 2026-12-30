import {normalize} from './files.js';
import {hex} from './vm.js';
export function installAudio(m){
  const {install:on,str,put,log,write,host}=m;
  const streams=new Map(),channels=new Map();
  let next=0x41000000;
  const api=(name,n,fn=1)=>on('_FSOUND_'+name+'@'+n*4,n,fn);
  api('File_SetCallbacks',5);api('GetDriver',0,0);
  api('GetDriverName',1,()=>{write(0xa000,'Web Audio');return 0xa000;});
  api('GetDriverCaps',2,(_,p)=>{put(p,0);return 1;});
  api('SetBufferSize',1);api('Stream_SetBufferSize',1);api('SetOutput',1);
  api('Init',3);api('Close',0);api('GetOutputHandle',0,0);
  api('GetError',0,0);api('GetOutputRate',0,44100);
  api('Stream_Open',4,(p,flags,offset,n)=>{
    // The resident sample table retains the VFS name 128 bytes before its
    // length. FMOD's stream API gets either the name or the sample pointer.
    const path=normalize(str(flags&0x8000?m.reg('EDI')+0x3a15690:p));
    if(m.verbose)log('sound',path.slice(0,128),hex(flags),offset,n);
    const info=host.sound?.(path);
    // A few optional mod characters ship without localized recordings.
    // Give their subtitles time to stay on screen, without an English fallback.
    const silent=!info&&/^(?:speech|npc_speech)\//.test(path);
    if(host.sound&&!info&&!silent)return 0;
    const id=next++;
    streams.set(id,{id,path,ms:info?.ms||(silent?3100:900),loops:flags&2?-1:1,silent});
    const ready=!silent&&host.prepare?.(path);
    if(ready?.then)return ready.then(()=>id);
    return id;
  });
  api('Stream_SetLoopCount',2,(id,n)=>{const s=streams.get(id);if(s)s.loops=n|0;return 1;});
  const send=(op,s)=>{if(!s.silent)host.audio?.(op,s);};
  function stop(s){
    if(!s||s.ch===undefined)return;
    send('stop',s);channels.delete(s.ch);delete s.ch;
  }
  api('Stream_Stop',1,id=>{stop(streams.get(id));return 1;});
  api('Stream_Close',1,id=>{stop(streams.get(id));streams.delete(id);return 1;});
  api('Stream_PlayEx',4,(ch,id,dsp,pause)=>{
    const s=streams.get(id);if(!s)return -1;
    if((ch|0)<0){ch=0;while(channels.has(ch)&&ch<127)ch++;}
    stop(channels.get(ch));stop(s);
    Object.assign(s,{ch,vol:255,pan:128,paused:!!pause,start:m.now(),offset:0});
    channels.set(ch,s);if(!pause)send('play',s);return ch;
  });
  api('IsPlaying',1,ch=>{
    const s=channels.get(ch);if(!s)return 0;
    if(!s.paused&&s.loops>=0&&m.now()-s.start>=Math.max(1,s.loops)*s.ms){stop(s);return 0;}
    return 1;
  });
  api('SetPaused',2,(ch,v)=>{
    const s=channels.get(ch);
    if(s&&s.paused!==!!v){s.paused=!!v;s.start=m.now();send(v?'pause':'play',s);}
    return 1;
  });
  api('GetVolume',1,ch=>channels.get(ch)?.vol??0);
  for(const [key,method] of [['vol','Volume'],['pan','Pan']]){
    api('Set'+method,2,(ch,v)=>{
      const s=channels.get(ch);if(s&&s[key]!==v){s[key]=v;send('adjust',s);}return 1;
    });
  }
  function state(){
    const now=m.now();
    return {next,streams:Array.from(streams,([id,v])=>{
      const saved={...v};
      if(v.ch!==undefined&&!v.paused){
        const elapsed=now-v.start;
        if(v.loops>=0&&elapsed>=Math.max(1,v.loops)*v.ms)delete saved.ch;
        else saved.offset=elapsed;
      }
      return [id,saved];
    })};
  }
  m.audio={streams,channels,state,restore:s=>{
    next=s.next;
    for(const [id,v] of s.streams){
      streams.set(id,v);
      if(v.ch===undefined)continue;
      channels.set(v.ch,v);
      if(!v.paused)send('play',v);
    }
  }};
  for(const name of m.services.keys()){
    const match=name.match(/^_(Smack|Bink).*@(\d+)$/);
    if(match)on(name,+match[2]/4,(p)=>{if(m.verbose)log('video',name,str(p).slice(0,100));return 0;});
  }
}
