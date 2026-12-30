// Decode only sounds that the game plays. Limit the decoded PCM cache
// separately from the encrypted HTTP cache and packed sample data.
export function mixer(store,video,warning){
  let context,master,muted=false,paused=false,film=false,notified=false;
  const channels=new Map(),pending=new Map(),cache=new Map();
  let size=0;
  const bytes=buffer=>buffer.length*buffer.numberOfChannels*4;
  function sync(){
    video.muted=muted;
    if(!context)return;
    master.gain.setTargetAtTime(muted||film?0:0.86,context.currentTime,0.012);
    if(paused)context.suspend().catch(()=>{});
    else if(context.state!=='running')context.resume().catch(()=>{});
  }
  function enable(){
    if(!context){
      try{
        context=new AudioContext({latencyHint:'interactive'});
        master=context.createGain();
        master.connect(context.destination);
        for(const c of channels.values())play(c);
      }catch{warning('Этот браузер не поддерживает звук');return;}
    }
    sync();
  }
  async function load(path){
    if(!context||!store.sound(path))return null;
    if(cache.has(path)){
      const b=cache.get(path);
      cache.delete(path);cache.set(path,b);return b;
    }
    if(!pending.has(path)){
      pending.set(path,store.track(path).then(data=>context.decodeAudioData(data.buffer)).then(b=>{
        cache.set(path,b);size+=bytes(b);
        while(size>48*1024*1024&&cache.size>1){
          const first=cache.keys().next().value;
          size-=bytes(cache.get(first));cache.delete(first);
        }
        return b;
      }).catch(()=>{
        if(!notified){warning('Не удалось воспроизвести звук');notified=true;}
        return null;
      }).finally(()=>pending.delete(path)));
    }
    return pending.get(path);
  }
  function stop(c){
    if(!c)return;
    channels.delete(c.s.id);
    if(c.source){
      c.gain.gain.setTargetAtTime(0,context.currentTime,0.006);
      c.source.stop(context.currentTime+0.03);
    }
  }
  function level(c){
    if(!c.gain)return;
    const {vol,pan}=c.s,t=context.currentTime;
    c.gain.gain.setTargetAtTime(Math.min(1,vol/255),t,0.006);
    c.panner.pan.setTargetAtTime(Math.min(1,Math.max(-1,(pan-128)/128)),t,0.006);
  }
  async function play(c){
    const b=await load(c.s.path);
    if(!b||channels.get(c.s.id)!==c)return;
    const source=c.source=context.createBufferSource();
    c.gain=context.createGain();
    c.gain.gain.value=0;
    c.panner=context.createStereoPanner();
    level(c);
    source.buffer=b;
    source.loop=c.s.loops<0||c.s.loops>1;
    source.connect(c.gain).connect(c.panner).connect(master);
    source.onended=()=>{
      source.disconnect();c.panner.disconnect();c.gain.disconnect();
      if(channels.get(c.s.id)===c)channels.delete(c.s.id);
    };
    source.start(0,Math.max(0,c.s.offset||0)/1000%b.duration);
    if(c.s.loops>1)source.stop(context.currentTime+b.duration*c.s.loops);
  }
  function command(op,s){
    const old=channels.get(s.id);
    if(op==='adjust'){
      if(old){old.s=s;level(old);}
      return;
    }
    stop(old);
    if(op==='play'&&store.sound(s.path)){
      const c={s};channels.set(s.id,c);
      if(context)play(c);
    }
  }
  function reset(){
    for(const c of channels.values())stop(c);
    film=paused=false;sync();
  }
  return {command,enable,reset,load,muted:()=>muted,
    mute(v){muted=v;sync();},pause(v){paused=v;sync();},film(v){film=v;sync();}};
}
