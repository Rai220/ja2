// Bind physical keys, independent of the active Russian/English layout.
// Each physical key drives a single JA2 key. Exchanging bindings keeps
// displaced game commands reachable, including ones outside this list.
const special={
  Backquote:[192,'Ё'],Slash:[191,'/'],Comma:[188,','],Period:[190,'.'],Equal:[187,'='],
  Semicolon:[186,';'],Quote:[222,"'"],Minus:[189,'−'],Backslash:[220,'\\'],
  BracketLeft:[219,'['],BracketRight:[221,']'],
  ArrowLeft:[37,'←'],ArrowUp:[38,'↑'],ArrowRight:[39,'→'],ArrowDown:[40,'↓'],
  Space:[32,'Пробел'],Enter:[13,'Enter'],Tab:[9,'Tab'],Backspace:[8,'Backspace'],
  PageUp:[33,'PgUp'],PageDown:[34,'PgDn'],Insert:[45,'Ins'],Delete:[46,'Del'],
  Home:[36,'Home'],End:[35,'End']
};
const letters='QWERTYUIOPASDFGHJKLZXCVBNM',ru='ЙЦУКЕНГШЩЗФЫВАПРОЛДЯЧСМИТЬ';
export const functionRow=[...Array.from('1234567890',d=>'Digit'+d),'Minus','Equal'];
for(const c of letters)special['Key'+c]=[c.charCodeAt(0),c];
for(let i=0;i<10;i++){
  special['Digit'+i]=[48+i,String(i)];
  special['F'+(i+1)]=[112+i,'F'+(i+1)];
}
export const virtualKey=code=>Object.hasOwn(special,code)?special[code][0]:0;
export function caption(code,both=false){
  const label=special[code]?.[1]??code;
  const i=letters.indexOf(label);
  return both&&i>=0?label+' / '+ru[i]:label;
}
export const commands=[
  ['Движение',[
    ['KeyR','Бежать'],['KeyS','Встать'],['KeyC','Присесть'],['KeyP','Лечь'],
    ['KeyZ','Скрытность'],['KeyJ','Залезть на крышу или спуститься'],
    ['KeyL','Повернуться'],['PageUp','Подняться выше'],['PageDown','Опуститься ниже']
  ]],
  ['Бой',[
    ['KeyD','Завершить ход'],['KeyE','Следующий видимый противник'],
    ['Enter','Следующий известный противник'],['KeyB','Режим огня'],['Period','Сменить прицел'],
    ['KeyF','Информация о клетке'],['Delete','Показать укрытия'],['End','Зона видимости'],
    ['KeyU','Сменить режим курсора']
  ]],
  ['Отряд и карта',[
    ['Backquote','Инвентарь бойца'],['Space','Следующий боец или отряд'],['Equal','Выбрать всех'],
    ['Slash','Центрировать на бойце'],['KeyM','Карта'],['Insert','Обзор сектора'],
    ['KeyT','Кроны деревьев'],['Tab','Уровень обзора'],
    ['ArrowUp','Камера вверх'],['ArrowDown','Камера вниз'],['ArrowLeft','Камера влево'],['ArrowRight','Камера вправо']
  ]],
  ['Выбор бойца',Array.from({length:10},(_,i)=>['F'+(i+1),'Боец '+(i+1)])],
  ['Выбор отряда',Array.from({length:10},(_,i)=>['Digit'+(i+1)%10,'Отряд '+(i+1)])]
];
export const commandNames=new Map(commands.flatMap(([,list])=>list));
const storageKey='ja2-7609-controls-1';
export function controls(storage=()=>localStorage){
  const bound=new Map();
  try{
    const pairs=new Map(JSON.parse(storage().getItem(storageKey)||'[]'));
    if([...pairs].every(([physical,target])=>virtualKey(physical)&&pairs.has(target))&&
        new Set(pairs.values()).size===pairs.size){
      for(const [k,v] of pairs)bound.set(k,v);
    }
  }catch{} // Storage can be unavailable in a private session.
  const action=code=>bound.get(code)??code;
  function physical(code){
    for(const [k,v] of bound)if(v===code)return k;
    return code;
  }
  function persist(){
    try{
      if(bound.size)storage().setItem(storageKey,JSON.stringify([...bound]));
      else storage().removeItem(storageKey);
      return true;
    }catch{return false;}
  }
  function swap(target,key){
    if(!virtualKey(target)||!virtualKey(key))return false;
    const old=physical(target),other=action(key);
    for(const [k,v] of [[key,target],[old,other]]){
      if(k===v)bound.delete(k);
      else bound.set(k,v);
    }
    return persist();
  }
  return {action,physical,swap,reset(){bound.clear();return persist();},
    get changed(){return bound.size>0;}};
}
