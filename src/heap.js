// JA2 allocates many temporary buffers while loading a map or a save.
// Keep exact size classes for the hot path, and split larger reusable gaps
// before extending the heap. All guest addresses remain stable.
export function createHeap(base,limit,memory){
  const blocks=new Map(),free=new Map();
  let brk=base,peak=base;
  const sizes=[];
  function lowerBound(n){
    let l=0,r=sizes.length;
    while(l<r){
      const mid=(l+r)>>>1;
      if(sizes[mid]<n)l=mid+1;else r=mid;
    }
    return l;
  }
  function add(p,n){
    if(!n)return;
    if(!free.has(n))free.set(n,[]);
    const list=free.get(n);
    if(!list.length)sizes.splice(lowerBound(n),0,n);
    list.push(p);
  }
  function take(size){
    const exact=free.get(size);
    if(exact?.length>1)return exact.pop();
    if(!sizes.length||size>sizes[sizes.length-1])return;
    const at=lowerBound(size),best=sizes[at],list=free.get(best);
    const p=list.pop();
    if(!list.length)sizes.splice(at,1);
    add(p+size,best-size);
    return p;
  }
  function rebuild(end=brk){
    free.clear();sizes.length=0;
    let last=base;
    for(const p of [...blocks.keys()].sort((a,b)=>a-b)){
      const n=blocks.get(p);
      if(p<last||!n||p+n>end)throw Error('Неверная область памяти в сохранении');
      add(last,p-last);last=p+n;
    }
    peak=Math.max(peak,end);brk=last;
  }
  function alloc(n,zero=true){
    if(n>limit-base||n<0||!Number.isInteger(n))throw Error('Запрос памяти '+n);
    const unit=n<256?16:1<<Math.max(4,Math.floor(Math.log2(n))-4);
    const size=Math.max(16,Math.ceil(n/unit)*unit);
    let p=take(size);
    if(!p&&brk+size>limit){
      rebuild();p=take(size);
      if(!p&&brk+size>limit)throw Error('Недостаточно памяти игры');
    }
    if(!p){p=brk;brk+=size;}
    if(zero&&p<peak)memory().fill(0,p,p+size);
    peak=Math.max(peak,brk);blocks.set(p,size);
    return p;
  }
  function release(p){
    const size=blocks.get(p);if(!size)return;
    blocks.delete(p);add(p,size);
  }
  function resize(p,n,zero){
    const old=blocks.get(p)??0;
    if(old>=n&&n)return p;
    const a=alloc(n,zero);
    if(old){memory().copyWithin(a,p,p+Math.min(old,n));release(p);}
    return a;
  }
  return {alloc,release,resize,blocks,rebuild,get end(){return brk;}};
}
