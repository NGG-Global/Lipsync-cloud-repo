"""Frame-locked conform. Only rendered pictures enter the final timeline."""
from muse import rows,valid,root
import argparse,subprocess as sp,csv,os,sys,json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
p=argparse.ArgumentParser()
p.add_argument('--workers',type=int,default=2)
p.add_argument('--width',type=int,choices=[768,1280,1344,1920],default=1920)
p.add_argument('--local-reels',action='store_true',help='reels made by tools/muse_local.py: BT.709, and the listening holds already are the untouched still, so sync shots are cut from the reel alone and stills are converted to BT.709')
p.add_argument('--test-stills',action='store_true',help='exercise the conform with placeholder reels, no final output')
p.add_argument('--wav',action='store_true',help='use work/mix.wav after remix')
args=p.parse_args()
shots=rows('shots'); jobs={j['reel']:j for j in rows('jobs')};seg={j['shot']:j for j in rows('segments')};turns=rows('turns')
w=args.width;h=w*9//16
wd=Path('work/test' if args.test_stills else 'work/conform');wd.mkdir(parents=True,exist_ok=True)
# --local-reels: one colour pipeline. The JPEGs are full-range BT.601, the local reels limited-range BT.709.
# zscale converts exactly; the scale filter's matrix conversion came out about 1.5 levels dark against the reels.
JPG=f'zscale=w={w}:h={h}:filter=lanczos:matrixin=470bg:rangein=full:matrix=709:range=limited,setsar=1,format=yuv420p'
REEL=f'zscale=w={w}:h={h}:filter=lanczos:matrixin=709:rangein=limited:matrix=709:range=limited,setsar=1,format=yuv420p'
TAGS=['-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv'] if args.local_reels else []
def run(*cmd):sp.run(['ffmpeg','-nostdin','-v','error','-y','-filter_threads','1','-filter_complex_threads','1',*map(str,cmd)],check=True)
def count(p):
 return int(sp.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=nb_frames','-of','csv=p=0',str(p)]))
def fake(j):
 run('-loop','1','-framerate','25','-i',j['image'],'-an','-frames:v',j['frames'],'-vf','scale=768:432,format=yuv420p','-c:v','libx264','-threads','2','-preset','ultrafast',wd/(j['reel']+'.mp4'))
if args.test_stills:
 with ThreadPoolExecutor(args.workers) as pool:list(pool.map(fake,jobs.values()))
else:
 bad=[k for k,j in jobs.items() if not valid(j)]
 if bad:sys.exit('Finish the missing or malformed MuseTalk renders first: '+str(bad))
def piece(r):
 k=r['asset'];f=int(r['frames']);sn=r['shot'];a=int(r['in_f']);s=r['mode'];dest=wd/(sn+'.mp4')
 base=['-loop','1','-framerate','25','-i','assets/'+k+'.jpg'] if s!='black' else ['-f','lavfi','-i','color=black:size=1344x756:rate=25']
 if s=='sync' and args.local_reels:
    # The reel holds the untouched still outside the speaker's own turns, so no still is laid over it:
    # every frame of the shot comes from one encode and nothing changes at the edges of a turn.
    part=seg[sn];j=jobs[part['reel']]
    assert int(part['frames'])==f
    base=['-threads','2','-i',j['result'],'-vf',f"trim=start_frame={part['in_f']}:end_frame={part['out_f']},setpts=PTS-STARTPTS,"+REEL]
 elif s=='sync':
    part=seg[sn];j=jobs[part['reel']]
    assert int(part['frames'])==f
    mp=wd/(j['reel']+'.mp4') if args.test_stills else Path(j['result'])
    # Force original still on listening holds. Short guards protect syllable onsets.
    act=[]
    for n in map(int,r['drive_turns'].split()):
        t=turns[n-1];lo=max(0,int(t['start_cs'])//4-a-1);hi=min(f-1,(int(t['end_cs'])+3)//4-a+1)
        act.append(f'between(n-1,{lo},{hi})')
    base+=['-threads','2','-i',mp]
    graph=f"[0:v]scale={w}:{h},setsar=1,format=yuv420p[still];[1:v]trim=start_frame={part['in_f']}:end_frame={part['out_f']},setpts=PTS-STARTPTS,scale={w}:{h},setsar=1,format=yuv420p[face];[still][face]overlay=shortest=1:enable='{'+'.join(act)}',format=yuv420p[v]"
    base+=['-filter_complex',graph,'-map','[v]']
 else:
    base+=['-vf',JPG if args.local_reels and s!='black' else f'scale={w}:{h}:flags=lanczos,setsar=1,format=yuv420p']
 run(*base,'-an','-frames:v',f,'-r','25','-c:v','libx264','-preset','veryfast','-threads','2','-crf','16','-pix_fmt','yuv420p',*TAGS,'-video_track_timescale','25000',dest)
 if count(dest)!=f:raise RuntimeError('Short shot '+sn)
 return "file '"+dest.name+"'"
with ThreadPoolExecutor(args.workers) as pool:
 parts=list(pool.map(piece,shots))
(wd/'all.txt').write_text('\n'.join(parts)+'\n')
master='work/mix.wav' if args.wav else 'audio/mix.m4a'
out=wd/'TEST_NO_SYNC.mp4' if args.test_stills else Path('output/SCP-4975.mp4')
out.parent.mkdir(exist_ok=True)
ac=['-c:a','aac','-b:a','192k'] if args.wav else ['-c:a','copy']
run('-f','concat','-safe','1','-i',wd/'all.txt','-i',master,'-map','0:v:0','-map','1:a:0','-c:v','copy',*ac,'-movflags','+faststart',out)
assert count(out)==19335
print(out,'19335 frames')
