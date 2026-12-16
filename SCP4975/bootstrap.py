"""Rehydrate the two-file edition from the supplied narration and local assets."""
from pathlib import Path
import subprocess as sp, sys, os, hashlib, shutil, importlib.util
root=Path(__file__).resolve().parent
args=[Path(v).resolve() for v in sys.argv[1:] if v!='--preview']
os.chdir(root)
audio=Path('audio/dialogue.mp3')
expected='3980c96bc45248c89ba548d8326bfc939fe8a6efe0c7ae2b1e5e4d83570f7f03'
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
source=next((p for p in args+[audio,root/'SCP-4975.mp3',root.parent/'SCP-4975.mp3'] if p.is_file() and sha(p)==expected),None)
if source is None:sys.exit('Provide the unchanged narration using python bootstrap.py /path/to/SCP-4975.mp3')
if not all(shutil.which(s) for s in ('ffmpeg','ffprobe')) or not importlib.util.find_spec('numpy'):
 sys.exit('Install FFmpeg including ffprobe, plus NumPy in the active Python environment.')
if audio.exists() and sha(audio)!=expected:sys.exit('Existing dialogue differs. Use a clean extraction folder.')
audio.parent.mkdir(exist_ok=True)
if not audio.exists():shutil.copyfile(source,audio)
def run(name,*opts):sp.run([sys.executable,'tools/'+name+'.py',*opts],check=True)
run('prepare')
run('sound','--mix-only')
if '--preview' in sys.argv:run('preview')
run('check','--source')
print('Ready for the MuseTalk pilot. Follow docs/PIPELINE.md.')
