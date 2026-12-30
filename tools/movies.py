"""Transcode the main campaign's supplied Smacker movies into browser video."""
from media import entries,root
import imageio_ffmpeg as ff
import subprocess, pathlib
movies=pathlib.Path('_work/movies')
movies.mkdir(exist_ok=True)
with (root/'data/INTRO.SLF').open('rb') as f:
    for key,pos,n in entries(f):
        if not key.endswith('.smk'): continue
        name=movies/(pathlib.Path(key).stem+'.mp4')
        if name.exists() and name.stat().st_size: continue
        f.seek(pos);data=f.read(n)
        subprocess.run([ff.get_ffmpeg_exe(),'-loglevel','error','-y','-i','pipe:0','-map','0:v:0','-map','0:a:0?',
              '-c:v','libx264','-pix_fmt','yuv420p','-preset','medium','-crf','19','-threads','4',
              '-c:a','aac','-b:a','96k','-ar','44100','-movflags','+faststart',str(name)],input=data,check=True)
        print(key,name.stat().st_size,flush=True)
