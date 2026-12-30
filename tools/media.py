"""Convert user-supplied audio tracks to streaming Ogg Opus for the browser.
All intermediate data stays in _work. No online assets are used.
"""
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
from collections import Counter
import hashlib, io, json, os, re, struct, sys, warnings
import av
root=Path('_work/app')
out=Path('_work/audio')
voice=Path('_work/voice/app')
audio_ext=('.wav','.ogg','.mp3')
folders=('speech/','npc_speech/','battlesnds/')
def entries(f):
    f.seek(256)
    prefix=f.read(256).split(b'\0')[0].decode('cp1251').replace('\\','/').lower()
    n,=struct.unpack('<I',f.read(4))
    f.seek(-280*n,2);d=f.read()
    for i in range(0,len(d),280):
        name,pos,size,state=struct.unpack_from('<256sIIB',d,i)
        if state==0 and size:
            s=prefix+name.split(b'\0')[0].decode('cp1251').replace('\\','/').lower()
            yield s,pos,size
def is_russian(file,key):
    # Additional 1.13 mercs without a Russian recording have the same
    # English file in both installer components. Retain the localized voices.
    if not key.startswith(folders):return True
    rel=file.relative_to(root)
    alt=voice/rel
    if not alt.exists():return False
    stem=key.split('/')[-1][:3]
    if stem in ('192','193','194'):return True
    if '/snitch/' in key:return False
    if alt.stat().st_size!=file.stat().st_size:return True
    if alt.read_bytes()!=file.read_bytes():return True
    if rel.parts[0]=='data' and stem=='007':return True
    return False
def inventory():
    items={}
    for path in sorted((root/'data').glob('*.slf')):
        with path.open('rb') as f:
            for key,at,size in entries(f):
                if key.endswith(audio_ext):items[key]=(str(path),at,size)
    for d in ('data','data-1.13'):
        for f in sorted((root/d).rglob('*')):
            key=f.relative_to(root/d).as_posix().lower()
            if key.endswith(audio_ext) and f.is_file() and is_russian(f,key):
                items[key]=(str(f),0,f.stat().st_size)
    return items
def encode(item):
    key,(src,pos,size)=item
    try:
        with open(src,'rb') as f:
            f.seek(pos);raw=f.read(size)
        tag=hashlib.sha256(raw).hexdigest()[:32]
        dest=out/tag[:2]/(tag+'.ogg')
        info=dest.with_suffix('.ms')
        if dest.exists() and info.exists():return key,tag,int(info.read_text()),dest.stat().st_size
        dest.parent.mkdir(exist_ok=True,parents=True)
        music=key.startswith('music/')
        speech=key.startswith(folders)
        with av.open(io.BytesIO(raw),'r') as inp:
            stream=inp.streams.audio[0]
            rate=stream.codec_context.sample_rate
            stereo=stream.codec_context.channels>1 and not speech
            target=48000 if music or rate>24000 else 24000
            buf=io.BytesIO()
            with av.open(buf,'w',format='ogg') as of:
                s=of.add_stream('libopus',rate=target)
                c=s.codec_context
                c.layout='stereo' if stereo else 'mono'
                c.bit_rate=(112000 if stereo else 80000) if music else (40000 if speech else 64000 if stereo else 48000)
                c.options={'compression_level':'6','vbr':'on'}
                length=0
                for frame in inp.decode(audio=0):
                    frame.pts=None
                    length+=frame.samples/frame.sample_rate
                    for pkt in s.encode(frame):of.mux(pkt)
                for pkt in s.encode(None):of.mux(pkt)
        if not length:raise ValueError('empty')
        ms=int(length*1000+0.5)
        dest.write_bytes(buf.getvalue());info.write_text(str(ms))
        return key,tag,ms,dest.stat().st_size
    except Exception as ex:return key,'',0,str(ex)
def main():
    out.mkdir(exist_ok=True,parents=True)
    items=inventory()
    print('Audio files',len(items),Counter(k.split('/')[0] for k in items),flush=True)
    tracks={};errors=[];used=set();total=0
    with ProcessPoolExecutor(6) as pool:
        for i,(key,tag,ms,n) in enumerate(pool.map(encode,items.items(),chunksize=16)):
            if tag:
                tracks[key]=[tag,ms]
                if tag not in used:total+=n;used.add(tag)
            else:errors.append([key,n])
            if i%1000==999:print(i+1,len(errors),total>>20,'MiB',flush=True)
    Path('_work/tracks.json').write_text(json.dumps(tracks,ensure_ascii=False),encoding='utf-8')
    Path('_work/sound-errors.json').write_text(json.dumps(errors,ensure_ascii=False,indent=1),encoding='utf-8')
    print('total',len(tracks),total,'errors',len(errors))
if __name__=='__main__':main()
