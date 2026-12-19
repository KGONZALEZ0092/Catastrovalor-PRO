import json, statistics, sys
pr=json.load(open('work/precios.json')); alq=json.load(open('../../data/alquiler.json'))
def ratio(pc, key):
    p=pr['prov'].get(pc); a=alq['prov'].get(pc)
    return p[0]/a[key] if p and a and a.get(key) else None
def est(code):
    a=alq['muni'].get(code)
    if not a: return None
    pc=code[:2]
    if a.get('vc') is not None and ratio(pc,'vc'): return a['vc']*ratio(pc,'vc')
    if a.get('vu') is not None and ratio(pc,'vu'): return a['vu']*ratio(pc,'vu')
    return None
errs=[]
for code,v in pr['muni'].items():
    e=est(code)
    if e: errs.append((e-v[0])/v[0]*100)
errs.sort()
print('validación n',len(errs),'mediana error abs %',round(statistics.median(abs(x) for x in errs),1),'p25/p75 error %',round(errs[len(errs)//4],1),round(errs[3*len(errs)//4],1))
if len(sys.argv)>1:
    geo=json.load(open(sys.argv[1])); n={'o':0,'e':0,'p':0}
    for f in geo['features']:
        c=f['properties']['c']; m=pr['muni'].get(c)
        if m: f['properties'].update(v=m[0],y=m[1],k='o'); n['o']+=1; continue
        e=est(c)
        if e: f['properties'].update(v=round(e),k='e'); n['e']+=1; continue
        p=pr['prov'].get(c[:2])
        if p: f['properties'].update(v=p[0],k='p'); n['p']+=1
    print(n)
    s=json.dumps(geo,separators=(',',':'),ensure_ascii=False); open(sys.argv[2],'w').write(s); print('MB',round(len(s)/1e6,2))
