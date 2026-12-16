"""Make padded per-portrait driving reels without moving the program audio."""
import os,subprocess as sp,csv,wave,json
from pathlib import Path
os.chdir(Path(__file__).resolve().parents[1])
def load(k):return list(csv.DictReader(open('timeline/'+k+'.csv',encoding='utf-8-sig')))
def export(k,rows):
 with open('timeline/'+k+'.csv','w',newline='') as f:
    writer=csv.DictWriter(f,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
def wav(fn,raw):
 with wave.open(str(fn),'wb') as w:
    w.setparams((1,2,16000,0,'NONE','NONE'));w.writeframes(raw)
def main():
 Path('drive').mkdir(exist_ok=True)
 src=sp.check_output(['ffmpeg','-v','error','-i','audio/dialogue.mp3','-ar','16000','-ac','1','-f','s16le','-'])
 assert len(src)==24747840
 turns=load('turns');shots=load('shots')
 assert len(turns)==316 and int(shots[-1]['out_f'])==19335
 fb=1280; pad=8; batches={};jobs=[];parts=[]
 for sh in shots:
    if sh['mode']!='sync':continue
    a=int(sh['in_f']); b=int(sh['out_f']); k=sh['asset']
    sound=bytearray((b-a)*fb)
    for t in map(int,sh['drive_turns'].split()):
        r=turns[t-1];assert r['speaker'][0]==k[1] and t==int(r['turn'])
        # Keep up to 50 ms of breath on both sides, bounded by the shot.
        lo=max(a*fb,(int(r['start_cs'])-5)*320);hi=min(b*fb,(int(r['end_cs'])+5)*320)
        assert lo<hi
        sound[lo-a*fb:hi-a*fb]=src[lo:hi]
    assert any(sound) and len(sound)==(b-a)*fb
    batch=batches.setdefault(k,[])
    if not batch or len(batch[-1])//fb+(b-a)+2*pad>675:batch.append(bytearray())
    raw=batch[-1];raw.extend(bytes(pad*fb));start=len(raw)//fb;raw.extend(sound);raw.extend(bytes(pad*fb))
    parts.append(dict(shot=sh['shot'],reel=f'{k}_{len(batch):02}',in_f=start,out_f=start+b-a,frames=b-a))
 for k,batch in batches.items():
    for i,raw in enumerate(batch,1):
        name=f'{k}_{i:02}';fn='drive/'+name+'.wav';wav(fn,raw)
        jobs.append(dict(reel=name,image='assets/'+k+'.jpg',audio=fn,frames=len(raw)//fb,result='renders/v15/'+name+'.mp4'))
 export('segments',parts);export('jobs',jobs)
 print(len(jobs),'reels for',len(batches),'faces;',len(parts),'sync shots;',sum(j['frames'] for j in jobs)/25,'s')
if __name__=='__main__':main()
