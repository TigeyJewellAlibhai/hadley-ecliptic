import json,sys,os,math,io,concurrent.futures as cf,numpy as np,urllib.request as u
from astropy.io import fits
from PIL import Image
import warnings; warnings.filterwarnings("ignore")
G=json.load(open("grid.json")); D=math.pi/180; PIX=0.25/3600; B="https://stpubdata.s3.amazonaws.com/panstarrs/ps1/public/rings.v3.skycell/"
def tan(ra,de,r0,d0):
    a=(ra-r0)*D; d,e=de*D,d0*D; c=math.sin(e)*math.sin(d)+math.cos(e)*math.cos(d)*math.cos(a)
    return math.cos(d)*math.sin(a)/c/D,(math.cos(e)*math.sin(d)-math.sin(e)*math.cos(d)*math.cos(a))/c/D,c
def fetch(url):
    for k in range(4):
        try: return u.urlopen(url,timeout=120).read()
        except Exception as e:
            if getattr(e,"code",0)==404: return None
OUT=440
def make(o):
    name,ra,de,size,neb=o; fn=f"out/{name}.npy"
    if os.path.exists(fn): return name
    c=max(G,key=lambda g:tan(ra,de,g[2]["CRVAL1"],g[2]["CRVAL2"])[2]); pc,s,h=c; ys,xs=int(s[1]),int(s[2])
    x,e,_=tan(ra,de,h["CRVAL1"],h["CRVAL2"]); sx,sy=h["ZNAXIS1"]-480,h["ZNAXIS2"]-480
    # pixel in the whole projection cell, counted from skycell 000
    px=h["CRPIX1"]+xs*sx - x/PIX; py=h["CRPIX2"]+ys*sy + e/PIX
    n=int(size/60/PIX); b=max(1,round(n/OUT)); n=OUT*b; x0,y0=int(px-n/2),int(py-n/2)
    cube=np.full((3,OUT,OUT),np.nan)
    cells=[(j,i) for j in range(10) for i in range(10) if i*sx<x0+n and i*sx+h["ZNAXIS1"]>x0 and j*sy<y0+n and j*sy+h["ZNAXIS2"]>y0]
    for bi,band in enumerate("gri"):
        acc=np.zeros((OUT,OUT)); cnt=np.zeros((OUT,OUT))
        def one(ji):
            j,i=ji; d=fetch(f"{B}{pc}/0{j}{i}/rings.v3.skycell.{pc}.0{j}{i}.stk.{band}.unconv.fits"); 
            return ji,d
        with cf.ThreadPoolExecutor(3) as ex:
            for (j,i),d in ex.map(one,cells):
                if not d: continue
                hd=fits.open(io.BytesIO(d))[1]; v=hd.data.astype("f4"); q=hd.header; v=q["BOFFSET"]+q["BSOFTEN"]*2*np.sinh(v/1.0857362); v/=q["EXPTIME"]
                H,W=v.shape; X=int(i*sx)-x0; Y=int(j*sy)-y0
                xa,ya=max(0,X),max(0,Y); xb,yb=min(n,X+W),min(n,Y+H)
                if xb<=xa or yb<=ya: continue
                xa=-(-xa//b)*b; ya=-(-ya//b)*b; xb=xb//b*b; yb=yb//b*b
                w=v[ya-Y:yb-Y,xa-X:xb-X].reshape((yb-ya)//b,b,(xb-xa)//b,b); ok=np.isfinite(w); 
                acc[ya//b:yb//b,xa//b:xb//b]+=np.where(ok,w,0).sum((1,3)); cnt[ya//b:yb//b,xa//b:xb//b]+=ok.sum((1,3))
        cube[bi]=np.where(cnt>0,acc/np.maximum(cnt,1),np.nan)
    np.save(fn,cube[:,::-1]); return name
if __name__=="__main__":
    os.makedirs("out",exist_ok=True); T=json.load(open(sys.argv[1]))
    with cf.ProcessPoolExecutor(4) as ex:
        fs={ex.submit(make,o):o[0] for o in T}
        for f in cf.as_completed(fs):
            try: print("ok",f.result(),flush=True)
            except Exception as e: print("fail",fs[f],repr(e)[:200],flush=True)
