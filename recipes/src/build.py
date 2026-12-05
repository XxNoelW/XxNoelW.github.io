import json,glob,re,sys,os
here=os.path.dirname(os.path.abspath(__file__))
def parse(path,tab):
    out=[];cur=None;mode=None
    for line in open(path,encoding='utf-8'):
        line=line.rstrip('\n').strip()
        if line.startswith('@'):
            f=[x.strip() for x in line[1:].split('|')]
            assert len(f) in (6,7) and f[5] in ('Közepes','Nehéz','Mester'),(path,line)
            cur={'name':f[0],'group':f[1],'kind':f[2],'time':int(f[3]),'serves':int(f[4]),'level':f[5],'wiki':(f[6] if len(f)>6 else ''),'tab':tab,'ing':[],'steps':[],'tips':[]};out.append(cur);mode='ing'
        elif line=='=':mode='steps'
        elif line.startswith('!') and cur:cur['tips'].append(line[1:].strip())
        elif line and cur:cur[mode].append(line)
    return out
R=[]
for tab in ['breakfast','lunch','dessert']:
    for p in sorted(glob.glob(os.path.join(here,'hu_'+tab+'*.txt'))):R+=parse(p,tab)
names=[r['name'].lower() for r in R];dup={n for n in names if names.count(n)>1}
bad=[r['name'] for r in R if len(r['ing'])<2 or len(r['steps'])<1]
for i,r in enumerate(R):r['id']='b%d'%i
if __name__=='__main__' and '--stats' in sys.argv:
    from collections import Counter
    print('total',len(R),Counter(r['tab'] for r in R));print('dups',dup);print('bad',bad)
    print(Counter(r['kind'] for r in R));print(Counter(r['level'] for r in R));print('tips',sum(len(r['tips']) for r in R))
    for t in ['breakfast','lunch','dessert']:print(t,Counter(r['group'] for r in R if r['tab']==t))
    sys.exit()
tpl=open(os.path.join(here,'template.html'),encoding='utf-8').read().replace('/*APP*/',open(os.path.join(here,'art.js'),encoding='utf-8').read()+open(os.path.join(here,'app.js'),encoding='utf-8').read())
data=json.dumps(R,ensure_ascii=False,separators=(',',':')).replace('</','<\\/')
assert '__RECIPES__' in tpl
open(os.path.join(here,'..','index.html'),'w',encoding='utf-8').write(tpl.replace('__RECIPES__',data))
print('built',len(R),'recipes')
