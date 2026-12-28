"""复现卡库设计的差分试验。默认不写任何文件。"""
from collections import Counter
from copy import deepcopy
from random import Random
import sys
from jsonschema import Draft202012Validator, ValidationError

from reference import ROOT,SCHEMA,load,compile_db,placed_card,settle

from card_lang import expression,compile_card

DB = ROOT.parents[1]/'cards.v2.json'


def check_content(db):
    old=load(ROOT/'legacy.cards.json')
    assert len(old)==len(db['cards'])==58
    for name,x in old.items():
        c=db['cards']['vc:'+str(x['id'])]
        assert c['name']==name and db['kinds'][c['kind']]==x['kind']
        assert db['rarities'][c['rarity']]['cap']==x['cap']
        assert c['trait']==(dict(activation='special',**x['trait']) if x['trait'] else None)
        assert len(c['rules'])==len(x['placement'])
        assert {str(l['level']) for l in c['levels']}==set(x['bonuses'])
        for l in c['levels']:
            assert l['stars']==l['level']
            assert {db['stats'][k]['name']:v for k,v in l['bonuses'].items()}==x['bonuses'][str(l['level'])]
    print('结构与原始数据一致，卡 / 等级 / 规则 / 有特性的卡',
          len(old),sum(len(c['levels']) for c in db['cards'].values()),
          sum(len(c['rules']) for c in db['cards'].values()),sum(bool(c['trait']) for c in db['cards'].values()))


def roundtrip(db,progs):
    tests=0
    for bindings,rules in progs.values():
        for node in bindings.values():
            assert expression(node.text(),db,bindings)==node
            tests+=1
        for _,_,when,effects in rules:
            for node in [when]+[v for pair in effects for v in pair]:
                assert expression(node.text(),db,bindings,node.kind,True)==node
                tests+=1
    print('语法树 → 规范表达式 → 语法树',tests,'项一致（含隐式 true）')


def invalid_tests(db):
    for s in ['1+'*40+'1', "tag(n8, '联携')", 'not count(n4) > 0 or self.special',
              'self | (n4.crit | n8.break) - col', '3 * (max(adj.logic) // 300)',
              "card(board, 'vc:94301') & (row | col)", '2 + (3 + 4)']:
        ast=expression(s,db,{})
        assert expression(ast.text(),db,{})==ast
    one=deepcopy(db['cards']['vc:94301'])
    bad=['count(n8.zzz) > 0','1 // 0','count(adj) * count(n8)','1 + true',
         'eval(1)', 'max(adj.will) // count(adj)', 'count(team.logic)', 'target.level',
         'sum(adj.will) / 200','card(board, \'vc:00000\')','n4 + n8','pos', 'self.stars',
         '1 < 2 < 3','9999999 * 9999999', '1.2', 'max(adj.will) >=', '__import__(1)']
    checks=[lambda x=x:expression(x,db,{}) for x in bad]
    for change in [dict(let={'a':'b','b':'a'}),dict(let={'a':'a'}),dict(let={'self':1}),
                   dict(rules=one['rules']*2),dict(let={'bonus':'target.level'}),
                   dict(rules=[dict(id='x',effects=[dict(op='addStars',to='self',value='1 - count(n4)')])])]:
        checks.append(lambda change=change:compile_card(db,{**one,**change}))
    small={**db,'cards':{'vc:94301':one}}
    checks.append(lambda:compile_db({**small,'requires':['placement.v1','traits.v1','unknown.v3']}))
    for change in [dict(kind='missing'),dict(rarity='other'),dict(levels=one['levels']*2),
                   dict(trait={**one['trait'],'effect':'{bad|int}'}),dict(extra=True),
                   dict(levels=[dict(level=1,stars=1,bonuses={'attack':0.01})]),
                   dict(rules=[dict(id='x',effects=[dict(op='script',to='self',value=1)])])]:
        checks.append(lambda change=change:compile_db({**small,'cards':{'vc:94301':{**one,**change}}}))
    for i,f in enumerate(checks):
        try:
            f()
        except (ValueError,ValidationError):
            continue
        raise AssertionError(f'反例 {i} 未拒绝')
    print('非法数据、越界和错误类型均拒绝',len(checks),'项')


def fixed(db,programs):
    units={0:0,1:3}
    players=[dict(will=w,logic=300,sense=500) for w in (199,400)]
    layout={8:'热血组合技',14:'洞察要害',2:'钢铁意志',20:'意志轰炸',13:'意志轰炸',15:'意志轰炸'}
    keys={c['name']:k for k,c in db['cards'].items()}
    cells={p:placed_card(db,keys[n],1) for p,n in layout.items()}
    key=keys['热血组合技']
    result=settle(programs,cells,units,players)
    assert result['total']==48
    new=deepcopy(db['cards'][key])
    new['name']='更名试验'
    modified={**programs,key:compile_card(db,new)}
    assert settle(modified,cells,units,players)==result
    new['rules'][0]['effects'][0]['value']=8
    modified[key]=compile_card(db,new)
    after=settle(modified,cells,units,players)
    assert after['total']==60
    assert {p:v-result['raw'][p] for p,v in after['raw'].items() if v!=result['raw'][p]}=={8:3,14:3,13:3,15:3}
    print('热血组合技改名不变，+5 改为 +8 后 48 → 60，4 张各多 3 星')
    custom='lab:resonance'
    expanded={**db,'cards':{**db['cards'],custom:load(ROOT/'advanced.card.json')}}
    progs=compile_db(expanded)
    roundtrip(expanded,progs)
    cells[8]=placed_card(expanded,custom,2,False)
    cells[14]['special']=True
    cells[14]['tags']=['support']
    cells.pop(2)
    players[1]['will']=9999
    def trace():
        return [(r,q,n) for p,r,i,q,n in settle(progs,cells,units,players)['trace'] if p==8]
    assert trace()==[('resonance',8,6),('resonance',13,3),('resonance',14,4),('resonance',15,3),('formation',14,2)]
    cells[2]=placed_card(db,keys['钢铁意志'],1)
    assert trace()==[('fallback',8,1),('formation',14,2)]
    print('自定义卡多条件、分组、复合目标、重叠去重、阶梯封顶和按目标取值通过')


def compare(db,programs,n=2000):
    # 仅基准测试读取旧表。传入自定义库时没有这个依赖。
    from benchmark_rules import baseline
    legacy,_ = baseline()
    rng=Random(94301)
    values=[0,99,100,119,120,149,150,199,200,249,250,299,300,349,350,399,400,
            449,450,479,480,499,500,599,600,649,650,699,700,799,800,1499,1500,9999]
    count=0
    seen=set()
    fired=set()
    keys={c['name']:k for k,c in db['cards'].items()}
    codes=list(legacy.VARIANTS)
    for i in range(n):
        free=set(range(36))
        units={}
        for j in range(1+i%3):
            possible=[p for p,b in legacy.BLOCK.items() if b<=free]
            pos=rng.choice(possible)
            units[j]=pos
            free-=legacy.BLOCK[pos]
        grid=''.join(rng.choices('OT',k=36))
        people=[dict(logic=rng.choice(values),will=rng.choice(values),sense=rng.choice(values),
                     base=[0]*4,attack=40,pressure=400,highest='') for _ in range(3)]
        spots=rng.sample(sorted(free),rng.randint(1,len(free)))
        layout={p:rng.choice(codes) for p in spots}
        if len(spots)>1 and i%4==0:
            layout[spots[1]]=layout[spots[0]]
        stock={code:[qty,rng.choice([1,15,20,25,30,99])] for code,qty in Counter(layout.values()).items()}
        d=dict(grid=grid,people=people,box='通用',stock=stock,required=[],budget=0,count=len(units),
               mode='star',seconds=1,logic=0)
        legacy.validate(d)
        result=legacy.score(d,units,layout,[])
        cells={}
        for p,code in layout.items():
            old=legacy.VARIANTS[code]
            cells[p]=placed_card(db,keys[old['name']],old['level'],grid[p]=='T',stock[code][1])
        new=settle(programs,cells,units,people)
        credits={p:Counter({'入盘':c['base']}) for p,c in cells.items()}
        for p,rule,idx,q,stars in new['trace']:
            fired.add((cells[p]['id'],rule))
            credits[q][legacy.LABEL[p]+db['cards'][cells[p]['id']]['name']]+=stars
        for p,c in cells.items():
            ref=result['cards'][p]
            assert dict(credits[p])==ref['sources'],(i,p,credits[p],ref['sources'])
            assert (c['active'],new['stars'][p],new['raw'][p]-new['stars'][p])==(ref['active'],ref['star'],ref['lost'])
        assert result['total']==new['total']
        seen.update(layout.values())
        count+=len(cells)
    print('通用芯盒随机盘',n,'落盘副本',count,'涉及等级变体',len(seen),'非零触发规则',len(fired))
    assert len(seen)==522
    missing={(k,r['id']) for k,c in db['cards'].items() for r in c['rules']}-fired
    assert not missing,missing


if __name__=='__main__':
    if not __debug__:
        raise RuntimeError('验证时请勿使用 -O')
    Draft202012Validator.check_schema(SCHEMA)
    db=load(DB if len(sys.argv)==1 else sys.argv[1])
    compiled=compile_db(db)
    roundtrip(db,compiled)
    if len(sys.argv)==1:
        check_content(db)
        invalid_tests(db)
        fixed(db,compiled)
        compare(db,compiled)
    print('验证通过')
