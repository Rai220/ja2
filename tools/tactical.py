"""Build the optional 7609ru+fix tactical module from the local executable.

Run python tools/tactical.py before node tools/pack.mjs --quick. The
translator handles hot integer routines and balanced x87 expressions.
Unsupported paths resume on the original CPU. The compiled code and entry
tables are private game data and are encrypted by the release builder.
Requires Python 3, Capstone 5, pefile and Zig 0.14 (or ZIG=path to zig).
"""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import hashlib
import os
from pathlib import Path
import re
import struct
import subprocess

import capstone
import pefile
from hot import roots

work = Path('_work/tactical')
work.mkdir(exist_ok=True)
zig = os.getenv('ZIG', 'zig')
raw = Path('_work/app/ja2_7609ru+fix.exe').read_bytes()
if hashlib.sha256(raw).hexdigest() != 'ba3ab5f2b6a403832fa6a9de343fb773c8aed7a8cc66a69456dfa550c17f34b0':
    raise SystemExit('Different executable')
pe = pefile.PE(data=raw, fast_load=True)
pe.parse_data_directories(directories=[1])
imports = {i.address: i.name.decode() for dll in pe.DIRECTORY_ENTRY_IMPORT for i in dll.imports if i.name}
code = pe.sections[0].get_data()
start = 0x401000
decode = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_32)
listing = {}


class Unsupported(Exception):
    pass


def instruction(pc):
    if pc not in listing:
        i = pc-start
        if not 0 <= i < len(code):
            raise Unsupported('outside .text')
        for a, n, op, args in decode.disasm_lite(code[i:i+200], pc):
            if a in listing:
                break
            if op in ('repz ret', 'rep ret'):
                op = 'ret'
            if op.startswith('lock '):
                op = op[5:]
            listing[a] = (n, op, args)
            if op in ('ret', 'int3', 'jmp'):
                break
    if pc not in listing:
        raise Unsupported('decode')
    return listing[pc]


def constant(arg):
    return int(arg, 16) if arg.startswith('0x') else None


# Entries that belong to the VM's scheduler, media, native save and XML
# hooks must always take their normal path through the host.
exclude = {0x521a80, 0x408e90, 0x8a01e2, 0x891900, 0x892120}
# x87 helpers that consume values already on the interpreter's FPU stack.
# Keeping each chain together avoids a boundary crossing at every conversion.
exclude.update({0x8925b0,0x8925cc,0x8925e6,0x899900,0x897930,0x89794d,0x8aad68,
                0x8979fa,0x8aafe3,0x8aaf21,0x8aab30,0x8aab17})
ftol = {0x8925b0,0x8925cc,0x8925e6,0x899900}
special = {0x521cbd, 0x42f4ab, 0x68e850, 0x68ea37, 0x46147a, 0x464bd4}
conditions = {
    'e':'z', 'ne':'!z', 'a':'!(c|z)', 'ae':'!c', 'b':'c', 'be':'c|z',
    'ge':'!(sg^o)', 'g':'!((sg^o)|z)', 'l':'sg^o', 'le':'(sg^o)|z',
    's':'sg', 'ns':'!sg', 'o':'o', 'no':'!o', 'p':'parity(p)', 'np':'!parity(p)'
}
registers = 'eax ecx edx ebx esp ebp esi edi'.split()
parts = {r: ('e'+r, 0, 16) for r in 'ax bx cx dx sp bp si di'.split()}
for k in 'abcd':
    parts[k+'l'], parts[k+'h'] = ('e'+k+'x', 0, 8), ('e'+k+'x', 8, 8)


class Function:
    def __init__(self, address):
        self.address = address
        self.code, self.calls, self.tables = {}, {}, {}
        todo = [address]
        while todo:
            pc = todo.pop()
            while pc not in self.code:
                n, op, arg = instruction(pc)
                if pc in special or pc in exclude or len(self.code) > 8000:
                    raise Unsupported('VM control')
                if op in ('fld','fild','fld1','fldz'):
                    try:
                        group = numeric(pc)
                    except Unsupported:
                        group = None
                    if group:
                        text,targets = group
                        self.code[pc] = (0,'numeric',text)
                        todo.extend(targets)
                        break
                # ThrowException has no fallthrough. The next bytes may
                # already belong to a jump table, not executable code.
                if op.startswith('f') or op in ('wait', 'int3', 'std') or (op=='call' and arg=='0x891ce1'):
                    if pc == address:
                        raise Unsupported(op)
                    self.code[pc] = (n, 'resume', arg)
                    break
                self.code[pc] = (n, op, arg)
                if op == 'ret':
                    break
                if op == 'jmp':
                    target = constant(arg)
                    if target:
                        if target == address or target not in roots | exclude:
                            todo.append(target)
                    elif m := re.fullmatch(r'dword ptr \[(e\w\w)(\*4)? \+ (0x\w+)\]', arg):
                        table = int(m[3], 16)
                        targets = []
                        while start <= table < start+len(code)-3 and table < min((x for x in targets if x > table), default=0xffffffff):
                            addr, = struct.unpack_from('<I', code, table-start)
                            if not start <= addr < start+len(code):
                                break
                            targets.append(addr)
                            table += 4
                        if targets:
                            self.tables[pc] = targets
                            todo.extend(targets)
                    break
                if op.startswith('j'):
                    if op[1:] not in conditions or not constant(arg):
                        raise Unsupported(op)
                    todo.append(constant(arg))
                pc += n
                if op == 'call':
                    self.calls[pc] = arg

    def expanded(self, pc):
        item = self.code.get(pc)
        return instruction(pc) if item is None or item[1]=='numeric' else item

    def successors(self, pc):
        # Follow the original instructions inside folded expressions for
        # flag analysis, including integer tests interleaved with x87 ops.
        n, op, arg = self.expanded(pc)
        if op in ('ret','resume'):
            return []
        if op == 'jmp':
            if constant(arg) in ftol or (pc in self.code and constant(arg) not in self.code and pc not in self.tables):
                return []
            return self.tables.get(pc,[constant(arg)] if constant(arg) else [])
        return [pc+n, constant(arg)] if op.startswith('j') else [pc+n]


@lru_cache(None)
def width(x):
    if x in registers:
        return 32
    if x in parts:
        return parts[x][2]
    for prefix, bits in [('dword ptr', 32), ('byte ptr', 8), ('word ptr', 16)]:
        if x.startswith(prefix):
            return bits
    raise Unsupported('operand '+x)


@lru_cache(None)
def addr(x):
    match = re.fullmatch(r'(?:\w+ ptr )?(?:[a-z]s:)?\[(.*)\]', x)
    if not match:
        raise Unsupported('address '+x)
    terms = match[1]
    if not re.fullmatch(r'(?:e[abcdis][xpi]|0x[0-9a-f]+|\d+|[- +*])+', terms):
        raise Unsupported('address '+x)
    # All segment bases in the guest are zero. Add the memory mapping
    # after computing the 32-bit effective address (also handles LEA).
    return '('+re.sub(r'\b(?:0x[0-9a-f]+|\d+)\b', lambda m:m[0]+'u', terms)+')'


def read(x, bits=32):
    if x in registers:
        return x
    if x in parts:
        r, shift, n = parts[x]
        return f'((u{n})({r}>>{shift}))'
    if '[' in x:
        return f'R{width(x)}({addr(x)})'
    if re.fullmatch(r'-?(0x[0-9a-f]+|\d+)', x):
        return f'{int(x,0) & ((1<<bits)-1)}u'
    raise Unsupported('read '+x)


def store(x, value):
    if x in registers:
        return f'{x}={value};'
    if x in parts:
        r, shift, bits = parts[x]
        mask = 0xffffffff ^ (((1<<bits)-1)<<shift)
        return f'{r}=({r}&{mask}u)|((u32)(u{bits})({value})<<{shift});'
    if '[' in x:
        return f'{read(x)}={value};'
    raise Unsupported('write '+x)

def flags(op):
    if op in ('inc','dec'):
        return 'zsop', ''
    if op in ('clc','stc'):
        return 'c', ''
    if op in ('rcr','rcl','ror','rol'):
        return 'co', 'c' if op in ('rcr','rcl') else ''
    if op in ('mul','imul'):
        return 'co', ''
    if op in ('add','sub','cmp','adc','sbb','neg','test','xor','and','or','shl','shr','sar','shld','shrd','repne scasb','repe cmpsb'):
        return 'czsop', 'c' if op in ('adc','sbb') else ''
    for prefix in ('j', 'set', 'cmov'):
        if op.startswith(prefix) and op[len(prefix):] in conditions:
            return '', ''.join(c for c in 'czsop' if c in conditions[op[len(prefix):]])
    return '', ''


def check_flags(f):
    # Reject branches depending on undefined flags or flags from a caller.
    seen, todo = {}, [(f.address, set())]
    while todo:
        pc, valid = todo.pop()
        if pc in seen:
            if valid >= seen[pc]:
                continue
            valid = valid & seen[pc]
        seen[pc] = valid
        _, op, arg = f.expanded(pc)
        written, need = flags(op)
        if set(need)-valid:
            raise Unsupported('flags before '+op)
        after = valid | set(written)
        if op in ('call','div','idiv'):
            after = set()
        if op in ('mul','imul'):
            after = set('co')
        for q in f.successors(pc):
            todo.append((q,after))


def decode_functions():
    functions, rejected = {}, {}
    for entry in sorted(roots-exclude):
        try:
            f = Function(entry)
            check_flags(f)
            functions[entry] = f
        except Unsupported as exc:
            rejected[entry] = str(exc)
    return functions,rejected


def inline_call(target):
    match = re.fullmatch(r'dword ptr \[(0x\w+)\]', target)
    if not match:
        return None
    name = imports.get(int(match[1],16))
    # Same single-threaded TLS, last-error and heap as the Win32 adapter.
    if name in ('EnterCriticalSection','LeaveCriticalSection','InitializeCriticalSection','DeleteCriticalSection'):
        return 'eax=1;esp+=4;'
    if name in ('EncodePointer','DecodePointer'):
        return 'eax=R32(esp);esp+=4;'
    return {
        'GetLastError':'eax=R32(0xb100);',
        'SetLastError':'eax=R32(esp);R32(0xb100)=eax;esp+=4;',
        'TlsGetValue':'eax=R32(0xb200+4*R32(esp));R32(0xb100)=0;esp+=4;',
        'HeapAlloc':'eax=allocate(R32(esp+8),R32(esp+4)&8);esp+=12;',
        'HeapFree':'release(R32(esp+8));eax=1;esp+=12;'
    }.get(name)


def integer(op, arg):
    args = arg.split(', ')
    x, y = (args+[''])[:2]
    if op in ('cld','nop'):
        return ''
    if op == 'mov':
        if x.startswith('xmm'):
            raise Unsupported('SSE')
        return store(x, read(y,width(x)))
    if op == 'lea':
        return store(x, addr(y))
    if op == 'movzx':
        return store(x,read(y))
    if op == 'movsx':
        return store(x, f'(u32)(i32)(i{width(y)}){read(y)}')
    if op == 'xchg' and '[' not in arg:
        return 'a='+read(x)+';'+store(x,read(y))+store(y,'a')
    if op == 'push':
        if x in parts or x.startswith('word ptr'):
            raise Unsupported('push16')
        return f'a={read(x)};esp-=4;R32(esp)=a;'
    if op == 'pop' and x not in parts:
        return 'a=R32(esp);esp+=4;'+store(x,'a')
    if op == 'leave':
        return 'esp=ebp;ebp=R32(esp);esp+=4;'
    if op == 'clc':
        return 'c=0;'
    if op == 'stc':
        return 'c=1;'
    if op == 'cdq':
        return 'edx=(u32)((i32)eax>>31);'
    if op == 'cwde':
        return 'eax=(u32)(i32)(i16)eax;'
    if op == 'cbw':
        return store('ax','(i8)eax')
    if op == 'not':
        return store(x, '~'+read(x))
    if op.startswith('set') and op[3:] in conditions:
        return store(x,conditions[op[3:]])
    if op.startswith('cmov') and op[4:] in conditions:
        return 'if('+conditions[op[4:]]+')'+store(x,read(y))
    if op == 'repne scasb':
        return 'while(ecx){a=eax&255;b=R8(edi);edi++;ecx--;SUB(8,a,b);if(z)break;}'
    if op == 'repe cmpsb':
        return 'while(ecx){a=R8(esi);b=R8(edi);esi++;edi++;ecx--;SUB(8,a,b);if(!z)break;}'
    if match := re.fullmatch(r'(rep )?(movs|stos)([bwd])', op):
        n = {'b':1, 'w':2, 'd':4}[match[3]]
        if 'xmm' in arg:
            raise Unsupported('SSE')
        count = 'ecx' if match[1] else '1'
        mov = match[2]=='movs'
        ptr = 'esi' if mov else 'eax'
        return (f'{match[2]}{n}(base,edi,{ptr},{count});edi+={count}*{n};'
                +(f'esi+={count}*{n};' if mov else '')+('ecx=0;' if match[1] else ''))
    n = width(x)
    top = n-1
    if op in ('add','sub','cmp','neg','inc','dec','sbb','adc'):
        a,b = ('0',read(x)) if op == 'neg' else (read(x),'1' if op in ('inc','dec') else read(y,n))
        word = {'sub':'SUB','cmp':'SUB','neg':'SUB','add':'ADD','inc':'INC','dec':'DEC','adc':'ADC','sbb':'SBB'}[op]
        return f'a={a};b={b};{word}({n},a,b);'+('' if op=='cmp' else store(x,'r'))
    if op in ('and','or','xor','test'):
        sign = {'and':'&','test':'&','or':'|','xor':'^'}[op]
        return f'r=(u32){read(x)}{sign}{read(y,n)};c=o=0;SZP({n});'+('' if op=='test' else store(x,'r'))
    if op in ('shl','shr','sar','shrd','shld'):
        shift = read(args[-1])
        if op in ('shrd','shld') and n!=32:
            raise Unsupported(op)
        if op.startswith('shr'):
            value = 'a>>b' + (f'|((u32){read(y)}<<(32-b))' if op=='shrd' else '')
        elif op.startswith('shl'):
            value = 'a<<b' + (f'|((u32){read(y)}>>(32-b))' if op=='shld' else '')
        else:
            value = f'(i{n})a>>b'
        carry = f'b<={n}?(a>>({n}-b))&1:0' if op.startswith('shl') else 'a>>(b-1)&1'
        return (f'a={read(x)};b={shift}&31;if(b){{r=(u{n})({value});c={carry};o=(a^r)>>{top};SZP({n});'
                +store(x,'r')+'}')
    if op in ('rcr','rcl') and y=='1':
        if op=='rcr':
            code = f'r=(a>>1)|(c<<{top});c=a&1;o=(a^r)>>{top};'
        else:
            code = f'r=(u{n})((a<<1)|c);c=a>>{top};o=c^(r>>{top});'
        return f'a={read(x)};'+code+store(x,'r')
    if op in ('mul','imul'):
        signed = op=='imul'
        typ = 'i' if signed else 'u'
        cast = f'({typ}64)({typ}{n})'
        a,b = ('eax',read(x)) if len(args)==1 else (read(args[-2]),read(args[-1],n))
        code = f'wide=(u64)({cast}{a}*{cast}{b});c=o=wide!=(u64)({typ}{n})wide;'
        if n==8:
            return code+store('ax','wide')
        if len(args)>1:
            return code+store(x,'wide')
        return code+store('eax' if n==32 else 'ax','wide')+store('edx' if n==32 else 'dx',f'wide>>{n}')
    if op in ('div','idiv') and n==32:
        typ = 'i' if op=='idiv' else 'u'
        return (f'{{{typ}64 v_=({typ}64)(((u64)edx<<32)|eax),d_=({typ}32){read(x)};'
                'eax=(u32)(v_/d_);edx=(u32)(v_%d_);}')
    raise Unsupported(op)



def real_mem(arg):
    for prefix,kind in (('dword ptr', 'F32'), ('qword ptr', 'F64')):
        if arg.startswith(prefix):
            return f'(*({kind}*)P({addr(arg)}))'
    raise Unsupported('real operand')


def numeric(origin):
    # Fold a local x87 expression only if every path leaves the original
    # FPU stack untouched. For anything else, resume at the first load.
    # The game sets round-to-nearest with a 53-bit significand.
    lines = ['{double v0,v1,v2,v3,v4,v5,v6,v7,tmp;u32 sw,cw=s->cw;']
    todo, seen, exits = [(origin,0,False,None)], {}, set()
    label = lambda pc: f'N{origin:x}_{pc:x}'

    def st(i=0):
        if not 0 <= i < depth:
            raise Unsupported('older x87 value')
        return f'v{depth-1-i}'

    def operand(x):
        if m := re.fullmatch(r'st\((\d)\)',x):
            return st(int(m[1]))
        return real_mem(x)

    def jump(pc):
        if not depth and not status and not control:
            exits.add(pc)
            return f'goto L{pc:x};'
        todo.append((pc,depth,status,control))
        return f'goto {label(pc)};'

    while todo:
        pc,depth,status,control = todo.pop()
        if pc in seen:
            if seen[pc] != (depth,status,control):
                return None
            continue
        if len(seen)>128 or pc in special or pc in exclude:
            return None
        seen[pc] = (depth,status,control)
        lines.append(label(pc)+':;')
        n,op,arg = instruction(pc)
        pc += n
        emit = lines.append
        if op=='fnstcw' and not control:
            control = arg
            emit(store(arg,'s->cw'))
        elif op=='fldcw' and control:
            if arg==control and not depth:
                control = None
            elif instruction(pc)[1]=='fistp' and depth==1:
                emit(f'cw={read(arg)};')
            else:
                return None
        elif op in ('fld','fild','fld1','fldz'):
            if depth==8:
                return None
            if op=='fild':
                x = f'(*(I64*)P({addr(arg)}))' if arg.startswith('qword ptr') else f'(i{width(arg)}){read(arg)}'
            elif op=='fld':
                x = operand(arg)
            else:
                x = '1' if op=='fld1' else '0'
            emit(f'v{depth}={x};')
            depth += 1
        elif op in ('fst','fstp','fistp'):
            if op=='fistp':
                if width(arg)!=32:
                    return None
                emit(store(arg,f'convert32({st()},cw)'))
            elif arg!='st(0)':
                emit(f'{operand(arg)}={st()};')
            depth -= op!='fst'
        elif op=='fxch':
            x,y=st(),operand(arg)
            emit(f'tmp={x};{x}={y};{y}=tmp;')
        elif m := re.fullmatch(r'fu?com(p{0,2})', op):
            x = operand(arg) if arg else st(1)
            emit(f'sw=compare({st()},{x});')
            depth -= len(m[1])
            status = True
        elif op=='fnstsw' and arg=='ax' and status:
            emit(store('ax','sw'))
            status = False
        elif op in ('fabs','fchs','fsqrt'):
            fn = {'fabs':'__builtin_fabs','fchs':'-','fsqrt':'__builtin_sqrt'}[op]
            emit(f'{st()}={fn}({st()});')
        elif m := re.fullmatch(r'f(i?)(add|sub|mul|div)(r?)(p?)', op):
            sign = dict(add='+',sub='-',mul='*',div='/')[m[2]]
            if m[4]:
                lhs,rhs = operand(arg),st()
                depth -= 1
            elif ', ' in arg:
                lhs,rhs = map(operand,arg.split(', '))
            else:
                lhs = st()
                rhs = f'(i{width(arg)}){read(arg)}' if m[1] else operand(arg)
            a,b = (rhs,lhs) if m[3] else (lhs,rhs)
            emit(f'{lhs}={a}{sign}{b};')
        elif op=='call' and arg=='0x897930':
            emit(f'{st()}=__builtin_sqrt({st()});')
        elif op=='call' and arg=='0x8979fa' and (origin==0x5f6a4b or (instruction(pc)[1]=='fstp' and instruction(pc)[2].startswith('dword ptr'))):
            # Projectile angles are rounded to float. The facing-direction
            # helper compares its angle against the eight compass sectors.
            emit(f'{st(1)}=atan2({st(1)},{st()});')
            depth -= 1
        elif op in ('call','jmp') and constant(arg) in ftol:
            emit(f'wide=truncate64({st()});eax=(u32)wide;edx=(u32)(wide>>32);')
            depth -= 1
            if op=='jmp':
                if depth or status or control:
                    return None
                emit('pc=R32(esp);esp+=4;goto done;')
                continue
        elif op.startswith('j') and constant(arg):
            if op=='jmp':
                emit(jump(constant(arg)))
                continue
            if op[1:] not in conditions:
                return None
            emit('if('+conditions[op[1:]]+')'+jump(constant(arg)))
        elif op in ('call','ret','int3','wait','std') or op.startswith('f'):
            return None
        else:
            emit(integer(op,arg))
        emit(jump(pc))
    lines.append('}')
    return ''.join(lines),sorted(exits)


def compile_function(f):
    # One trampoline iteration simulates a call or return. The real return
    # address and arguments always live on the original emulated stack.
    lines, entries = [], {f.address}
    for pc, (n, op, arg) in sorted(f.code.items()):
        emit = lines.append
        emit(f'L{pc:x}:;')
        if op == 'resume':
            emit(f'pc={pc}u;goto done;')
        elif op == 'numeric':
            emit(arg)
        elif op == 'ret':
            emit(f'pc=R32(esp);esp+={4+int(arg or "0",0)};goto done;')
        elif op == 'jmp':
            dst = constant(arg)
            if dst in f.code:
                emit(f'goto L{dst:x};')
            elif pc in f.tables:
                emit('pc='+read(arg)+';switch(pc){')
                for to in sorted(set(f.tables[pc])):
                    emit(f'case {to}u:goto L{to:x};')
                emit('default:goto done;}')
            else:
                emit(f'pc={read(arg)};goto done;')
        elif op.startswith('j'):
            emit(f'if({conditions[op[1:]]})goto L{constant(arg):x};')
        elif op == 'call':
            after = pc+n
            inline = inline_call(arg)
            if inline:
                emit(f'R32(esp-4)={after}u;'+inline)
            elif constant(arg) in (0x891900,0x892120):
                emit(f'R32(esp-4)={after}u;eax=R32(esp);b=R32(esp+4);r=R32(esp+8);')
                if constant(arg)==0x891900:
                    emit('if(r)__builtin_memmove(P(eax),P(b),r);')
                else:
                    emit('if(r)__builtin_memset(P(eax),b,r);')
            else:
                # The CRT resolves TlsGetValue once, then dispatches it
                # indirectly. Keep that frequent case in the module.
                if pc==0x89eff8 and arg=='eax':
                    tls = inline_call('dword ptr [0x8d0064]')
                    emit(f'if(eax==R32(0x8d0064)){{R32(esp-4)={after}u;{tls}goto L{after:x};}}')
                if f.code[after][1] != 'resume':
                    entries.add(after)
                emit(f'pc={read(arg)};esp-=4;R32(esp)={after}u;goto done;')
        else:
            emit(integer(op,arg))
    body = '\n'.join(lines)
    used = [r for r in registers if re.search(r'\b'+r+r'\b', body)]
    head = (f'static __attribute__((noinline)) u32 f{f.address:x}(State*s,u32 pc){{\n'
            'u32 base=s->base,fl=s->flags,z=(fl>>6)&1,c=fl&1,o=(fl>>11)&1,sg=(fl>>7)&1,p=!(fl&4),a,b,r;u64 wide;\n')
    end = '\ndone:;\ns->flags=(fl&~0x8c5u)|c|(parity(p)<<2)|(z<<6)|(sg<<7)|(o<<11);\n'
    for i,k in enumerate(registers):
        if k in used:
            head += f'u32 {k}=s->r[{i}];\n'
            if re.search(r'\b'+k+r'(?:=(?!=)|\+=|-=|\+\+|--)', body):
                end += f's->r[{i}]={k};\n'
    if len(entries)>1:
        head += 'switch(pc){'
        for a in sorted(entries-{f.address}):
            head += f'case {a}u:goto L{a:x};'
        head += '}\n'
    return head+f'goto L{f.address:x};\n'+body+end+'return pc;}\n', entries

runtime = r"""
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned u32; typedef unsigned long long u64;
typedef signed char i8; typedef short i16; typedef int i32; typedef long long i64;
typedef u16 A16 __attribute__((aligned(1),may_alias));
typedef u32 A32 __attribute__((aligned(1),may_alias));
typedef i64 I64 __attribute__((aligned(1),may_alias));
typedef float F32 __attribute__((aligned(1),may_alias));
typedef double F64 __attribute__((aligned(1),may_alias));
static inline u64 truncate64(double x){
    return x>=-0x1p63&&x<0x1p63?(u64)(i64)x:1ull<<63;
}
static inline u32 convert32(double x,u32 cw){
    switch((cw>>10)&3){
        case 0:x=__builtin_nearbyint(x);break;
        case 1:x=__builtin_floor(x);break;
        case 2:x=__builtin_ceil(x);break;
        default:x=__builtin_trunc(x);
    }
    return x>=-0x1p31&&x<0x1p31?(u32)(i32)x:1u<<31;
}
static inline u32 compare(double a,double b){
    return a==b?0x4000:a<b?0x100:a>b?0:0x4500;
}
typedef struct { u32 r[8],base,mask,flags,cw,index[]; } State;
#define IMPORT(fn) __attribute__((import_module("env"),import_name(#fn)))
IMPORT(allocate) u32 allocate(u32 n,u32 zero);
IMPORT(release) void release(u32 p);
IMPORT(atan2) double atan2(double y,double x);
#define P(x) ((u8*)(base+(u32)(x)))
#define R8(x) (*P(x))
#define R16(x) (*(A16*)P(x))
#define R32(x) (*(A32*)P(x))
#define SZP(n) p=r;z=r==0;sg=r>>((n)-1)
#define ADDOF(n) o=(~(a^b)&(a^r))>>((n)-1);SZP(n)
#define SUBOF(n) o=((a^b)&(a^r))>>((n)-1);SZP(n)
#define INC(n,x,y) r=(u##n)(x+y);ADDOF(n)
#define DEC(n,x,y) r=(u##n)(x-y);SUBOF(n)
#define ADD(n,x,y) INC(n,x,y);c=r<x
#define SUB(n,x,y) DEC(n,x,y);c=x<y
#define ADC(n,x,y) wide=(u64)x+y+c;r=(u##n)wide;c=wide>>n;ADDOF(n)
#define SBB(n,x,y) wide=(u64)y+c;r=(u##n)(x-wide);c=x<wide;SUBOF(n)
#define parity(p) (!(__builtin_popcount((p)&255)&1))
#define STRING(k,T) \
static inline void movs##k(u32 base,u32 dst,u32 src,u32 n){ \
    if(!n)return;T*d=(T*)P(dst),*s=(T*)P(src); \
    if(dst-src<n*k){for(u32 i=0;i<n;++i)d[i]=s[i];}else __builtin_memmove(d,s,n*k); \
} \
static inline void stos##k(u32 base,u32 dst,u32 v,u32 n){ \
    if(!n)return;T*d=(T*)P(dst);if((T)v==(T)((v&255)*0x1010101u))__builtin_memset(d,v,n*k); \
    else for(u32 i=0;i<n;++i)d[i]=(T)v; \
}
STRING(1,u8) STRING(2,A16) STRING(4,A32)
"""

def clang(source):
    obj = source.with_suffix('.o')
    if not obj.exists() or obj.stat().st_mtime < max(source.stat().st_mtime, Path(__file__).stat().st_mtime):
        subprocess.run([zig,'cc','-target','wasm32-freestanding','-O2','-g0','-mbulk-memory',
                        '-mllvm','-switch-to-lookup=false','-mnontrapping-fptoint','-ffreestanding','-ffp-contract=off','-fno-strict-aliasing',
                        '-fwrapv','-w','-c',str(source),'-o',str(obj)],check=True)
    return str(obj)


def leb(n):
    b = bytearray()
    while n>127:
        b.append((n&127)|128)
        n >>= 7
    return bytes(b)+bytes([n])


def source(name, data):
    path = work/(name+'.c')
    contents = (runtime+data).encode()
    if not path.exists() or path.read_bytes()!=contents:
        path.write_bytes(contents)
    return path


def build():
    functions, rejected = decode_functions()
    compiled, entries, guards = {}, {}, set()
    for entry, f in functions.items():
        try:
            body, starts = compile_function(f)
        except Unsupported as exc:
            rejected[entry] = str(exc)
            continue
        slot = len(compiled)
        compiled[entry] = body
        for pc in starts:
            entries.setdefault(pc, slot)
        guards.add(entry)
    for entry in compiled:
        f=functions[entry]
        for pc, arg in f.calls.items():
            if pc in entries and constant(arg) not in compiled and not inline_call(arg):
                guards.add(pc)
    resumes = {pc for entry in compiled for pc,(_,op,_) in functions[entry].code.items() if op=='resume'}
    if resumes.intersection(entries) or not guards.issubset(entries):
        raise SystemExit('Ambiguous CPU handoff')
    if os.getenv('DEBUG'):
        print('uncompiled',Counter(rejected.values()).most_common())
        (work/'reject.txt').write_text('\n'.join('%x %s'%p for p in rejected.items()))
    # Build small independent units. No C stack, data segment, or runtime
    # allocator is needed in the CPU module's imported memory.
    units = []
    cases, decl = [], []
    items = list(compiled)
    for pos in range(0,len(items),64):
        block = items[pos:pos+64]
        name = f'group{pos//64}'
        signature = f'u32 {name}(State*s,u32 pc,u32 index)'
        lines = [compiled[e] for e in block]
        lines.append(signature+'{switch(index){')
        for i,e in enumerate(block):
            lines.append(f'case {i}:return f{e:x}(s,pc);')
        lines.append('default:__builtin_trap();}}')
        units.append(source(name,'\n'.join(lines)))
        decl.append(signature+';')
        cases.append(f'case {pos//64}:pc={name}(s,pc,index&63);break;')
    units.append(source('dispatch','\n'.join(decl)+"""
__attribute__((export_name("run"))) u32 run(State*s,u32 pc){
  for(;;){
    u32 h=(pc*2654435761u)>>12, *row;
    while(row=s->index+2*(h&s->mask),row[0]&&row[0]!=pc)++h;
    if(!row[0])return pc;
    u32 index=row[1];
    switch(index>>6){
"""+'\n'.join(cases)+'\ndefault:__builtin_trap();}}}'))
    print('compiling',len(compiled),'routines,',len(entries),'entry points,',len(guards),'stops',flush=True)
    with ThreadPoolExecutor(max_workers=6) as pool:
        objs=list(pool.map(clang,units))
    target = work/'tactical.wasm'
    subprocess.run([zig,'wasm-ld','--import-memory','--no-entry','--stack-first','-z','stack-size=0',
                    '--global-base=64','--export=run','--gc-sections','--strip-all',*objs,'-o',str(target)],check=True)
    wasm = target.read_bytes()
    at = 8
    while at<len(wasm):
        kind=wasm[at]
        at+=1
        size=shift=0
        while True:
            byte=wasm[at]
            at+=1
            size|=(byte&127)<<shift
            if byte<128:
                break
            shift+=7
        if kind==11:
            raise SystemExit(f'Unexpected active data: {size}')
        at+=size
    words=[len(entries),len(guards),*[v for row in sorted(entries.items()) for v in row],*sorted(guards)]
    custom=b'\x07entries'+struct.pack(f'<{len(words)}I',*words)
    data=wasm+b'\0'+leb(len(custom))+custom
    (work.parent/'aot.wasm').write_bytes(data)
    print('tactical module',len(data),'bytes')


if __name__ == '__main__':
    build()
