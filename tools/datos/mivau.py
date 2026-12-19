import xlrd, json, re, unicodedata, sys
X='work/xls/'
PROV={'01':'Araba/Alava','02':'Albacete','03':'Alicante','04':'Almería','05':'Ávila','06':'Badajoz','07':'Balears (Illes)','08':'Barcelona','09':'Burgos','10':'Cáceres','11':'Cádiz','12':'Castellón','13':'Ciudad Real','14':'Córdoba','15':'Coruña (A)','16':'Cuenca','17':'Girona','18':'Granada','19':'Guadalajara','20':'Gipuzkoa','21':'Huelva','22':'Huesca','23':'Jaén','24':'León','25':'Lleida','26':'Rioja (La)','27':'Lugo','28':'Madrid','29':'Málaga','30':'Murcia','31':'Navarra','32':'Ourense','33':'Asturias','34':'Palencia','35':'Palmas (Las)','36':'Pontevedra','37':'Salamanca','38':'Santa Cruz de Tenerife','39':'Cantabria','40':'Segovia','41':'Sevilla','42':'Soria','43':'Tarragona','44':'Teruel','45':'Toledo','46':'Valencia','47':'Valladolid','48':'Bizkaia','49':'Zamora','50':'Zaragoza','51':'Ceuta','52':'Melilla'}
def norm(s):
    s=unicodedata.normalize('NFKD',str(s)).encode('ascii','ignore').decode().lower().strip()
    m=re.match(r'^(.*)\(([^)]*)\)\s*$',s)
    if m: s=m.group(2)+' '+m.group(1)
    s=re.sub(r"[^a-z0-9]+",' ',s)
    toks=[t for t in s.split() if t not in ('el','la','los','las','l','les','o','a','os','as','s','de','del','d','i','y')]
    return ''.join(toks)
num=lambda v: float(v) if isinstance(v,(int,float)) or re.match(r'^-?\d+(\.\d+)?$',str(v).strip()) else None
# Provincias (tabla 1, último bloque)
b=xlrd.open_workbook(X+'35101000.xls'); sh=b.sheet_by_name('2023, 2024, 2025, 2026')
pkeys={norm(v):k for k,v in PROV.items()}
pkeys[norm('Alicante/Alacant')]='03'; pkeys[norm('Castellón/Castelló')]='12'; pkeys[norm('Valencia/València')]='46'
pkeys[norm('Madrid (Comunidad de)')]='28'; pkeys[norm('Murcia (Región de)')]='30'; pkeys[norm('Navarra (Comunidad Foral de)')]='31'
pkeys[norm('Asturias (Principado de)')]='33'; pkeys[norm('Cantabria')]='39'; pkeys[norm('Rioja (La)')]='26'; pkeys[norm('Balears (Illes)')]='07'
prov={}; nac=None
pkeys[norm('Santa Cruz de')]='38'; pkeys[norm('Tenerife')]='38'; pkeys[norm('Valladodid')]='47'; pkeys[norm('Santa Cruz de Tenerife')]='38'
for r in range(14, sh.nrows):
    name=str(sh.cell_value(r,1)).strip()
    if not name: continue
    vals=[num(sh.cell_value(r,c)) for c in range(2,16)]
    last=next((v for v in reversed(vals) if v is not None),None)
    yoy=num(sh.cell_value(r,17))
    if name.upper().startswith('TOTAL NACIONAL'): nac=[last,yoy]; continue
    k=pkeys.get(norm(name))
    if k and k not in prov: prov[k]=[round(last,1),yoy,PROV[k]]
print('provincias',len(prov),sorted(set(PROV)-set(prov)),file=sys.stderr)
# Municipios
b=xlrd.open_workbook(X+'35103500.xls')
def muni_sheet(name):
    sh=b.sheet_by_name(name); out={}; cur=None
    for r in range(17, sh.nrows):
        p=str(sh.cell_value(r,1)).strip(); m=str(sh.cell_value(r,2)).strip()
        if p: cur=p
        if not m or not cur: continue
        out[(norm(cur),norm(m))]=(m, num(sh.cell_value(r,5)), num(sh.cell_value(r,9)), cur)
    return out
now=muni_sheet('T2A2026'); prev=muni_sheet('T2A2025')
munis=[]
for k,(m,v,t,p) in now.items():
    if v is None: continue
    pv=prev.get(k,(None,None))[1]
    pk=pkeys.get(k[0])
    munis.append({'prov':pk,'provName':p,'name':m,'key':k[1],'v':round(v,1),'yoy':round((v/pv-1)*100,1) if pv else None,'t':int(t) if t else None})
print('municipios',len(munis),'sin provincia',sorted(set(m['provName'] for m in munis if not m['prov'])),file=sys.stderr)
json.dump({'nac':nac,'prov':prov,'munis':munis},open('work/mivau.json','w'),ensure_ascii=False)
