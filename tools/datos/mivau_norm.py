import re, unicodedata
def norm(s):
    s=unicodedata.normalize('NFKD',str(s)).encode('ascii','ignore').decode().lower().strip()
    m=re.match(r'^(.*)\(([^)]*)\)\s*$',s)
    if m: s=m.group(2)+' '+m.group(1)
    s=re.sub(r"[^a-z0-9]+",' ',s)
    toks=[t for t in s.split() if t not in ('el','la','los','las','l','les','o','a','os','as','s','de','del','d','i','y')]
    return ''.join(toks)
