import sys,json,re,unicodedata,openpyxl
wb=openpyxl.load_workbook(sys.argv[1],read_only=True); ws=wb['Municipios']
munis=[]; provn={}
for r in ws.iter_rows(min_row=2,values_only=True):
    if r[2]: munis.append((str(r[0]),str(r[2]),r[3])); provn[str(r[0])]=r[1]
def norm(s):
    s=unicodedata.normalize('NFD',s.lower()); s=''.join(c for c in s if unicodedata.category(c)!='Mn')
    s=s.replace('’',"'").replace('`',"'")
    return re.sub(r'[^a-z0-9]+',' ',s).strip()
ART=r"(el|la|los|las|l'|l|els|les|o|a|os|as|es|sa|ses|s')"
def variants(n):
    out={n}
    for p in re.split(r'\s*/\s*',n): out.add(p)
    m=re.match(r'^(.*),\s*'+ART+r'$',n,re.I)
    if m: out.add(f"{m.group(2)} {m.group(1)}"); out.add(m.group(1))
    m=re.match(r'^'+ART+r"\s*(.+)$",n,re.I)
    if m: out.add(m.group(2))
    return {norm(x) for x in out}
pidx={}
for c,n in provn.items():
    for v in variants(n): pidx[v]=c
extra={'gerona':'17','lerida':'25','orense':'32','la coruna':'15','coruna':'15','guipuzcoa':'20','vizcaya':'48','alava':'01','islas baleares':'07','illes balears':'07','castellon':'12','valencia':'46','araba':'01','gipuzkoa':'20','bizkaia':'48','girona':'17','lleida':'25','ourense':'32','a coruna':'15','castello':'12','asturias':'33','cantabria':'39','la rioja':'26','madrid':'28','murcia':'30','navarra':'31','ceuta':'51','melilla':'52','santa cruz de tenerife':'38','las palmas':'35'}
pidx.update(extra)
midx={}
for p,c,n in munis:
    for v in variants(n): midx.setdefault((p,v),c)
for c,v in json.load(open(sys.argv[4])).items():
    for vv in variants(v['n']): midx.setdefault((c[:2],vv),c)
zonas=json.load(open(sys.argv[2])); res={}; miss=[]
ALIAS={('38','Vilaflor de Chasna'):'Vilaflor',('05','Manjabálago y Ortigosa de Rioalmar'):'Manjabálago',('06','Guadiana del Caudillo'):'Guadiana'}
for ccaa,prov,name,z in zonas:
    if ccaa and 'Navarra' in ccaa: prov='Navarra'
    pc=None
    for v in variants(prov):
        if v in pidx: pc=pidx[v]; break
    code=None
    if pc:
        name=next((v for (pp,k),v in ALIAS.items() if pp==pc and k==name),name)
        for v in variants(name):
            if (pc,v) in midx: code=midx[(pc,v)]; break
    if code: res[code]=z
    else: miss.append((prov,pc,name,z))
print('matched',len(res),'missing',len(miss),file=sys.stderr)
for m in miss: print(m,file=sys.stderr)
json.dump(res,open(sys.argv[3],'w'))
