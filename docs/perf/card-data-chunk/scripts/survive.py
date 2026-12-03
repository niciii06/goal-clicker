import os,sys,gzip
S=sys.argv[1]
def files(d):
    r={}
    base=os.path.join(S,d,'dist/client/_next/static')
    for root,_,fs in os.walk(base):
        for f in fs:
            if f.endswith(('.js','.css')):
                p=os.path.join(root,f); r[os.path.relpath(p,base)]=len(gzip.compress(open(p,'rb').read(),6))
    return r
pairs=[a.split(':') for a in sys.argv[2:]]
for label,prev,cur in pairs:
    a,b=files(prev),files(cur)
    new=sorted(set(b)-set(a)); kept=set(b)&set(a)
    big=sorted(b,key=lambda k:-b[k])[:3]
    print(f"{label}: {prev} -> {cur}: {len(b)} files, kept {len(kept)} ({sum(b[k] for k in kept)/1024:.1f} KiB), new {len(new)} ({sum(b[k] for k in new)/1024:.1f} KiB gzip)")
    print("   largest:", ", ".join(f"{k.split('/')[-1]} {b[k]/1024:.0f}K {'kept' if k in kept else 'NEW'}" for k in big))
