"""Create a static review cut with the same timing and mix as the production cut."""
from pathlib import Path
import subprocess as sp,csv,os,sys
os.chdir(Path(__file__).resolve().parent.parent)
W=Path('work');W.mkdir(exist_ok=True)
rows=list(csv.DictReader(open('timeline/shots.csv',encoding='utf-8-sig')))
def run(*cmd):sp.run(['ffmpeg','-loglevel','error','-y',*cmd],check=True)
run('-f','lavfi','-i','color=black:size=1344x756','-frames:v','1','work/BLACK.jpg')
with open('work/stills.ffconcat','w') as f:
 f.write('ffconcat version 1.0\n')
 for r in rows:
    fn=('BLACK.jpg' if r['asset']=='BLACK' else '../assets/'+r['asset']+'.jpg')
    f.write("file '"+fn+"'\nduration %.4f\n"%(int(r['frames'])/25))
 f.write("file 'BLACK.jpg'\n")
run('-f','concat','-safe','0','-i','work/stills.ffconcat','-vf','scale=768:432:flags=lanczos,setsar=1,format=yuv420p,fps=25','-frames:v','19335','-c:v','libx264','-threads','5','-crf','21','-preset','veryfast','-an','work/proxy.mp4')
if '--silent' not in sys.argv:
 Path('review').mkdir(exist_ok=True)
 run('-i','work/proxy.mp4','-i','audio/mix.m4a','-map','0:v','-map','1:a','-c','copy','-movflags','+faststart','review/animatic.mp4')
