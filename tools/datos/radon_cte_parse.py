import sys,re,json
L=open(sys.argv[1],encoding='utf-8').read().split('\n')
start=int(sys.argv[2]); end=int(sys.argv[3])
cols=None; prov=None; ccaa=None; out=[]; pend={1:None,2:None}
for ln in L[start:end]:
    if 'Nombre CCAA' in ln:
        cols=[ln.index('Nombre CCAA'),ln.index('Nombre provincias'),ln.index('Municipios Zona 1'),ln.index('Municipios Zona 2')]; continue
    if cols is None or not ln.strip(): continue
    if re.search(r'BOLETÍN|Núm\. \d|Verificable|cve: BOE|^\s*\d+\s*$',ln): continue
    # split by runs of 2+ spaces, assign by start position
    for m in re.finditer(r'\S(?:.*?\S)?(?=\s{2,}|$)',ln):
        s=m.start(); t=m.group(0).strip()
        # column: nearest col start <= s+3
        ci=min(range(4),key=lambda i:abs(cols[i]-s))
        if ci==0: ccaa=t.rstrip('.')
        elif ci==1: prov=t.rstrip('.')
        else:
            z=ci-1
            if pend[z]: t=pend[z]+' '+t; pend[z]=None
            if not t.endswith('.'): pend[z]=t; continue
            out.append([ccaa,prov,t[:-1],z])
print(len(out),file=sys.stderr)
json.dump(out,open(sys.argv[4],'w'),ensure_ascii=False)
