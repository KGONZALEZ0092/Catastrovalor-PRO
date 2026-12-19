import json, sys, re
sys.path.insert(0,__import__('os').path.dirname(__file__))
from mivau_norm import norm
mv=json.load(open('work/mivau.json'))
rt=json.load(open('work/renta_municipios.json'))
byprov={}; glob={}
for code,o in rt.items():
    names=[o['n']]+[x for x in re.split(r'[/]', o['n'])]
    for nm in names:
        k=norm(nm)
        byprov.setdefault(code[:2],{})[k]=code
        glob.setdefault(k,set()).add(code)
ALIAS={'mahon':'07032','santaeulaliario':'07054','santacolomagramanet':'08245','santacruzdetenerife':'38038','sanvicenteraspeig':'03122','javeaxabia':'03082','almunecar':'18017','palmamallorca':'07040','vitoria':'01059'}
muni={}; miss=[]
for m in mv['munis']:
    code=ALIAS.get(m['key']) or byprov.get(m['prov'],{}).get(m['key'])
    if not code:
        for part in [m['name']]+m['name'].split('/'):
            c=glob.get(norm(part),set())
            if len(c)==1: code=next(iter(c)); break
    if not code: miss.append((m['prov'],m['name'],m['key'])); continue
    muni[code]=[m['v'],m['yoy'],m['t'],rt[code]['n'] if code in rt else m['name']]
print('emparejados',len(muni),'sin emparejar',miss,file=sys.stderr)
years=[o.get('y') for o in rt.values() if o.get('y')]
year=max(years)
out={'periodo':'2.º trimestre de 2026','fuente':'Ministerio de Vivienda y Agenda Urbana · Valor tasado de la vivienda libre','nac':mv['nac'],'prov':mv['prov'],'muni':muni}
json.dump(out,open('work/precios.json','w'),ensure_ascii=False,separators=(',',':'))
renta={'year':year,'fuente':'INE · Atlas de Distribución de Renta de los Hogares','nac':{'h':40605,'p':15948},'muni':{c:[o.get('h'),o.get('p')] for c,o in rt.items() if o.get('h') and o.get('y')==year}}
json.dump(renta,open('work/renta.json','w'),ensure_ascii=False,separators=(',',':'))
print('renta munis',len(renta['muni']),'year',year,file=sys.stderr)
