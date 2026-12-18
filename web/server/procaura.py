import json,struct,subprocess,os,sys,numpy as np
TARGET=0.16
from concurrent.futures import ThreadPoolExecutor
def load(path):
    b=open(path,'rb').read(); n=struct.unpack('<I',b[:4])[0]; return json.loads(b[4:4+n]), b[4+n:]
# newest recordings first, older ones fill any gaps (same voice, same words)
SOURCES=[load(p) for p in (sys.argv[1].split(',') if len(sys.argv)>1 and sys.argv[1].endswith('.bin') else ['/mnt/user-data/uploads/Downloads/agon-voices.bin'])]
H={}; BODY={}
for si,(h,bd) in enumerate(SOURCES):
    for pack,idx in h.items():
        for ph,ol in idx.items():
            if ph not in H.setdefault(pack,{}): H[pack][ph]=(si,ol[0],ol[1])
body=None
# keep only the phrases the app uses now
SPEC=json.load(open('/home/claude/agon-voice/spec.json'))
NEED={p:set(SPEC['common'])|set(d['x'])|{t+('!' if d['l'] else '.') for t in SPEC['base']} for p,d in SPEC['packs'].items()}
H={p:{ph:v for ph,v in idx.items() if ph in NEED.get(p,())} for p,idx in H.items() if p in NEED}
CLEAN='highpass=f=60'   # no noise reduction: it adds a watery 'grain' to clean studio voices
RB=':formant=preserved:pitchq=quality:transients=smooth:detector=soft:phase=laminar:smoothing=on:window=standard'
FX={ # tempo / pitch per character (pitch never slows the speech), plus a light tone shape
 'sergeant':'',   # his natural voice: no effects
 'hype':'',       # natural voice: no effects
 'cheer':'',      # natural voice: no effects
 'zen':'',        # natural speed and voice: calm comes from the words, not stretching
 'mentor':'equalizer=f=250:t=q:w=1:g=1',
 'pro':'equalizer=f=160:t=q:w=1:g=1.5',
 'coach':'',      # natural voice: no effects
}
def proc(pack,ph,si,o,l,squeeze=1.0):
    src=SOURCES[si][1]
    f=CLEAN+(','+FX[pack] if FX[pack] else '')+(f',atempo={squeeze:.3f}' if squeeze>1.01 else '')
    r=subprocess.run(['ffmpeg','-loglevel','error','-i','-','-af',f,'-ac','1','-ar','24000','-f','f32le','-'],input=src[o:o+l],capture_output=True)
    x=np.frombuffer(r.stdout,np.float32).copy()
    if not len(x): print('FAIL',pack,ph,r.stderr[:200]); return pack,ph,None
    fr=x[:len(x)//240*240].reshape(-1,240); e=np.sqrt((fr**2).mean(1)); v=e[e>e.max()*0.2]
    g=TARGET/max(np.sqrt((v**2).mean()),1e-4); x*=g
    pk=np.abs(x).max()
    if pk>0.92: x*=0.92/pk
    r=subprocess.run(['ffmpeg','-loglevel','error','-f','f32le','-ar','24000','-ac','1','-i','-','-b:a','64k','-f','mp3','-'],input=x.tobytes(),capture_output=True)
    return pack,ph,r.stdout
only=[a for a in sys.argv[1:] if not a.endswith('.bin')] or [p for p in H if p in FX]
for pack in only:
    with ThreadPoolExecutor(4) as ex: res=list(ex.map(lambda kv: proc(pack,kv[0],*kv[1]), H[pack].items()))
    # Some recordings drag the last word out ("Set 1 of threeeee"). Compare each clip with others of the
    # same pattern (numbers ignored) and tighten any that run much longer than their siblings.
    import re, statistics
    def spoken(mp3):
        x=np.frombuffer(subprocess.run(['ffmpeg','-loglevel','error','-i','-','-f','f32le','-ac','1','-ar','24000','-'],input=mp3,capture_output=True).stdout,np.float32)
        a=np.abs(x); t=max(.01,a.max()*.03); nz=np.where(a>t)[0]; return (nz[-1]-nz[0])/24000 if len(nz) else 0
    durs={ph:spoken(m) for _,ph,m in res if m}
    groups={}
    for ph in durs:
        if re.search(r'\d',ph): groups.setdefault(re.sub(r'[\d.]+','#',ph),[]).append(ph)
    fixed=0
    for g,phs in groups.items():
        if len(phs)<3: continue
        med=statistics.median(durs[p] for p in phs)
        for p in phs:
            if durs[p]>med*1.3:
                k=[i for i,r in enumerate(res) if r[1]==p][0]
                res[k]=proc(pack,p,*H[pack][p],squeeze=min(1.6,durs[p]/(med*1.1))); fixed+=1
    print(pack,'tightened',fixed,'drawn-out clips',flush=True)
    blob=bytearray(); idx={}
    for _,ph,mp3 in res:
        if mp3: idx[ph]=[len(blob),len(mp3)]; blob+=mp3
    os.makedirs('/home/claude/agon/voices',exist_ok=True)
    open(f'/home/claude/agon/voices/{pack}.mp3','wb').write(blob); json.dump(idx,open(f'/home/claude/agon/voices/{pack}.json','w'))
    print(pack,len(idx),'of',len(NEED[pack]),'phrases',len(blob)//1024,'KB',flush=True)
