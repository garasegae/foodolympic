from pathlib import Path
import numpy as np
from scipy.signal import butter,sosfilt,lfilter
from scipy.io import wavfile
import subprocess,json
root=Path(__file__).resolve().parents[1];sr=44100;dur=.18;n=round(sr*dur);t=np.arange(n)/sr;rng=np.random.default_rng(20261212)
def band(a,lo,hi):return sosfilt(butter(3,[lo,hi],fs=sr,btype='band',output='sos'),a)
def modal(freq,decay,detune=1):
 phase=2*np.pi*np.cumsum((freq*(.4+.6*np.exp(-t/.025)))*detune)/sr
 return np.sin(phase)*np.exp(-t/decay)
# Original layered sound design: elastic modes, cork/body tap, band-limited air and a brief contact transient.
body=sum((.38/k**1.45)*modal(640*k*(1+.013*k*k),.028+.006/k) for k in range(1,7))
wood=.3*np.sin(2*np.pi*920*t)*np.exp(-t/.008)+.12*np.sin(2*np.pi*1740*t)*np.exp(-t/.004)
air=band(rng.standard_normal(n),1100,8000)*(.12*np.exp(-((t-.027)/.022)**2))
snap=band(rng.standard_normal(n),1900,11000)*(.16*np.exp(-t/.0024))
recoil=.12*modal(210,.032)
x=np.tanh((body+wood+air+snap+recoil)*1.2)
x=sosfilt(butter(2,90,fs=sr,btype='high',output='sos'),x);x=sosfilt(butter(2,11500,fs=sr,btype='low',output='sos'),x)
x*=np.minimum(1,t/.0008)*np.minimum(1,(dur-t)/.012)
x-=x.mean();x*=10**(-4/20)/max(abs(x));x[-1]=0
out=root/'audio';wavfile.write(out/'sfx_launch_master.wav',sr,np.int16(np.clip(x,-1,1)*32767))
for ext,args in [('ogg',['-c:a','libvorbis','-q:a','6']),('mp3',['-c:a','libmp3lame','-b:a','192k'])]:
 subprocess.run(['ffmpeg','-v','error','-y','-i',str(out/'sfx_launch_master.wav'),'-ar','44100','-ac','1',*args,str(out/('sfx_launch.'+ext))],check=True)
report={'method':'Original procedural layered Foley-style design; elastic modal body + short wooden/cork tap + filtered air + contact transient; no third-party samples, no AI audio generation','sampleRate':sr,'channels':1,'durationSec':dur,'peakDbFS':float(20*np.log10(max(abs(x)))),'rmsDbFS':float(20*np.log10(np.sqrt(np.mean(x*x)))),'license':'Original sound design for this project; no sampled/catalog recording used','toolCost':'Local NumPy/SciPy/FFmpeg processing; no paid audio service called','previewStatus':'Sample for auditory review, not final sonic approval'}
(root/'qa/audio-check.json').write_text(json.dumps(report,indent=2));print(json.dumps(report))
