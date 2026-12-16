from pathlib import Path
import sys,csv,hashlib,wave,json,subprocess as sp,re
from muse import rows
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
if '--source' in sys.argv:
 for row in Path('SHA256SUMS').read_text().splitlines():
    digest,p=row.split('  ',1)
    assert sha(p)==digest,p
assets=rows('assets');turns=rows('turns');shots=rows('shots');jobs=rows('jobs');segs=rows('segments')
assert len(assets)==31 and len(turns)==316
for a in assets:assert sha(a['file'])==a['sha256']
assert {s['asset'] for s in shots}=={a['id'] for a in assets}|{'BLACK'}
assert int(shots[0]['in_f'])==0 and int(shots[-1]['out_f'])==19335
assert len(set(s['shot'] for s in shots))==len(shots)
assert all(a['out_f']==b['in_f'] for a,b in zip(shots,shots[1:]))
assert all(int(a['end_cs'])<=int(b['start_cs']) for a,b in zip(turns,turns[1:]))
assert all(int(r['in_f'])>=14686 for r in shots if r['asset'] in ['X09','X09B','X10'])
assert [r['asset'] for r in shots[-6:]]==['X10','GN2','GB2','GN2','GR3','BLACK']
assert set(r['shot'] for r in segs)==set(r['shot'] for r in shots if r['mode']=='sync')
for j in jobs:
 with wave.open(j['audio']) as w:
    assert (w.getnchannels(),w.getframerate(),w.getsampwidth(),w.getnframes())==(1,16000,2,int(j['frames'])*640)
    raw=w.readframes(w.getnframes())
 for p in [p for p in segs if p['reel']==j['reel']]:
    a,b=int(p['in_f']),int(p['out_f'])
    assert 8<=a<b<=int(j['frames'])-8
    assert not any(raw[(a-8)*1280:a*1280]+raw[b*1280:(b+8)*1280])
    s=next(x for x in shots if x['shot']==p['shot'])
    assert b-a==int(s['frames'])==int(s['out_f'])-int(s['in_f']) and s['asset']==j['reel'].split('_')[0]
    for n in s['drive_turns'].split():assert turns[int(n)-1]['speaker'][0]==s['asset'][1]
    for n in s['turns'].split():
        t=turns[int(n)-1]
        if t['speaker'][0]!=s['asset'][1]:
            l=max(a*1280,int(t['start_cs'])*320+(a-int(s['in_f']))*1280)
            u=min(b*1280,int(t['end_cs'])*320+(a-int(s['in_f']))*1280)
            assert not any(raw[l:u]),(n,j['reel'])
for s in ['ambience','foley','knocks']:
 tail=sp.check_output(['ffmpeg','-v','error','-i','sfx/'+s+'.flac','-af','atrim=start_sample=36470880','-f','s16le','-'])
 assert len(tail)==1304640 and not any(tail),s
subs=Path('subtitles/he.srt').read_text().strip().split('\n\n')
assert ' '.join(' '.join(c.splitlines()[2:]) for c in subs)==' '.join(t['text'] for t in turns)
def probe(path):
 return json.loads(sp.check_output(['ffprobe','-v','error','-show_streams','-of','json',path]))['streams']
def video(path,width):
 v,a=probe(path)
 assert (v['codec_name'],v['width'],v['height'],v['r_frame_rate'],int(v['nb_frames']))==('h264',width,width*9//16,'25/1',19335)
 assert a['codec_name']=='aac' and abs(float(a['duration'])-773.4)<.04
 assert abs(float(v['start_time']))<.001 and abs(float(a['start_time']))<.01
 print(path,'OK')
if Path('review/animatic.mp4').is_file():video('review/animatic.mp4',768)
# --width N: the delivery width when it is not 1920 (finish.py --width N)
if '--final' in sys.argv:video('output/SCP-4975.mp4',int(sys.argv[sys.argv.index('--width')+1]) if '--width' in sys.argv else 1920)
if '--test' in sys.argv:video('work/test/TEST_NO_SYNC.mp4',768)
print('Checked',len(shots),'shots,',len(jobs),'reels,',len(subs),'subtitle blocks, silent ending and per-speaker audio.')
