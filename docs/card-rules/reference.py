"""固定盘上的参考实现。输入应为合法的 6×6 布局，专门计算卡牌的摆放贡献。"""
from collections import Counter
from decimal import Decimal
import json
import re
from pathlib import Path

from jsonschema import Draft202012Validator
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from card_lang import compile_card, evaluate, require

ROOT = Path(__file__).resolve().parent
SCHEMA = json.loads((ROOT.parents[1]/'cards.schema.json').read_text(encoding='utf8'))
CHECK = Draft202012Validator(SCHEMA)
PLACEHOLDER = re.compile(r'\{([a-zA-Z_][a-zA-Z0-9_]*)\|(percent1|pct|points|fixed2|int)\}')


def load(path):
    def unique(items):
        obj = dict(items)
        require(len(obj)==len(items), '同一对象内存在重复键')
        return obj
    def finite(value):
        raise ValueError('非法数值 '+str(value))
    def number(s):
        exact=Decimal(s)
        n=float(exact)
        if not Decimal(str(n)).is_finite() or Decimal(str(n))!=exact:
            finite(s)
        return int(exact) if exact==exact.to_integral_value() else n
    return json.loads(Path(path).read_text(encoding='utf8'),object_pairs_hook=unique,
                      parse_constant=finite,parse_float=number)


def compile_db(db):
    """语义验证与类型检查。能力不受支持时拒绝计算。"""
    CHECK.validate(db)
    require(set(db['requires']) == {'placement.v1','traits.v1'},'缺失或不支持的必需能力')
    require(not {'special','base','level','same'} & db['kinds'].keys(), '类型与内置字段冲突')
    programs={}
    for key,c in db['cards'].items():
        try:
            require(all("'" not in t and not re.search(r'[\x00-\x1f]',t) for t in c.get('tags',[])),
                    '标签不能含单引号或控制字符')
            require(c['kind'] in db['kinds'], '未知类型')
            require(c['rarity'] in db['rarities'], '未知品质')
            ids=set()
            for lev in c['levels']:
                n=lev['level']
                require(1<=n<=99 and n not in ids,'等级重复或超出 1–99')
                ids.add(n)
                for stat,v in lev['bonuses'].items():
                    require(stat in db['stats'],f'未知属性 {stat}')
                    units=Decimal(str(v))*db['stats'][stat]['scale']
                    require(units==units.to_integral_value(),f'等级 {n} 的属性 {stat} 超过声明精度')
            t=c['trait']
            if t:
                for field in ('effect','normal','win'):
                    text=t[field]
                    for name,fmt in PLACEHOLDER.findall(text):
                        require(name in t['params'],f'{field} 引用未定义参数 {name}')
                    rest=PLACEHOLDER.sub('',text)
                    require('{' not in rest and '}' not in rest,field+' 占位符无效')
            programs[key]=compile_card(db,c)
        except ValueError as e:
            raise ValueError(f'cards[{key}] {c["name"]} / {e}') from e
    return programs


def placed_card(db,key,level,special=False,cap=None):
    c=db['cards'][key]
    lev=next(x for x in c['levels'] if x['level']==level)
    if cap is None:
        cap=c.get('cap',db['rarities'][c['rarity']]['cap'])
    require(type(cap) is int and 1<=cap<=99, '非法星数上限')
    return dict(id=key,kind=c['kind'],level=level,base=lev['stars'],special=special,
                tags=c.get('tags',[]),cap=cap,active=special and c['trait'] is not None)


def settle(programs,cards,units,player,team_sense=None):
    """units 为上阵机体索引到左上格，cards 为格号到 placed_card，格号从 0 起。"""
    team=[player[i] for i in units]
    if team_sense is None:
        team_sense=sum(a['sense'] for a in team)
    raw=Counter({p:c['base'] for p,c in cards.items()})
    trace=[]
    positions=set(cards)
    for p,c in cards.items():
        row,x=divmod(p,6)
        def dist(q):
            return abs(q//6-row),abs(q%6-x)
        adj=[player[i] for i,q in units.items()
             if any(sum(dist(q+delta))==1 for delta in (0,1,6,7))]
        others=positions-{p}
        env={
            'roster.sense':team_sense,
            'true':True, 'false':False, 'self':{p}, 'pos':p, 'adj':adj,'team':team,
            'board':positions,'row':{q for q in others if q//6==row},
            'col':{q for q in others if q%6==x},
            'n4':{q for q in others if sum(dist(q))==1},
            'n8':{q for q in others if max(dist(q))==1},
        }
        for attr in ('level','base','special'):
            env['self.'+attr]=c[attr]
        bindings,rules=programs[c['id']]
        for name,expr in bindings.items():
            env[name]=evaluate(expr,env,cards)
        matched=set()
        for rule,group,when,effects in rules:
            if group in matched or not evaluate(when,env,cards):
                continue
            if group:
                matched.add(group)
            for index,(to,value) in enumerate(effects):
                for q in sorted(evaluate(to,env,cards)):
                    for attr in ('level','base','special'):
                        env['target.'+attr]=cards[q][attr]
                    n=evaluate(value,env,cards)
                    require(0<=n<=value.hi,'计算值超界')
                    if n:
                        trace.append((p,rule,index,q,n))
                        raw[q]+=n
    stars={p:min(n,cards[p]['cap']) for p,n in raw.items()}
    return dict(raw=dict(raw),stars=stars,total=sum(stars.values())+3*len(units),trace=trace)
