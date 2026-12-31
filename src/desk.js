import {listSaves,manualSlots,deleteSave} from './saves.js';
import {caption,commands,commandNames,virtualKey} from './keys.js';
import {guide} from './guide.js';

const $=id=>document.getElementById(id);
function node(tag,cls,text){
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text!==undefined)el.textContent=text;
  return el;
}
function symbol(id){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),use=document.createElementNS(ns,'use');
  use.setAttribute('href','#'+id);svg.append(use);svg.setAttribute('aria-hidden','true');
  return svg;
}
function button(label,click,cls=''){
  const b=node('button',cls,label);
  b.onclick=click;
  return b;
}
const num=slot=>String(manualSlots.indexOf(slot)+1).padStart(2,'0');
export const slotTitle=row=>row.slot==='auto'?'Автосохранение':row.name||'Слот '+num(row.slot);
const date=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
const sections={
  save:['disk','Сохранить игру'],load:['folder','Загрузить игру'],
  keys:['keyboard','Клавиши'],help:['book','Справка']
};
export function createDesk({controls,save,load,back}){
  const desk=$('desk'),tools=$('tools'),pages=$('pages'),actions=$('actions'),link=$('switchPage');
  let generation=0,origin,subpage,capture;
  function clean(){
    generation++;
    subpage=capture=null;
    desk.close();
    pages.replaceChildren();actions.replaceChildren();tools.replaceChildren();
  }
  function close(){
    clean();back(origin);
  }
  function cancel(){
    if(subpage)subpage();else close();
  }
  $('closeDesk').onclick=close;
  desk.oncancel=e=>{e.preventDefault();cancel();};
  desk.onkeydown=e=>{
    if(!capture&&e.key!=='Escape')return;
    e.preventDefault();e.stopPropagation();
    if(e.repeat)return;
    if(e.key==='Escape')cancel();
    else capture(e);
  };
  function open(mode,from=origin){
    origin=from;
    subpage=capture=null;
    const [icon,title]=sections[mode];
    tools.inert=pages.inert=false;
    $('deskTitle').textContent=title;
    $('deskIcon').setAttribute('href','#'+icon);
    desk.dataset.page=mode;
    const other=mode==='keys'?'help':'keys';
    link.hidden=mode!=='keys'&&mode!=='help';
    link.replaceChildren(symbol(sections[other][0]),sections[other][1]);
    link.onclick=()=>open(other);
    pages.replaceChildren();actions.replaceChildren();tools.replaceChildren();
    pages.scrollTop=0;
    if(!desk.open)desk.showModal();
    $('closeDesk').focus({preventScroll:true});
    const id=++generation;
    if(mode==='save'||mode==='load')slots(mode,id);
    else searchable(mode);
  }
  function confirm(text,label,run,restore,danger=false){
    const cancelBtn=button('Отмена',restore);
    const accept=button(label,run,danger?'danger':'primary');
    actions.replaceChildren(node('p','question',text),cancelBtn,accept);
    subpage=restore;
    cancelBtn.focus();
  }
  async function slots(mode,id){
    const writing=mode==='save';
    pages.append(node('p','empty','Читаем сохранения…'));
    let rows;
    try{rows=await listSaves();}
    catch{
      if(id===generation)pages.replaceChildren(node('p','empty','Не удалось прочитать сохранения. Проверь доступ к данным сайта.'));
      return;
    }
    if(id!==generation)return;
    const data=new Map(rows.map(row=>[row.slot,row]));
    const count=rows.length-Number(data.has('auto'));
    const list=writing?manualSlots:rows.map(row=>row.slot);
    const grid=node('div','slotGrid');
    const places=new Map(),drafts=new Map();
    let selected;
    const status=node('p','status',writing?'Автосохранение хранится отдельно.':'Сначала показаны новые записи.');
    tools.append(node('strong','','Занято '+count+' из '+manualSlots.length),status);
    pages.replaceChildren(grid);
    if(!list.length){
      pages.replaceChildren(node('p','empty','В этом браузере пока нет сохранений.'));
      actions.append(button('Закрыть',close));return;
    }
    const name=node('input');
    name.type='text';name.maxLength=48;name.autocomplete='off';
    name.setAttribute('aria-label','Название сохранения');
    name.oninput=()=>drafts.set(selected,name.value);
    name.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing&&!e.repeat){e.preventDefault();submit();}
    };
    function select(slot){
      subpage=null;
      places.get(selected)?.setAttribute('aria-pressed','false');
      selected=slot;
      places.get(slot).setAttribute('aria-pressed','true');
      const row=data.get(slot);
      actions.replaceChildren();
      if(writing){
        const label=node('label','saveName','Название · слот '+num(slot));
        name.value=drafts.get(slot)??row?.name??'';
        name.placeholder='Слот '+num(slot);
        label.append(name);actions.append(label);
      }else{
        const selectedName=node('p','selection',slotTitle(row));
        if(origin!=='start')selectedName.append(node('small','','Несохранённые изменения будут потеряны.'));
        actions.append(selectedName);
      }
      if(row&&slot!=='auto'){
        const del=button('',()=>confirm('Удалить «'+slotTitle(row)+'» из слота '+num(slot)+'?','Удалить',
          async()=>{
            const token=++generation;
            subpage=null;
            actions.replaceChildren(node('p','','Удаление…'));
            pages.inert=true;
            let deleted=false;
            try{deleted=await deleteSave(slot,row.time);}catch{}
            pages.inert=false;
            if(token!==generation)return;
            await slots(mode,token);
            if(!deleted&&token===generation)statusMessage('Слот изменился или его не удалось удалить.');
          },()=>select(slot),true),'remove');
        del.title='Удалить сохранение';del.setAttribute('aria-label',del.title);
        del.append(symbol('trash'));actions.append(del);
      }
      actions.append(button(!writing?'Загрузить':row?'Перезаписать…':'Сохранить',submit,'primary'));
    }
    function statusMessage(text){
      tools.replaceChildren(node('p','warn',text));
    }
    function submit(){
      const slot=selected,row=data.get(slot);
      if(!writing){clean();load(slot);return;}
      const label=name.value.trim();
      const commit=()=>{clean();save(slot,label,row?.time??0);};
      if(!row)commit();
      else confirm('Заменить «'+slotTitle(row)+'» от '+date.format(row.time)+'?','Перезаписать',commit,()=>select(slot));
    }
    for(const slot of list){
      const row=data.get(slot),auto=slot==='auto';
      const b=button('',()=>select(slot),'slot'+(row?' filled':'')+(auto?' auto':''));
      b.dataset.slot=slot;
      if(row)b.title=slotTitle(row)+' · '+date.format(row.time);
      const text=node('span','slotText');
      text.append(node('strong','',row?slotTitle(row):'Свободно'));
      if(row)text.append(node('time','',date.format(row.time)));
      b.append(node('span','number',auto?'А':num(slot)),text);
      b.setAttribute('aria-pressed','false');
      grid.append(b);places.set(slot,b);
    }
    select((writing?list.find(slot=>!data.has(slot)):null)??list[0]);
    places.get(selected).scrollIntoView({block:'nearest'});
  }
  function searchable(mode){
    const help=mode==='help',sections=help?guide:commands;
    const field=node('label','search'),query=node('input');
    query.type='search';
    query.placeholder=window.innerWidth<550?'Поиск':help?'Например, «поднять» или «прицел»':'Найти команду или клавишу';
    query.setAttribute('aria-label','Поиск');
    field.append(symbol('search'),query);
    const section=node('select');
    section.setAttribute('aria-label','Раздел');
    section.add(new Option('Все разделы',''));
    for(const [title] of sections)section.add(new Option(title,title));
    tools.append(field,section);
    const normalize=s=>s.toLowerCase().replaceAll('ё','е').trim();
    function render(){
      pages.replaceChildren();
      const q=normalize(query.value);
      const words=q.split(/\s+/);
      function matches(text){
        const haystack=normalize(text);
        return words.every(word=>haystack.includes(word));
      }
      let first=true;
      for(const [title,items] of sections){
        if(section.value&&section.value!==title)continue;
        const group=node('section','group');
        group.append(node('h3','',title));
        for(const [code,detail,tags] of items){
          if(help){
            const item=node('details');
            item.append(node('summary','',code));
            const steps=node('ol');
            for(const line of detail){
              const step=node('li');
              const parts=line.split(/\[([^\]]+)\]/g);
              parts.forEach((part,i)=>{
                if(i%2===0)step.append(part);
                else step.append(node('kbd','',commandNames.has(part)?caption(controls.physical(part)):part));
              });
              steps.append(step);
            }
            item.append(steps);
            if(q&&!matches([title,item.textContent,tags].join(' ')))continue;
            item.open=first||!!q;
            first=false;
            group.append(item);
          }else{
            const key=controls.physical(code),label=caption(key,true);
            if(q&&!matches([title,detail,label,caption(code,true)].join(' ')))continue;
            const row=button('',()=>listen(code,row),'binding'+(key===code?'':' altered'));
            row.dataset.command=code;
            row.append(node('span','',detail),node('kbd','',label));
            group.append(row);
          }
        }
        if(group.childElementCount>1)pages.append(group);
      }
      if(!pages.childElementCount)pages.append(node('p','empty','Ничего не найдено. Попробуй другое слово или раздел.'));
    }
    function refresh(){
      capture=subpage=null;
      tools.inert=pages.inert=false;
      render();pages.scrollTop=0;
      footer();
    }
    function footer(message){
      const tip=help?'ЛКМ — левая кнопка мыши, ПКМ — правая.':
        'Выбери действие и нажми новую клавишу. Меняются одиночные клавиши на тактическом экране.';
      actions.replaceChildren(node('p',message?'warn':'',message||tip));
      if(help)actions.append(button('Понятно',close,'primary'));
      else{
        const reset=button('Сбросить',()=>{
          confirm('Вернуть исходные клавиши для всех команд?','Сбросить',()=>{
            const ok=controls.reset();refresh();
            if(!ok)footer('Сброс действует до перезагрузки страницы.');
          },refresh);
        });
        reset.disabled=!controls.changed;actions.append(reset);
      }
    }
    function listen(code,row){
      const old=controls.physical(code);
      const kbd=row.querySelector('kbd');
      row.classList.add('listening');kbd.textContent='…';
      const prompt=node('p','question','Нажми клавишу для команды «'+commandNames.get(code)+'».');
      const cancelBtn=button('Отмена',()=>finish());
      actions.replaceChildren(prompt,cancelBtn);
      cancelBtn.focus();
      tools.inert=pages.inert=true;
      subpage=()=>finish();
      function finish(changed=false,saved=true){
        capture=subpage=null;
        tools.inert=pages.inert=false;
        row.classList.remove('listening');
        kbd.textContent=caption(controls.physical(code),true);
        if(changed)render();
        footer(saved?'':'Браузер запретил запись. Изменения действуют до перезагрузки.');
        const current=pages.querySelector('[data-command="'+code+'"]');
        (current||query).focus({preventScroll:true});
        current?.scrollIntoView({block:'nearest'});
      }
      capture=e=>{
        const next=e.code;
        if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||!virtualKey(next)){
          prompt.textContent='Нужна одна клавиша без модификаторов. Esc отменяет назначение.';
          return;
        }
        if(next===old){finish();return;}
        capture=null;
        const other=controls.action(next);
        const label=commandNames.get(other)??('исходное действие '+caption(other));
        const text=caption(next,true)+' → '+commandNames.get(code)+' · '+caption(old,true)+' → '+label;
        kbd.textContent=caption(next,true);
        confirm(text,'Поменять',()=>finish(true,controls.swap(code,next)),()=>finish());
      };
    }
    query.oninput=refresh;section.onchange=refresh;
    refresh();
  }
  return {open,clean,get visible(){return desk.open;}};
}
