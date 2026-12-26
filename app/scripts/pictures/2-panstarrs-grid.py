import re,json,concurrent.futures as cf,urllib.request as u
B="https://stpubdata.s3.amazonaws.com/"; P="panstarrs/ps1/public/rings.v3.skycell/"
def get(url,rng=None):
    for k in range(4):
        try: return u.urlopen(u.Request(url,headers={"Range":f"bytes=0-{rng}"} if rng else {}),timeout=60).read()
        except Exception as e:
            if getattr(e,'code',0)==404: return None
def ls(p):
    out=[];tok=""
    while 1:
        from urllib.parse import quote
        t=get(B+f"?list-type=2&delimiter=/&prefix={p}"+(f"&continuation-token={quote(tok,safe='')}" if tok else "")).decode()
        out+=re.findall(r"<CommonPrefixes><Prefix>([^<]*)",t); m=re.search(r"<NextContinuationToken>([^<]*)",t)
        if not m: return out
        tok=m[1]
def hdr(pc,sc):
    b=get(B+P+f"{pc}/{sc}/rings.v3.skycell.{pc}.{sc}.stk.r.unconv.fits",40000)
    if not b: return None
    t=b.decode('latin1'); h={}
    for k in ("CRVAL1","CRVAL2","CRPIX1","CRPIX2","CDELT1","CDELT2","ZNAXIS1","ZNAXIS2","PC001001","PC002002"):
        m=re.search(k+r"\s*=\s*([-+\d.Ee]+)",t); h[k]=float(m[1]) if m else None
    return h
if __name__=="__main__":
    cells=[x.rstrip('/').split('/')[-1] for x in ls(P)]; print(len(cells))
    print(hdr("1782","050"),hdr("1782","051"),hdr("1782","060"),sep="\n")
    def one(c):
        for s in ("050","055","044","000","099"):
            h=hdr(c,s)
            if h: return c,s,h
    with cf.ThreadPoolExecutor(40) as ex: r=[x for x in ex.map(one,cells) if x]
    json.dump(r,open("grid.json","w")); print(len(r))
