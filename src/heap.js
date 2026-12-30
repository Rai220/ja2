// A sector has over half a million live allocations. While the AI plans
// moves, repeatedly deleting and reinserting short-lived blocks in one
// Map forces a rehash of that entire set. Keep one size per aligned block
// start, allocating a page of metadata only for populated 64 KiB ranges.
// Iteration is already in address order for snapshots and gap rebuilding.
function blockSizes(base,limit){
  const pages=[];
  let count=0;
  return {
    get size(){return count;},
    clear(){pages.length=0;count=0;},
    get(p){
      if(p&15)return;
      return pages[p>>>16]?.[(p&65535)>>>4]||undefined;
    },
    set(p,n){
      if(p<base||p+n>limit||!n||((p|n)&15))throw Error('Неверный блок памяти');
      const page=pages[p>>>16]??=new Uint32Array(4096),i=(p&65535)>>>4;
      if(!page[i])count++;
      page[i]=n;
    },
    delete(p){
      const page=pages[p>>>16],i=(p&65535)>>>4;
      if(!(p&15)&&page?.[i]){page[i]=0;count--;}
    },
    *[Symbol.iterator](){
      for(let j=base>>>16;j<pages.length;j++){
        const page=pages[j];if(!page)continue;
        for(let i=0;i<page.length;i++)if(page[i])yield [j*65536+i*16,page[i]];
      }
    }
  };
}

// JA2 allocates many temporary buffers while loading a map or a save.
// Keep exact size classes for the hot path, and split larger reusable gaps
// before extending the heap. All guest addresses remain stable.
export function createHeap(base,limit,memory){
  const blocks=blockSizes(base,limit),free=new Map();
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
    for(const [p,n] of blocks){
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
