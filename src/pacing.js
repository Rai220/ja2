// The tactical clock advances at most once per 60 Hz interval on average,
// including on high-refresh displays. Menus keep their original timer.
export function createPacer(scope=globalThis){
  const now=()=>scope.performance.now();
  const slack=4; // Allow a refresh slightly before the deadline.
  let target=0,lastYield=0,wake;
  function reset(t=now()){target=lastYield=t;}

  function sleep(ms,deadline){
    return new Promise(resolve=>{
      // Windows can round even a zero-delay timer up by a full refresh.
      // Measure time since the actual wakeup to avoid yielding twice.
      function done(){wake=null;lastYield=now();resolve();}
      if(deadline!==undefined&&scope.requestAnimationFrame){
        let id=scope.requestAnimationFrame(frame);
        function frame(){
          if(now()+slack<deadline)id=scope.requestAnimationFrame(frame);
          else done();
        }
        wake=()=>{scope.cancelAnimationFrame(id);done();};
      }else{
        const id=scope.setTimeout(done,ms);
        wake=()=>{scope.clearTimeout(id);done();};
      }
    });
  }

  function pump(t,timer,tactical){
    if(timer){
      const period=1000/(tactical?60:36);
      const due=Math.min(target,t+period+slack);
      // Preserve the cadence across slightly late frames. Drop any backlog
      // after a long pause, a resource load or an expensive AI update.
      target=(tactical&&t-due<=period?due:Math.max(t,due))+period;
      if(due>t)return sleep(due-t,tactical?due:undefined);
    }
    if(t-lastYield>=13){
      if(scope.scheduler?.yield)return scope.scheduler.yield().then(()=>{lastYield=now();});
      return sleep(0);
    }
  }
  return {reset,pump,wake:()=>wake?.(),pause:()=>sleep(60000)};
}
