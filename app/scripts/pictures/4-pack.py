import json,os,sys; sys.path.insert(0,'/tmp/ps1'); os.chdir('/tmp/ps1')
from render2 import render,T,np,Image
O='/path/to/hadley-ecliptic/app/data/pictures/'; C={}
def put(im,k,cr,li):
    s=min(im.size); w,h=im.size; f=360/max(w,h); im=im.convert("RGB"); 
    if f<1: im=im.resize((max(1,round(w*f)),max(1,round(h*f))),Image.LANCZOS)
    im.save(O+k+".webp",quality=78,method=6); C[k]=[cr.strip().rstrip("."),li]
h=json.load(open('/tmp/src/have.json')); cat=json.load(open(O+'../catalog.json'))['dso']
import re
GRASS="Images courtesy of Tim Hunter and James McGaha, Grasslands Observatory at http://www.3towers.com" # the wording that they ask for
def credit(t):
    c=re.sub(r",? ?(post-processing|Image processing): Sun Shuwei","",t); by="; processed by Sun Shuwei" if "Sun Shuwei" in t and c.strip() not in("Sun Shuwei","SunShuwei") else ""
    if "Pan-STARRS1" in c: c="Pan-STARRS1 Surveys"
    if "published by" in c and "http" not in c: c=c.split("published by ")[1].removesuffix(" at"); by="; processed by Sun Shuwei"
    m=re.search(r"published by (.*?) at (https?://\S+)",c); c=f"{m[1]}, {m[2].rstrip('.')}" if m else c
    c=re.sub("^Credit Line and Copyright ","",c.strip()).replace("Th?ne","Thöne").rstrip(".")
    return GRASS if "Grasslands" in c else c+by
for d in cat:
    ids=[w.replace(" ","") for f in d[:3] for w in str(f).split(", ") if re.match(r"(M|NGC|IC) ?\d",w)]
    k=d[0].replace(" ",""); hit=next((h[i] for i in ids if i in h),None)
    if k=="M45": hit=("pleiades.png","HG731GZ","CC BY 3.0")
    if not hit: continue
    f='/tmp/src/tex/'+hit[0]
    if not os.path.exists(f):
        import urllib.request as u; open(f,'wb').write(u.urlopen('https://raw.githubusercontent.com/Stellarium/stellarium/master/nebulae/default/'+hit[0]).read())
    im=Image.open(f); 
    if im.mode in("RGBA","LA","P"): im=im.convert("RGBA"); b=Image.new("RGBA",im.size,(0,0,0,255)); b.alpha_composite(im); im=b
    c=credit(hit[1])
    put(im,k,c,hit[2])
skip={"NGC7006","NGC5363"}
for k,t in T.items():
    if k in skip or k in C or not os.path.exists(f'out/{k}.npy'): continue
    d=np.load(f'out/{k}.npy')
    if np.isfinite(d).all(0)[180:260,180:260].mean()<.3: print("no data",k); continue
    put(render(k),k,"Pan-STARRS1 Surveys, own processing","Public data")
# --- planets: an orthographic view of the map, lit a little from one side
import math
def ball(f,tilt,lon,N=360,R=.47,light=(-.35,-.25,.9),gain=1,flat=1):
    m=np.asarray(Image.open(f).convert("RGB")).astype(float)/255; H,W=m.shape[:2]; S=2; n=N*S; y,x=np.mgrid[0:n,0:n]; x=(x+.5-n/2)/(n*R); y=(y+.5-n/2)/(n*R)/flat
    q=x*x+y*y; on=q<1; z=np.sqrt(np.maximum(0,1-q)); t=math.radians(tilt); Y=-(y*math.cos(t)) - z*math.sin(t)*-1*0; 
    up=-y; Y=up*math.cos(t)+z*math.sin(t); Z=z*math.cos(t)-up*math.sin(t); la=np.arcsin(np.clip(Y,-1,1)); lo=np.arctan2(x,Z)+math.radians(lon)
    u=((lo/(2*np.pi)+.5)%1*W).astype(int)%W; v=np.clip(((.5-la/np.pi)*H).astype(int),0,H-1); L=np.array(light)/np.linalg.norm(light); s=np.clip(x*L[0]+y*L[1]+z*L[2],0,1)**.7
    im=m[v,u]*s[...,None]*gain; im[~on]=0; return im,on,x,y,S
def save(im,k,cr,li): put(Image.fromarray((np.clip(im,0,1)*255).astype("u1")).resize((360,360),Image.LANCZOS),k,cr,li)
P="Oleg Pluton"; X='/tmp/src/tex_'
save(ball(X+'moon.png',0,0,light=(0,0,1),gain=1.15)[0],"Moon","map by Ruslan Kabatsayev from NASA LRO data","CC BY-SA 4.0")
for k,t,l,c,li in (("Mercury",0,60,P,"CC BY 4.0"),("Venus",0,0,P,"CC BY 4.0"),("Mars",20,-60,"NASA/JPL-Caltech","Free use with credit"),("Jupiter",3,-60,"NASA 3D Resources","Public domain"),("Uranus",60,0,P,"CC BY 4.0"),("Neptune",-20,0,P,"CC BY 4.0")):
    save(ball(X+k.lower()+'.png',t,l,flat=.94 if k=="Jupiter" else 1,gain=1.1)[0],k,c if "NASA" in c else "map by "+c,li)
save(ball(X+'sun.png',0,0,light=(0,0,1),gain=1.05)[0],"Sun","map by Ruslan Kabatsayev from NASA SDO data","CC BY-SA 4.0")
# Saturn with its rings, seen from 20 degrees above them
im,on,x,y,S=ball(X+'saturn.png',20,0,R=.2,flat=.92,gain=1.1); y*=.92; t=math.radians(20); rr=np.asarray(Image.open(X+'saturn_rings_radial.png').convert("RGBA")).astype(float)/255; rr=rr[rr.shape[0]//2]
print("ring",rr.shape); rad=np.hypot(x,y/math.sin(t)); a,b=74500/60268,140220/60268; q=(rad-a)/(b-a); I=(q>=0)&(q<1); c=rr[np.clip((q*len(rr)).astype(int),0,len(rr)-1)]; al=c[...,3]*I
front=y>0; vis=I&(front|~on); al=np.where(vis,al,0)[...,None]; im=im*(1-al)+c[...,:3]*al; ang=math.radians(-12)
save(np.asarray(Image.fromarray((np.clip(im,0,1)*255).astype("u1")).rotate(12,Image.BICUBIC))/255.,"Saturn","map by "+P,"CC BY 4.0")
json.dump(C,open(O+'credits.json','w'),ensure_ascii=False,indent=0); print(len(C)); S=0
