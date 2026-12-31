import {ansi,asString,hex} from './vm.js';
import {inCombatView} from './combat.js';

export function installWindows(m) {
  const {install:on,calls,alloc,release,resize,get,put,pw,str,write,log,host}=m;
  const wide=(p,n=-1)=>str(p,true,n);
  const cmd=0x5000,cmdW=0x6000;
  const exe='C:\\JA2\\ja2_7609ru+fix.exe';
  write(cmd,exe);write(cmdW,exe,true);
  const tls=[];
  const utc=(p,t)=>{
    const date=new Date(t);
    [date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDay(),date.getUTCDate(),
     date.getUTCHours(),date.getUTCMinutes(),date.getUTCSeconds(),date.getUTCMilliseconds()].forEach((x,i)=>pw(p+i*2,x));
    return 1;
  };
  const putTime=(p,t)=>m.view.setBigUint64(p,(BigInt(Math.floor(t))+11644473600000n)*10000n,true);
  m.putTime=putTime;
  calls({GetCurrentProcess:0,GetStdHandle:1},-1);
  calls({GetCurrentThread:0},-2);
  calls({GetCurrentThreadId:0,GetCurrentProcessId:0,HeapCreate:3,GetProcessHeap:0,HeapSetInformation:4,
    FreeEnvironmentStringsW:1,TlsFree:1,IsValidCodePage:1,SetHandleCount:1,FreeLibrary:1,
    InitializeCriticalSectionAndSpinCount:2,InitializeCriticalSection:1,EnterCriticalSection:1,LeaveCriticalSection:1,
    DeleteCriticalSection:1,TryEnterCriticalSection:1,SetThreadAffinityMask:2,SetEvent:1,
    SetStdHandle:2,FreeConsole:0,GlobalUnlock:1,SetEnvironmentVariableA:2,IsValidLocale:2,GetFileType:1});
  calls({IsProcessorFeaturePresent:1,IsDebuggerPresent:0,SetUnhandledExceptionFilter:1,
    UnhandledExceptionFilter:1,GetConsoleMode:2,GetConsoleCP:0,DuplicateHandle:7,CreateProcessA:10,
    CreatePipe:4,GetExitCodeProcess:2,FormatMessageA:7,EnumSystemLocalesA:2,WriteConsoleW:5},0);
  on('GetLastError',0,()=>m.lastError);on('SetLastError',1,x=>{m.lastError=x;});
  on('GetCommandLineA',0,cmd);on('GetCommandLineW',0,cmdW);
  on('GetEnvironmentStringsW',0,0x7000);
  on('GetStartupInfoW',1,p=>{m.mem.fill(0,p,p+68);put(p,68);});
  on('GetModuleHandleW',1,x=>!x?0x400000:0x38000000);
  for(const w of [false,true]){
    const a=w?'W':'A';
    on('GetModuleFileName'+a,3,(_,p,n)=>write(p,exe,w,n));
    on('LoadLibrary'+a,1,p=>{const name=str(p,w);if(m.verbose>1)log('load',name);return /^((kernel|user|advapi)32|winmm)(\.dll)?$/i.test(name)?0x38000000:0;});
    on('GetLocaleInfo'+a,4,(lc,id,p,n)=>{
      const vals={1:'0419',2:'Russian',3:'RUS',4:'русский',5:'7',6:'Russia',7:'RUS',8:'Россия',
        9:'0419',10:'7',11:'866',12:';',13:'0',14:',',15:' ',16:'3;0',17:'2',18:'1',19:'0123456789',20:'руб.',
        29:'.',30:':',31:'dd.MM.yyyy',32:'d MMMM yyyy',89:'ru',90:'RU',0x1001:'Russian',0x1002:'Russia',0x1004:'1251'};
      const v=vals[id&0xffff]||'';
      if(n&&p)write(p,v,w,n);return v.length+1;
    });
  }
  on('GetProcAddress',2,(lib,p)=>{
    const key=p<65536?'#'+p:str(p);
    if(m.verbose>1)log('proc',key);
    return m.services.get(key)??m.fail(127);
  });
  on('GetUserDefaultLCID',0,0x419);on('GetACP',0,1251);on('GetOEMCP',0,866);
  on('GetCPInfo',2,(cp,p)=>{m.mem.fill(0,p,p+20);put(p,cp===65001?4:1);pw(p+4,63);return 1;});
  on('LCMapStringW',6,(_,flags,p,n,q,k)=>{
    let s=wide(p,n|0);if(flags&0x100)s=s.toLowerCase();if(flags&0x200)s=s.toUpperCase();
    if(n===0xffffffff)s+='\0';
    if(q&&k)for(let i=0;i<Math.min(k,s.length);i++)pw(q+i*2,s.charCodeAt(i));
    return s.length;
  });
  on('CompareStringW',6,(_,flags,a,n,b,k)=>{
    let s=wide(a,n|0),t=wide(b,k|0);
    if(flags&1){s=s.toLowerCase();t=t.toLowerCase();}
    return s<t?1:s>t?3:2;
  });
  on('GetStringTypeW',4,(type,p,n,q)=>{
    let s=wide(p,n|0);if(n===0xffffffff)s+='\0';
    for(let i=0;i<s.length;i++){
      const c=s[i],v=s.charCodeAt(i),alpha=/\p{L}/u.test(c);
      const f=(alpha?256+(c===c.toUpperCase()?1:2):0)|(/[0-9]/.test(c)?4:0)|(/\s/.test(c)?8:0)|
        (v<32||v===127?32:0)|(/[ \t]/.test(c)?64:0)|(/[A-Fa-f0-9]/.test(c)?128:0);
      pw(q+i*2,f||16);
    }return 1;
  });
  on('MultiByteToWideChar',6,(cp,flags,p,n,q,k)=>{
    const end=n===0xffffffff?m.mem.indexOf(0,p)+1:p+n;
    const b=m.mem.subarray(p,end);
    const s=cp===65001?new TextDecoder().decode(b):asString(b);
    if(k&&q){
      if(k<s.length)return m.fail(122);
      for(let i=0;i<s.length;i++)pw(q+i*2,s.charCodeAt(i));
    }
    return s.length;
  });
  on('WideCharToMultiByte',8,(cp,flags,p,n,q,k,def,used)=>{
    const s=wide(p,n|0)+(n===0xffffffff?'\0':'');
    const b=cp===65001?new TextEncoder().encode(s):ansi(s);
    if(k&&q){if(k<b.length)return m.fail(122);m.mem.set(b,q);}
    if(used)put(used,0);
    return b.length;
  });
  on('lstrlenW',1,p=>wide(p).length);
  on('HeapAlloc',3,(_,f,n)=>alloc(n,!!(f&8)));
  on('HeapReAlloc',4,(_,f,p,n)=>resize(p,n,!!(f&8)));
  on('HeapFree',3,(_,f,p)=>{release(p);return 1;});
  on('HeapSize',3,(_,f,p)=>m.blocks.get(p)??-1);
  on('GlobalAlloc',2,(f,n)=>alloc(n));on('LocalFree',1,p=>{release(p);return 0;});
  calls({GlobalLock:1,EncodePointer:1,DecodePointer:1},p=>p);
  on('TlsAlloc',0,()=>tls.push(0)-1);on('TlsSetValue',2,(i,v)=>{if(i>=1088)return m.fail(87);tls[i]=v;put(0xb200+4*i,v);return 1;});
  on('TlsGetValue',1,i=>{m.lastError=0;return tls[i]||0;});
  on('InterlockedExchange',2,(p,v)=>{let old=get(p);put(p,v);return old;});
  on('InterlockedCompareExchange',3,(p,v,test)=>{let old=get(p);if(old===test)put(p,v);return old;});
  on('InterlockedIncrement',1,p=>{const v=get(p)+1;put(p,v);return v;});
  on('InterlockedDecrement',1,p=>{const v=get(p)-1;put(p,v);return v;});
  on('GetSystemTimeAsFileTime',1,p=>putTime(p,Date.now()));
  on('FileTimeToSystemTime',2,(p,q)=>utc(q,Number(m.view.getBigUint64(p,true)/10000n)-11644473600000));
  on('SystemTimeToTzSpecificLocalTime',3,(zone,p,q)=>{
    const t=Date.UTC(m.word(p),m.word(p+2)-1,m.word(p+6),m.word(p+8),m.word(p+10),m.word(p+12),m.word(p+14));
    const offset=zone?get(zone)|0:new Date(t).getTimezoneOffset();
    return utc(q,t-offset*60000);
  });
  on('GetTimeZoneInformation',1,p=>{
    m.mem.fill(0,p,p+172);
    put(p,new Date().getTimezoneOffset());
    return 0;
  });
  on('GetDateFormatA',6,(_,f,t,fmt,p,n)=>write(p,new Date().toLocaleDateString('ru-RU'),false,n)+1);
  on('GetTimeFormatA',6,(_,f,t,fmt,p,n)=>write(p,new Date().toLocaleTimeString('ru-RU'),false,n)+1);
  on('GetProcessAffinityMask',3,(_,p,q)=>{put(p,1);put(q,1);return 1;});
  on('GlobalMemoryStatus',1,p=>{[32,30,0x40000000,0x30000000,0x40000000,0x30000000,0x7fffffff,0x60000000].forEach((v,i)=>put(p+4*i,v));return 1;});
  on('GetTickCount',0,()=>m.now());
  on('QueryPerformanceCounter',1,p=>{m.view.setBigUint64(p,BigInt(Math.floor(m.now()*1000)),true);return 1;});
  on('QueryPerformanceFrequency',1,p=>{put(p,1000000);put(p+4,0);return 1;});
  on('OutputDebugStringA',1,p=>{if(m.verbose)log('debug',str(p));});
  on('RaiseException',4,(code,flags,n,p)=>{throw Error('Исключение '+hex(code)+' '+Array.from({length:n},(_,i)=>hex(get(p+i*4))).join(' '));});
  calls({TerminateProcess:2,ExitProcess:1,ExitThread:1},x=>{log('exit',x);m.stop=true;host.exit?.(x);});
  on('CreateEventA',4,()=>0x900);
  on('CreateThread',6,(a,b,pc,arg,flags,out)=>{log('thread',hex(pc),hex(arg));if(out)put(out,2);return 0x901;});
  calls({WaitForSingleObject:2,WaitForMultipleObjects:4,WaitForMultipleObjectsEx:5},0);
  on('Sleep',1,n=>{m.yield=true;});
  on('#115',2,(v,p)=>{m.mem.fill(0,p,p+400);pw(p,v);pw(p+2,v);return 0;});
  on('#116',0,0);on('#57',2,()=>-1);
  m.tls=tls;
  installUI(m);
}
function installUI(m){
  const {install:on,calls,host,log,put,str,get}=m;
  const hooks={},timers=new Map(),events=[[1,0,0],[3,0,0],[28,1,0],[7,0,0]];
  const hwnd=0x401;let wnd=0;
  let start=performance.now();
  m.now=()=>100000+performance.now()-start;
  m.delayClock=ms=>{start+=Math.max(0,ms);};
  m.cursor=[320,240];m.keys=new Set();m.events=events;m.timers=timers;m.hooks=hooks;
  m.width=host.width||800;m.height=host.height||600;
  calls({GetDC:1,ReleaseDC:2,DeleteObject:1,SelectObject:2,SetTextAlign:2,SetBkColor:2,SetBkMode:2,SetTextColor:2,
    CreateFontIndirectA:1,SetFocus:1,UpdateWindow:1,SetCursor:1,AdjustWindowRectEx:3,LoadIconA:2,SetWindowPos:7,
    IsWindowVisible:1,SetForegroundWindow:1,ShowWindow:2,ClientToScreen:2,ScreenToClient:2,ClipCursor:1,UnhookWindowsHookEx:1,
    RegisterWindowMessageA:1,GetWindowThreadProcessId:2});
  calls({FindWindowExA:4,DefWindowProcA:4,CallNextHookEx:4,CloseClipboard:0,EmptyClipboard:0,OpenClipboard:1,SetClipboardData:2,
    GetClipboardData:1,IsClipboardFormatAvailable:1,TranslateMessage:1,timeBeginPeriod:1,timeEndPeriod:1},0);
  m.winState=()=>({tls:m.tls,wnd,hooks,timers:[...timers],cursor:m.cursor,now:m.now(),width:m.width,height:m.height,events,messages:m.messages});
  m.restoreWin=s=>{
    m.tls.splice(0,m.tls.length,...s.tls);
    m.tls.forEach((v,i)=>put(0xb200+4*i,v));wnd=s.wnd;Object.assign(hooks,s.hooks);if(s.events.length||s.messages)events.splice(0,events.length,...s.events);
    m.messages=s.messages||0;
    start=performance.now()-s.now+100000;
    for(const [key,v] of s.timers)timers.set(key,v);
    m.cursor=s.cursor;m.width=s.width;m.height=s.height;
  };
  on('GetKeyboardLayout',1,0x4090409);
  for(const w of [false,true])on('MessageBox'+(w?'W':'A'),4,(_,p,q,f)=>{
    const msg=str(p,w);log('message',str(q,w),msg);host.message?.(msg);
    return f&4?6:1;
  });
  on('RegisterClassA',1,p=>{wnd=get(p+4);log('wnd',hex(wnd));return 1;});
  on('CreateWindowExA',12,(ex,cls,name,style,x,y,w,h)=>{log('window',str(name),w,h);return hwnd;});
  on('EnumDisplaySettingsA',3,(_,n,p)=>{
    const modes=[[m.width,m.height],[640,480],[800,600],[1024,768],[1280,720],[1920,1080]];
    if(n===0xffffffff)n=0;
    if(n>=modes.length)return 0;
    put(p+104,32);put(p+108,modes[n][0]);put(p+112,modes[n][1]);put(p+120,60);return 1;
  });
  function rect(p){put(p,0);put(p+4,0);put(p+8,m.width);put(p+12,m.height);return 1;}
  on('GetClientRect',2,(_,p)=>rect(p));on('GetClipCursor',1,rect);
  on('OffsetRect',3,(p,x,y)=>{for(let i=0;i<16;i+=4)put(p+i,get(p+i)+(i&4?y:x));return 1;});
  on('SetCursorPos',2,(x,y)=>{m.cursor=[x|0,y|0];return 1;});
  on('GetCursorPos',1,p=>{put(p,m.cursor[0]);put(p+4,m.cursor[1]);return 1;});
  on('GetAsyncKeyState',1,k=>m.keys.has(k)?0x8000:0);
  on('SetWindowsHookExA',4,(kind,fn)=>{hooks[kind]=fn;log('hook',kind,hex(fn));return 100+kind;});
  on('timeGetDevCaps',2,p=>{put(p,1);put(p+4,1000);return 0;});
  on('timeSetEvent',5,(delay,res,fn,data,flags)=>{log('mmTimer',delay,hex(fn),data,flags);timers.set(42,{delay,fn,data,flags,at:m.now()});return 42;});
  on('SetTimer',4,(h,id,delay,fn)=>{id||=1;log('timer',id,delay,hex(fn));timers.set(id,{delay,fn,at:m.now()});return id;});
  on('timeKillEvent',1,id=>{timers.delete(id);return 0;});on('KillTimer',2,(_,id)=>+timers.delete(id));
  on('PostQuitMessage',1,()=>{events.push([18,0,0]);});
  function peek(p,h,min,max,remove){
    m.yield=true;
    if(!events.length)return 0;
    const [msg,a,b]=remove?events.shift():events[0];
    [hwnd,msg,a,b,m.now(),...m.cursor].forEach((v,i)=>put(p+4*i,v));
    return 1;
  }
  // Some transitions poll their clock while flipping the front buffer,
  // without returning to GetMessage. Keep the multimedia timer running.
  const maxTicks=8;
  m.videoTick=()=>{
    const mm=timers.get(42),time=m.now();
    if(!mm?.fn||time-mm.at<mm.delay)return;
    // A tactical frame can present between two WM_TIMER messages. Charge
    // this callback once and leave the rest for the next dispatch.
    mm.at=inCombatView(m)?Math.max(mm.at+mm.delay,time-(maxTicks-1)*mm.delay):time;
    put(0x3a6c604,time-get(0x3a6c608));
    m.pending.push(()=>{
      const regs=['EAX','ECX','EDX','EFLAGS'],saved=regs.map(m.reg);
      m.invoke(mm.fn,[42,0,mm.data,0,0],()=>regs.forEach((r,i)=>m.set(r,saved[i])));
    });
  };
  on('PeekMessageA',5,peek);
  m.mouse=(msg,x,y,data=0)=>{
    m.cursor=[x,y];
    if(msg===0x200&&events.at(-1)?.[0]===msg)events.pop();
    events.push([msg,data,(x&65535)|(y<<16)]);
  };
  m.key=(key,down,scan=0)=>{
    if(down)m.keys.add(key);else m.keys.delete(key);
    events.push([down?256:257,key,1|(scan<<16)|(down?0:0xc0000000)]);
  };
  on('GetMessageA',4,(p,h,a,b)=>{
    m.messages=(m.messages||0)+1;
    // The dedicated worker supplies WM_TIMER instead of a second guest CPU.
    m.mem[0xf96ef65]=0;
    if(!events.length){
      if(m.messages<10)log('active',m.mem[0x3a14cf5],m.mem[0x3a14cf4]);
      events.push([0x113,0,0]);
    }
    put(0x3a6c604,m.now()-get(0x3a6c608));
    peek(p,h,a,b,1);
    return get(p+4)===18?0:1;
  });
  on('DispatchMessageA',1,p=>{
    const msg=get(p+4);
    const dispatch=()=>m.invoke(wnd,[hwnd,msg,get(p+8),get(p+12)]);
    const mm=timers.get(42);
    if(wnd)m.pending.push(()=>{
      if(msg>=0x200&&msg<=0x20e&&hooks[7]){
        const arg=0xb000,coords=get(p+12);
        put(arg,coords&65535);put(arg+4,coords>>>16);put(arg+8,hwnd);put(arg+12,1);put(arg+16,0);put(arg+20,get(p+8));
        return m.invoke(hooks[7],[0,msg,arg]);
      }
      if(msg!==0x113||!mm?.fn)return dispatch();
      const time=m.now(),tactical=inCombatView(m);
      const due=Math.floor((time-mm.at)/mm.delay);
      // Keep sub-tick time across tactical frames. A fast refresh (or a
      // recent present) can leave no ticks due. Drop long stalls as before.
      const ticks=Math.min(maxTicks,Math.max(tactical?0:1,due));
      mm.at=tactical&&due<=maxTicks?mm.at+ticks*mm.delay:time;
      let left=ticks;
      function advance(){
        if(left-->0)m.invoke(mm.fn,[42,0,mm.data,0,0],advance);
        else dispatch();
      }
      advance();
    });
    return 0;
  });
}
