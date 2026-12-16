"""Rebuild the original procedural sound design. Only numpy and FFmpeg required."""
from pathlib import Path
import csv,os,sys,subprocess as sp
import numpy as np
os.chdir(Path(__file__).resolve().parents[1])
Path('work').mkdir(exist_ok=True);Path('sfx').mkdir(exist_ok=True)
sr=48000
def sample(t):return int(round(sr*t))
def ff(*args,data=None):
 return sp.run(['ffmpeg','-v','error','-y',*args],input=data,stdout=sp.PIPE,check=True).stdout
def encode(x,*args):
 ff('-f','f32le','-ar','48000','-ac','1','-i','-',*args,data=x.astype('<f4',copy=False).tobytes())
def read(file):return np.frombuffer(ff('-i',file,'-ar','48000','-ac','1','-f','f32le','-'),'<f4')
def gain(db):return 10**(db/20)
rng=np.random.default_rng(4975)
def time(t):return np.arange(sample(t))/sr
def noise(t,rate):
 n=sample(t);m=round(t*rate)
 return np.interp(np.arange(n),np.linspace(0,n,m),rng.standard_normal(m))
def tone(t,f):return np.sin(2*np.pi*t*f)
def strike(f,d=.15):
 t=time(d)
 x=0.45*noise(d,6500)*np.exp(-160*t)
 for m,l in [(1,48),(1.59,75),(2.23,130)]:
    x+=tone(t,m*f)*np.exp(-l*t)/m
 return x*np.minimum(1,t*3100)*np.minimum(1,(d-t)*250)
def click(f):
 x=strike(f);n=sample(.011)
 x[n:]+=strike(f*1.29)[:-n]*.46
 return x
def fade(x,d=.3):
 n=sample(d);x[:n]*=np.linspace(0,1,n);x[-n:]*=np.linspace(1,0,n);return x
def build():
 total=sample(773.4)
 cues=[]
 for bus in ['ambience','foley','knocks']:
    y=np.zeros(total,np.float32)
    def put(t,s,db,desc,rms=False):
        peak=(np.mean(s*s)**.5 if rms else np.max(abs(s)))
        j=sample(t);y[j:j+len(s)]+=s*gain(db)/peak
        cues.append((f'{t:.4f}',f'{t+len(s)/sr:.4f}',bus,desc,db,'RMS' if rms else 'peak'))
    if bus=='ambience':
        for a,b,db,f,hz,name in [(0,501.55,-47,101,480,'canteen vent'),(500.35,585.75,-46,77,300,'corridor air'),(584.97,759.81,-50,91,240,'gallery hum'),(298.8,317.9,-44,0,1800,'forest air')]:
            d=round(b-a,3)
            # Build chunks in memory to avoid allocating several minutes of float64 noise at once.
            x=np.empty(sample(d),dtype=np.float32)
            for j in range(0,len(x),sr*5):
                m=min(len(x)-j,sr*5);t=np.arange(j,j+m)/sr
                x[j:j+m]=noise(m/sr,hz)+.17*noise(m/sr,4900)+.34*tone(t,f)+.15*tone(t,2*f)
            fade(x,.25 if b==759.81 else .68);put(a,x,db,name,True);del x
    if bus=='foley':
        for a in [3.98,12.94,36.62,138.92,241.37,392.81,448.4,499.34]:
            put(a,strike(1420),-33,'tray contact'); put(a+.076,strike(2130),-37,'ceramic ring')
        for j in range(5):put(224.42+j*.87,strike(488+113*(j%2)),-32,'clock')
        for j in range(9):
            x=fade(noise(.37,8200),.025)*np.exp(-9*time(.37))
            put(299.02+j*.79,x,-36,'leaves')
        for j in range(118):
            a=500.88+j*.504+rng.uniform(-.025,.025)
            x=fade(noise(.20,460),.009)*np.exp(-19*time(.2))
            put(a,x,-31 if j<9 else -39,'footstep')
        put(562.09,fade(tone(time(.081),1100),.012),-33,'access chirp')
        put(585.15,strike(245),-25,'door latch')
        put(585.24,fade(noise(.84,710),.2),-32,'sliding door')
        put(586.09,strike(175),-29,'door stop')
    if bus=='knocks':
        for j,t in enumerate(np.linspace(522.02,759.45,203)):
            db=-25 if j<3 else (-29 if t<585.8 else -24.5)
            if 600<t<605 or t>751:db=-22.5
            put(t,click(775+rng.uniform(-36,36)),round(db+rng.uniform(-1,1),2),'vertebra')
        encode(click(775),'-c:a','pcm_s24le','sfx/one_knock.wav')
    assert np.max(abs(y[sample(759.81):]))==0
    encode(y,'-c:a','flac','-sample_fmt','s16','sfx/'+bus+'.flac')
 with open('timeline/sfx.csv','w',newline='') as f:
    w=csv.writer(f);w.writerow(['in_seconds','out_seconds','bus','cue','dBFS','reference']);w.writerows(sorted(cues,key=lambda v:float(v[0])))
def mix():
 y=np.zeros(sample(773.4),np.float32); d=read('audio/dialogue.mp3');assert abs(len(d)-sample(773.37))<5
 y[:len(d)]=d;del d
 for f,v in [('sfx/ambience.flac','BED'),('sfx/foley.flac','FOLEY'),('sfx/knocks.flac','KNOCKS')]:
    g=float(os.getenv(v+'_DB',0));x=read(f)
    assert len(x)==len(y) and not x[sample(759.81):].any()
    y+=x*gain(g);del x
 print('Pre-master peak',np.max(abs(y)))
 encode(y,'-c:a','pcm_s24le','work/premix.wav') if np.max(abs(y))<1 else encode(y,'-c:a','pcm_f32le','work/premix.wav')
 # Mono file at about -18 LUFS, equivalent to about -15 LUFS in dual mono.
 ff('-i','work/premix.wav','-af','volume=3dB,alimiter=limit=0.79:attack=5:release=80:level=0:latency=1,apad,atrim=end_sample=37123200','-ar','48000','-c:a','pcm_s24le','work/mix.wav')
 ff('-i','work/mix.wav','-c:a','aac','-b:a','160k','-movflags','+faststart','audio/mix.m4a')
if __name__=='__main__':
 if '--mix-only' not in sys.argv:build()
 mix()
