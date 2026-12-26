import json,re,collections
raw=open('cred.md').read(); i=raw.index("\t4.5 All messiers"); sec=re.split(r"\n\s*(?=4\.\d+\w? )",raw[i:]);
lic={}
norm=lambda s:re.sub(r"[^A-Z0-9]","",s.upper())
def short(l):
    l=l.strip()
    if re.search("public domain",l,re.I) : return "Public domain"
    if "CC0" in l: return "CC0"
    m=re.search(r"Creative Commons Attribution(-?\s?Share ?-?Alike)? ?(\d\.\d)",l)
    if m: return f"CC BY{'-SA' if m[1] else ''} {m[2]}"
    return None
for s in sec:
    s1=re.sub(r"\s+"," ",s); m=re.search(r"License: (.*)$",s1); l=short(m[1]) if m else None
    m2=re.match(r"4\.\d+\w? (?:The )?Images? of (.*?) from ",s1+" from ")
    if "This image file" in s1: m2=None
    if not m2: m2=re.match(r"4\.\d+\w? Images? of (.*?)(?: This image| License)",s1)
    if not m2: continue
    au=re.search(r" from (.*?)(?: https?://| License:|$)",s1); 
    for o in re.split(r",+\s*| and ",m2[1]):
        o=re.sub(r"^the ","",o.strip())
        if o: lic.setdefault(norm(o),[]).append((l,(au[1] if au else "")[:140]))
json.dump(lic,open('lic.json','w'),indent=0)
lic["M31"]=[("CC BY 3.0","HG731GZ")]
t=json.loads(open('tex.json').read(),strict=False)["subTiles"]
cat=json.load(open('/path/to/hadley-ecliptic/app/data/catalog.json'))["dso"]
print(cat[600]); 
def key(u):
    b=u.rsplit('.',1)[0].lower(); m=re.match(r"(m|n|ic|sh2-)(\d+)",b)
    return (dict(m='M',n='NGC',ic='IC').get(m[1],m[1].upper()),m[2]) if m else None
have={}; miss=[]
for x in t:
    k=key(x["imageUrl"]); 
    if not k: continue
    kk=k[0]+k[1]; L=[a for a in lic.get(kk,[]) if a[0]]; c=x.get("imageCredits",{}).get("short")
    # the Grasslands pictures are the default for Messier objects
    if not L and k[0]=='M' and c=="Grasslands Observatory": L=[("Free use with credit",c)]
    if L: have[kk]=(x["imageUrl"],c or L[0][1],L[0][0])
    else: miss.append((x["imageUrl"],c))
print(len(have),len(miss)); print(miss)
json.dump(have,open('have.json','w'))
ids=lambda d:[w.replace(" ","") for f in d[:3] for w in str(f).split(", ") if re.match(r"(M|NGC|IC) ?\d",w)]
n=sum(any(i in have for i in ids(d)) for d in cat); print("catalogue with picture",n,len(cat))
print("Messier without",[d[0] for d in cat if str(d[0]).startswith("M ") and not any(i in have for i in ids(d))])
