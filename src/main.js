import {release} from '../release.js';
import {importKey,keyPattern,unlock,createStore} from './storage.js';
import {listSaves} from './saves.js';
import {caption,controls,functionRow} from './keys.js';
import {createDesk,slotTitle} from './desk.js';
import {mixer} from './mixer.js';
import {connectInput} from './input.js';

const $=id=>document.getElementById(id);
const viewport=$('viewport'),canvas=$('screen'),video=$('movie'),cover=$('cover'),shell=$('shell');
const ctx=canvas.getContext('2d',{alpha:false});
const colors=new Uint32Array(65536);
for(let i=0;i<65536;i++){
  const r=(i>>>11)*255/31,g=(i>>>5&63)*255/63,b=(i&31)*255/31;
  colors[i]=0xff000000|(b<<16)|(g<<8)|r;
}
let image,pixels,key,index,store,sound,worker,ready=false,dialog=false,film;
let lastTick=0,lastFrame=0,noticeTimer,saving=false,disabled=false,mapHeight=0;
const send=d=>worker?.postMessage(d);
const reply=(id,value)=>send({type:'reply',id,value});
function display(d){
  if(mapHeight!==d.mapHeight){
    mapHeight=d.mapHeight;
    $('hand').hidden=!mapHeight;
    if(!mapHeight)releaseInput.cancelHand();
    if(mapHeight)viewport.dataset.map=mapHeight;
    else delete viewport.dataset.map;
  }
  if(!image||image.width!==d.w||image.height!==d.h){
    canvas.width=d.w;canvas.height=d.h;
    image=ctx.createImageData(d.w,d.h);pixels=new Uint32Array(image.data.buffer);
  }
  const src=new Uint16Array(d.data);
  let out=0;
  for(let y=0;y<d.h;y++){
    const offset=d.stride*y;
    for(let x=0;x<d.w;x++)pixels[out++]=colors[src[offset+x]];
  }
  ctx.putImageData(image,0,0);
  lastFrame=performance.now();
  viewport.classList.toggle('game-cursor',d.gameCursor===true);
  worker.postMessage({type:'recycle',data:d.data},[d.data]);
}
function panel(title,detail='',mode='menu'){
  cover.hidden=false;
  cover.classList.toggle('overlay',!shell.hidden);
  $('title').textContent=title;$('detail').textContent=detail;
  $('choices').replaceChildren();
  $('eyebrow').hidden=mode==='locked';
  $('mark').hidden=mode==='locked'||mode==='menu'&&!shell.hidden;
  $('locked').toggleAttribute('hidden',mode!=='locked');
  $('progress').hidden=mode!=='loading';$('progress').removeAttribute('value');
}
function option(text,action,time){
  const btn=document.createElement('button');btn.textContent=text;
  if(time){
    const date=document.createElement('time');
    date.textContent=new Date(time).toLocaleString('ru-RU',{dateStyle:'long',timeStyle:'short'});
    btn.append(date);
  }
  btn.onclick=()=>{sound?.enable();action();};$('choices').append(btn);
}
function notice(text){
  const n=$('notice');n.textContent=text;n.hidden=false;
  clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{n.hidden=true;},3500);
}
function icon(id,href,label){
  const b=$(id);b.querySelector('use').setAttribute('href','#'+href);
  b.title=label;b.setAttribute('aria-label',label);
}
function gesture(){sound?.enable();}
const playing=()=>ready&&!dialog&&!film&&!document.hidden;
const bindings=controls();
const fn=$('fn'),row=$('functionKeys');
function showFunctions(open){
  row.hidden=!open;
  shell.classList.toggle('fn',open);
  fn.setAttribute('aria-expanded',String(open));
}
for(const [i,physical] of functionRow.entries()){
  const code='F'+(i+1);
  const button=document.createElement('button'),label=document.createElement('small');
  button.setAttribute('aria-label',code);
  label.textContent=caption(physical);
  button.append(code,label);
  button.onclick=e=>releaseInput.functionKey(code,e);
  row.append(button);
}
const fnPreference='ja2-7609-fn';
try{showFunctions(localStorage.getItem(fnPreference)==='1');}catch{}
fn.onclick=()=>{
  if(!playing())return;
  showFunctions(row.hidden);
  try{localStorage.setItem(fnPreference,row.hidden?'0':'1');}catch{}
  canvas.focus({preventScroll:true});
};
const desk=createDesk({
  controls:bindings,load:launch,
  back(from){
    if(from==='play')resume();
    if(from==='start')choose();
  },
  save(slot,name,expectedTime){
    saving=$('save').disabled=$('load').disabled=true;
    send({type:'save',slot,name,expectedTime});
    resume();notice('Сохранение…');
  }
});
function openDesk(page){
  if(film||desk.visible||document.hidden)return;
  if((page==='save'||page==='load')&&(saving||disabled))return;
  const from=!ready?'start':dialog?'pause':'play';
  if(from==='play'){dialog=true;syncPause();}
  desk.open(page,from);
}
const releaseInput=connectInput({canvas,send,playing,gesture,controls:bindings,help:()=>openDesk('help'),
  mapHeight:()=>mapHeight,fnMode:()=>!row.hidden,right:$('right'),hand:$('hand'),escape:()=>{
  if(desk.visible)return;
  if(film)endFilm(true);else if(ready&&dialog)resume();
}});
function syncPause(){
  if(!worker)return;
  const pause=dialog||document.hidden;
  if(pause)releaseInput();
  send({type:'pause',value:pause});sound.pause(pause);
  if(film&&video.getAttribute('src')){
    if(pause)video.pause();
    else video.play().catch(()=>{});
  }
  lastTick=performance.now();
}
function resume(){
  cover.hidden=true;dialog=false;syncPause();canvas.focus({preventScroll:true});
}
function showPause(){
  dialog=true;syncPause();panel('Пауза');
  option('Продолжить',resume);
  if(!saving&&!disabled){
    option('Сохранить игру',()=>openDesk('save'));
    option('Загрузить игру',()=>openDesk('load'));
  }
  option('Клавиши',()=>openDesk('keys'));
  option('Справка',()=>openDesk('help'));
}
async function choose(){
  let rows=[];
  try{rows=await listSaves();}
  catch{disabled=true;}
  if(!rows.length){launch();return;}
  panel('Агония власти','Сохранения в этом браузере');
  const latest=rows[0];
  option('Продолжить · '+slotTitle(latest),()=>launch(latest.slot),latest.time);
  option('Все сохранения ('+rows.length+')',()=>openDesk('load'));
  option('Главное меню',()=>launch());
  option('Справка и клавиши',()=>openDesk('help'));
}
let nextFilm;
function queueFilm(name){
  if(nextFilm?.name===name)return nextFilm;
  nextFilm?.controller.abort();
  nextFilm=null;
  const info=index.movies[name];
  if(!info)return null;
  const controller=new AbortController();
  const data=store.record(info,undefined,controller.signal).catch(()=>null);
  nextFilm={name,data,controller};
  return nextFilm;
}
function endFilm(skip=false){
  if(!film)return;
  const {id,url,timer,controller}=film;film=null;
  clearTimeout(timer);controller.abort();
  if(skip){nextFilm?.controller.abort();nextFilm=null;}
  $('filmWait').hidden=true;
  video.pause();video.removeAttribute('src');video.load();
  if(url)URL.revokeObjectURL(url);
  $('film').hidden=true;
  sound.film(false);reply(id,skip);lastTick=performance.now();
  canvas.focus({preventScroll:true});
}
async function showFilm({name,id}){
  const clip=queueFilm(name);
  if(!clip){reply(id,false);return;}
  nextFilm=null;
  releaseInput();
  const timer=setTimeout(()=>{$('filmWait').hidden=false;},400);
  film={id,timer,controller:clip.controller};$('film').hidden=false;sound.film(true);
  $('busy').hidden=true;
  try{
    const data=await clip.data;
    if(film?.id!==id)return;
    if(!data)throw Error('Загрузка ролика прервалась');
    clearTimeout(timer);$('filmWait').hidden=true;
    const url=film.url=URL.createObjectURL(new Blob([data],{type:'video/mp4'}));
    video.src=url;
    if(!document.hidden)await video.play();
    // Load only the next deterministic part. The engine chooses the
    // final sequence according to the current campaign.
    const next={rebel_cr:'omerta',omerta:'prague_cr',prague_cr:'prague',
      throne_mig:'heli_flyby',throne_nomig:'heli_flyby'}[name];
    if(next&&film?.id===id)queueFilm(next);
  }catch(e){
    if(film?.id!==id)return;
    if(e.name==='NotAllowedError'){
      video.controls=true;
      notice('Нажмите на видео для воспроизведения');
    }else{endFilm();notice('Не удалось открыть ролик');}
  }
}
video.onended=()=>endFilm();
video.onerror=()=>{if(film?.url)endFilm();};
$('skip').onclick=()=>endFilm(true);
function stop(){
  if(desk.visible)desk.clean();
  releaseInput();
  ready=false;dialog=false;if(film)endFilm(true);
  worker?.terminate();worker=null;
  sound?.reset();
  shell.hidden=true;saving=false;
  $('notice').hidden=$('busy').hidden=true;
}
function failure(text){
  stop();panel('Не удалось продолжить',text);
  option('Открыть игру',()=>choose());
  option('Начать с меню',()=>launch());
}
function receive({data:d}){
  switch(d.type){
    case 'frame':display(d);break;
    case 'tick':lastTick=performance.now();$('busy').hidden=true;break;
    case 'ready':
      shell.hidden=false;ready=true;resume();
      if(disabled)notice('Браузер запретил локальные сохранения');
      break;
    case 'warmVoices':store.warmVoices?.(d.paths).catch(()=>{});break;
    case 'sound':{
      const w=worker;sound.load(d.path).finally(()=>{if(worker===w)reply(d.id,true);});break;
    }
    case 'audio':sound.command(d.op,d.s);break;
    case 'movie':showFilm(d);break;
    case 'saving':saving=true;$('save').disabled=$('load').disabled=true;
      if(d.slot!=='auto')notice('Сохранение…');break;
    case 'saved':saving=false;$('save').disabled=$('load').disabled=disabled;
      if(d.slot!=='auto')notice(d.ok?'Игра сохранена в этом браузере':'Слот изменился. Выбери его заново.');break;
    case 'saveError':
      saving=false;$('save').disabled=$('load').disabled=disabled;
      notice('Не удалось сохранить игру. Проверьте свободное место в браузере.');break;
    case 'message':notice(d.text);break;
    case 'progress':
      $('progress').max=d.total;$('progress').value=d.done;
      if(d.done===d.total)$('title').textContent='Подготовка игры';
      break;
    case 'exit':
      stop();panel('Игра завершена');option('Вернуться в игру',()=>choose());break;
    case 'failed':failure(d.text+(d.pc?' · '+d.pc:''));break;
  }
}
function launch(slot){
  stop();
  panel(slot?'Загрузка сохранения':'Загрузка игры','','loading');
  $('save').disabled=$('load').disabled=disabled;
  worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
  worker.onmessage=receive;
  worker.onerror=()=>failure('Ошибка запуска игры. Обновите страницу и попробуйте снова.');
  send({type:'init',key,index,slot});
}
for(const page of ['save','load','help','keys']){
  $(page).onclick=()=>{if(playing())openDesk(page);};
}
$('pause').onclick=()=>{if(playing())showPause();};
$('esc').onclick=()=>{
  if(film){endFilm(true);return;}
  if(!playing())return;
  for(const down of [true,false])send({type:'key',vk:27,scan:1,down});
};
$('sound').onclick=()=>{
  sound.enable();sound.mute(!sound.muted());
  icon('sound',sound.muted()?'silent':'speaker',sound.muted()?'Включить звук':'Выключить звук');
  canvas.focus({preventScroll:true});
};
$('full').onclick=async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
    canvas.focus({preventScroll:true});
  }catch{notice('Полноэкранный режим недоступен');}
};
$('full').hidden=!document.fullscreenEnabled;
document.addEventListener('fullscreenchange',()=>icon('full',document.fullscreenElement?'shrink':'expand',
  document.fullscreenElement?'Выйти из полноэкранного режима':'На весь экран'));
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)send({type:'background'});
  syncPause();
});
window.addEventListener('hashchange',()=>location.reload());
window.addEventListener('beforeunload',e=>{
  if(saving){e.preventDefault();e.returnValue=true;}
});
setInterval(()=>{
  const now=performance.now();
  $('busy').hidden=!playing()||now-lastTick<1350;
  // A loading stall can leave a stationary sprite on the last frame.
  if(now-lastFrame>300)viewport.classList.remove('game-cursor');
},300);
async function start(){
  const deny=()=>panel('Доступ закрыт','Откройте полную ссылку на игру.','locked');
  const fragment=location.hash.slice(1);
  if(!keyPattern.test(fragment))return deny();
  if(!crypto.subtle||!globalThis.DecompressionStream||!globalThis.WebAssembly){
    panel('Нужен современный браузер','Откройте ссылку в обновлённом Chrome, Edge или Firefox.');return;
  }
  try{
    key=await importKey(fragment);
    index=await unlock(key,release);
  }catch(e){
    if(e.message==='invalid'||e.name==='OperationError')return deny();
    panel('Ошибка загрузки','Проверьте подключение к интернету.');
    option('Попробовать снова',()=>location.reload());return;
  }
  store=createStore(key,index,undefined,{limit:16*1024*1024});
  sound=mixer(store,video,notice);
  await choose();
}
start().catch(()=>{panel('Ошибка запуска');option('Обновить страницу',()=>location.reload());});
