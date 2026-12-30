"""Apply the first (Russian) component of ReBuild after innoextract --collisions rename."""
import shutil, pathlib, sys
voice=pathlib.Path(sys.argv[1] if len(sys.argv)>1 else '_work/voice/app')
root=pathlib.Path('_work/app')
for path in voice.rglob('*#a'):
    rel=path.relative_to(voice)
    if rel.parts[0].lower() in ['data','data-1.13']:
        dst=root/rel.with_name(path.name[:-2])
        shutil.copyfile(path,dst)
assert (root/'data/Speech.slf').stat().st_size==326960020
