"""Makes the four background loops from the recordings in SOURCES.md (high-quality MP3 previews, saved as <id>.mp3).
Needs numpy and soundfile. Run in the folder with the recordings; the loops go to out/. The last lines print measurements."""
import numpy as np, soundfile as sf, hashlib, json, os
R=48000; HEAD=R*150//1000
db=lambda v:20*np.log10(max(float(v),1e-9)); lin=lambda d:10**(d/20)
def eq(x,g):
    X=np.fft.rfft(x); return np.fft.irfft(X*g(np.fft.rfftfreq(len(x),1/R)),len(x))
hp=lambda c:(lambda f:1/np.sqrt(1+(c/np.maximum(f,1e-3))**8))
phone=lambda x:eq(x,hp(300))
def load(f):
    x,r=sf.read(f); m=x.mean(1)
    if r!=R:
        n=len(m)*R//r//2*2; m=m[:n*r//R]; X=np.fft.rfft(m); Y=np.zeros(n//2+1,complex); Y[:len(X)]=X; m=np.fft.irfft(Y,n)*n/len(m)
    return m
def smooth(x,w):  # centred average with even edges
    w=int(w)|1; c=np.cumsum(np.pad(x,(w//2+1,w//2),'reflect')); return (c[w:]-c[:-w])/w
def level(x,ref,sec,most=8):
    env=np.sqrt(np.maximum(smooth(smooth(ref**2,sec*R),sec*R/2),1e-12)); g=np.median(env)/env
    return x*np.clip(g,lin(-most),lin(most))
def loop(x,fade,search=0):
    """The end runs into the beginning over `fade` seconds. For a steady tone the end is moved until both are in step."""
    n=int(fade*R); a=x[:n]; best=(0,0.)
    if search:
        z=x[len(x)-n-search+1:]; L=1<<int(np.ceil(np.log2(len(z)+n)))
        dots=np.fft.irfft(np.fft.rfft(z,L)*np.conj(np.fft.rfft(a,L)),L)[:search]
        e=np.concatenate([[0],np.cumsum(z*z)]); r=dots/np.sqrt((a@a)*(e[n:n+search]-e[:search])); i=int(r.argmax()); best=(search-1-i,float(r[i]))
    k,c=best; b=x[len(x)-n-k:len(x)-k]; t=(np.arange(n)+.5)/n; up=np.sin(np.pi/2*t); down=np.cos(np.pi/2*t)
    j=(a*up+b*down)/np.sqrt(1+2*c*up*down)
    return np.concatenate([j,x[n:len(x)-n-k]]),c
def limit(x,top):
    """Look-ahead limiter on the closed loop: 6 ms, no steps in the gain."""
    w=int(.006*R)|1; p=np.concatenate([x[-w*4:],x,x[:w*4]]); need=np.minimum(1,top/np.maximum(abs(p),1e-9))
    v=np.lib.stride_tricks.sliding_window_view(np.pad(need,w//2,mode='edge'),w).min(1); g=smooth(v,w)
    y=(p*g)[w*4:-w*4]; return y,db(g.min())
TOP=lin(-7.6)
SET=dict(
 amb_rain =dict(src='399072',cut=(2,190),low=70,fade=8,phone=-24.5),
 amb_waves=dict(src='578524',cut=(.3,179.4),low=60,fade=6,phone=-26),
 amb_drone=dict(src='129219',cut=(48,204),low=60,fade=6,tone=True,rms=-13.5),
 bgm_dawn =dict(src='567730',cut=(5,190),low=70,fade=8,phone=-25.5))
os.makedirs('out',exist_ok=True); info={}
for name,s in SET.items():
    x=load(s['src']+'.mp3'); x=eq(x,hp(s['low'])); x=x[int(s['cut'][0]*R):int(s['cut'][1]*R)]
    if s.get('tone'):
        x=eq(x,lambda f:1+(lin(6)-1)/(1+(260/np.maximum(f,1e-3))**6)); x=level(x,x,5)
    elif name!='amb_waves': x=level(x,phone(x),20)
    y,c=loop(x,s['fade'],search=R*25 if s.get('tone') else 0)
    y-=y.mean(); y*=lin(s['phone'])/phone(y).std() if 'phone' in s else lin(s['rms'])/y.std()
    y,cut=limit(y,TOP)
    out=np.concatenate([y,y[:HEAD]]); f='out/'+name+'.ogg'
    with sf.SoundFile(f,'w',R,1,format='OGG',subtype='VORBIS',compression_level=.7 if name!='amb_drone' else .6) as h:
        for i in range(0,len(out),R): h.write(out[i:i+R])
    z,_=sf.read(f); half=R//2; ph=phone(z[:len(y)])
    # The join as it is heard: twice around, against the usual change from one quarter second to the next.
    w=np.concatenate([y,y]); e=np.array([db(w[i:i+R//4].std()) for i in range(0,len(w)-R//4,R//4)]); q=len(e)//2
    print(name,'sec',round(len(y)/R,2),'KB',os.path.getsize(f)//1024,'same length',len(z)==len(out),'corr',round(c,3),'limit',round(cut,1),
      'rms',round(db(z.std()),1),'phone',round(db(ph.std()),1),'loudest half',round(max(db(ph[i:i+half].std()) for i in range(0,len(ph)-half,half)),1),
      'peak',round(db(abs(z).max()),1),'join',np.round(e[q-3:q+4],1),'step p95',round(float(np.percentile(abs(np.diff(e)),95)),1),
      'sample jump',round(float(abs(y[0]-y[-1])),4),'max',round(float(abs(np.diff(y)).max()),4))
