import json,sys,os,numpy as np
from PIL import Image
from scipy.ndimage import grey_dilation,gaussian_filter,label
T={t[0]:t for t in json.load(open('t.json'))}
def render(name):
    c=np.load(f"out/{name}.npy").astype(float); kind=T[name][4]; neb="ebula" in kind or "emnant" in kind; gal="Gal" in kind
    # Where an edge has no data, a smaller square around the object is shown.
    ok=np.isfinite(c).all(0); N=ok.shape[0]; h=N//2; rows=[abs(k-h) for k in range(N) if ok[k].mean()<.2]+[abs(k-h) for k in range(N) if ok[:,k].mean()<.2]
    if rows and min(rows)>60: h=min(rows)-1; c=c[:,N//2-h:N//2+h,N//2-h:N//2+h]
    g,r,i=c; bad=~np.isfinite(c).all(0)
    L,n=label(bad); sz=np.bincount(L.ravel()); small=bad&(sz[L]<400)
    f=[x-np.nanpercentile(x,12 if neb else 40 if gal else 25) for x in(g,r,i)]
    f=[np.where(np.isfinite(x),x,0) for x in f]
    if neb: R,G_,B=f[2]*.35+f[1]*.8,(f[0]+f[1])*.45,f[0]*1.15
    else: R,G_,B=f[2]*.95,f[1]*1.05,f[0]*1.45
    I=np.maximum((R+G_+B)/3,0)
    if gal:
        # The survey's own sky subtraction upsets the colours of large galaxies, so only their overall trend is kept.
        q=[gaussian_filter(np.maximum(x,0),2.2) for x in(R,G_,B)]; m=sum(q)/3+1e-9; noise0=np.median(np.abs(I-np.median(I)))*1.48
        w=np.clip(m/(noise0*4+1e-9),0,1); warm=np.clip((q[0]-q[2])/m,-.5,.7)*.45*w+.04; R,G_,B=I*(1+warm*.55),I*(1+warm*.05),I*(1-warm*.75)
    noise=np.median(np.abs(I-np.median(I)))*1.48; hi=np.percentile(I[~bad],99.85 if name=="M1" else 99.6 if neb else 99.3); lo=noise*(1.2 if gal else 1.5 if neb else .6)
    J=np.maximum(I-lo,0); Q=3 if name=="M1" else 7; S=max(hi/6,noise*3)
    k=np.arcsinh(Q*J/S)/np.arcsinh(Q*max(hi,noise*8)/S)/np.maximum(I,1e-9)
    im=np.stack([R*k,G_*k,B*k],-1); im=np.maximum(im,0); m=im.max(-1,keepdims=True); im=np.where(m>1,im/np.maximum(m,1e-9),im)
    lum=im.mean(-1,keepdims=True); im=lum+(im-lum)*(1.1 if neb else 1.2)
    im[bad]=0
    # Small holes are the middles of stars too bright for the survey, so they take the light around them.
    im[small]=grey_dilation(im,(17,17,1))[small]
    return Image.fromarray((np.clip(im*.97+.025,0,1)*255).astype("u1"))
