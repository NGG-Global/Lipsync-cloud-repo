"""Run inside the installed MuseTalk Python environment on Linux."""
import argparse,csv,os,subprocess as sp,sys,json,re
from pathlib import Path
root=Path(__file__).resolve().parents[1]
os.chdir(root)
def rows(k):return list(csv.DictReader(open('timeline/'+k+'.csv',encoding='utf-8-sig')))
def valid(j):
 p=Path(j['result'])
 if not p.exists():return False
 try:
    stream=json.loads(sp.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=nb_frames,r_frame_rate,width,height','-of','json',str(p)]))['streams'][0]
    return stream['r_frame_rate']=='25/1' and (stream['width'],stream['height'])==(1344,756) and int(stream['nb_frames'])>=int(j['frames'])-3
 except (KeyError,ValueError,IndexError,sp.CalledProcessError):return False
if __name__=='__main__':
 p=argparse.ArgumentParser()
 p.add_argument('--repo',type=Path,required=True,help='absolute MuseTalk repository path')
 p.add_argument('--pilot',action='store_true');p.add_argument('--config-only',action='store_true')
 p.add_argument('--batch',type=int,default=4);p.add_argument('--fp16',action='store_true')
 args=p.parse_args();repo=args.repo.resolve()
 jobs=rows('jobs')
 if args.pilot: jobs=[j for j in jobs if j['reel'] in ['CR1_01','CB1_01','CN0_01','GR3_01']]
 pending=[j for j in jobs if not valid(j)]
 if not pending:print('All requested outputs already valid.');sys.exit()
 if not re.fullmatch(r'[a-zA-Z0-9_./-]+',str(root)):sys.exit('Extract under a simple path such as /workspace/SCP4975 for upstream FFmpeg.')
 dest=root/'renders';dest.mkdir(exist_ok=True)
 config=root/'work/tasks.yaml';config.parent.mkdir(exist_ok=True)
 cfg={j['reel']:dict(video_path=str(root/j['image']),audio_path=str(root/j['audio']),result_name=j['reel']+'.mp4') for j in pending}
 config.write_text(json.dumps(cfg,indent=2))
 print('Tasks:',len(cfg),config)
 if args.config_only:sys.exit()
 model='models/musetalkV15/'
 for path in ['scripts/inference.py',model+'unet.pth',model+'musetalk.json','models/whisper','models/sd-vae']:
    if not (repo/path).exists():sys.exit('Missing MuseTalk dependency: '+str(repo/path))
 cmd=[sys.executable,'-m','scripts.inference','--version','v15','--unet_config',model+'musetalk.json','--unet_model_path',model+'unet.pth','--inference_config',str(config),'--result_dir',str(dest),'--fps','25','--batch_size',str(args.batch)]
 if args.fp16:cmd.append('--use_float16')
 sp.run(cmd,cwd=repo,check=True)
 failed=[j['reel'] for j in jobs if not valid(j)]
 if failed:sys.exit('Missing, incomplete or invalid renders: '+', '.join(failed))
