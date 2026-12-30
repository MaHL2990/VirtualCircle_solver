"""placement.v1 的解析器、类型检查与参考求值。只接受以下节点，不运行用户代码。"""
from dataclasses import dataclass
from operator import add, sub, mul, floordiv, lt, le, gt, ge, eq, ne, or_, and_
import re

TOKEN = re.compile(r"""[a-z][a-z0-9_]*|[0-9]+|'[^'\x00-\x1f]+'|//|==|!=|>=|<=|[+*|&,.()<>-]""")
PRECEDENCE = {'or':1, 'and':2, '==':4, '!=':4, '<':4, '<=':4, '>':4, '>=':4,
              '|':5, '&':6, '+':7, '-':7, '*':8, '//':8}
COMPARE = {'<':lt, '<=':le, '>':gt, '>=':ge, '==':eq, '!=':ne}
BINARY = {**COMPARE, '+':add, '-':sub, '*':mul, '//':floordiv, '|':or_, '&':and_,
          'and':and_, 'or':or_}
AREAS = {'self':1, 'n4':4, 'n8':8, 'row':5, 'col':5, 'board':32}
ATTR = {'will','logic','sense'}
FUNCS = {'count','max','sum','min','choose','tag','card'}
RESERVED = set(AREAS) | FUNCS | {'adj','team','roster','target','true','false','and','or','not','pos'}
MAX_ROSTER = 4
MAX_LINEUP = 3
MAX_TEAM_SENSE = MAX_ROSTER * 9999
LIMIT = 2**31 - 1

def require(test, detail):
    if not test:
        raise ValueError(detail)


@dataclass(frozen=True)
class Node:
    op: str
    args: tuple
    kind: str
    lo: int = 0
    hi: int = 0

    def __post_init__(self):
        require(-LIMIT <= self.lo <= self.hi <= LIMIT, '表达式的保守范围超限')

    def text(self, minimum=0, compact=False):
        op, a = self.op, self.args
        if op in ('literal','read','var'):
            return str(a[0])
        if op == 'key':
            return "'" + a[0] + "'"
        if op == 'not':
            rank=3
            result='not '+a[0].text(rank,compact)
        elif op in PRECEDENCE:
            rank=PRECEDENCE[op]
            joiner=op if compact and op not in ('and','or') else ' '+op+' '
            result=a[0].text(rank,compact)+joiner+a[1].text(rank+1,compact)
        else:
            rank=9
            sep=',' if compact else ', '
            result=op+'('+sep.join(t.text(0,compact) for t in a)+')'
        if minimum>rank:
            result='('+result+')'
        if len(result)>512 and not compact:
            return self.text(minimum,True)
        return result


def binary(op, a, b):
    args = a,b
    if op in ('and','or'):
        require(a.kind == b.kind == 'bool', '逻辑运算需要两个布尔值')
        return Node(op, args, 'bool')
    if op in ('|','&','-') and a.kind == b.kind == 'cards':
        hi = min(32, a.hi+b.hi) if op=='|' else a.hi if op=='-' else min(a.hi,b.hi)
        return Node(op, args, 'cards', 0, hi)
    require(a.kind == b.kind == 'int', f'{op} 两侧需为整数或合法集合')
    if op in COMPARE:
        return Node(op, args, 'bool')
    if op=='+':
        lo,hi = a.lo+b.lo, a.hi+b.hi
    elif op=='-':
        lo,hi = a.lo-b.hi, a.hi-b.lo
    elif op=='*':
        require(a.op=='literal' or b.op=='literal', '乘法至少一侧应为整数字面量')
        ends = [x*y for x in (a.lo,a.hi) for y in (b.lo,b.hi)]
        lo,hi = min(ends),max(ends)
    elif op=='//':
        require(a.lo>=0 and b.op=='literal' and b.lo>0, '整除要求非负分子和正整数字面量分母')
        lo,hi = a.lo//b.lo, a.hi//b.lo
    else:
        raise ValueError('集合运算需要卡牌集合')
    return Node(op,args,'int',lo,hi)


class Parser:
    def __init__(self, source, db, names, allow_target):
        if type(source) is int:
            source=str(source)
        require(isinstance(source,str) and 0<len(source)<=512, '表达式长度需为 1 到 512 个字符')
        self.db, self.names, self.allow_target = db,names,allow_target
        self.tokens = []
        i=0
        while i<len(source):
            if source[i] in ' \t\r\n':
                i+=1
                continue
            m=TOKEN.match(source,i)
            require(m, f'第 {i+1} 个字符无效')
            self.tokens.append((m[0],i+1))
            i=m.end()
        require(len(self.tokens)<=128, '表达式超过 128 个词元')
        self.tokens.append(('',len(source)+1))
        self.at=0

    def peek(self):
        return self.tokens[self.at][0]

    def take(self, expected=None):
        word,col=self.tokens[self.at]
        require(word and (expected is None or word==expected), f'第 {col} 列需要 {expected or "表达式"}')
        self.at+=1
        return word

    def parse(self, minimum=1, depth=0):
        require(depth<=24, '表达式嵌套过深')
        word=self.take()
        if word=='(':
            x=self.parse(1,depth+1)
            self.take(')')
        elif word=='not':
            v=self.parse(3,depth+1)
            require(v.kind=='bool','not 需要布尔条件')
            x=Node('not',(v,),'bool')
        elif word.isdigit():
            x=Node('literal',(int(word),),'int',int(word),int(word))
        elif word.startswith("'"):
            x=Node('key',(word[1:-1],),'key')
        elif self.peek()=='(':
            self.take('(')
            args=[self.parse(1,depth+1)]
            while self.peek()==',':
                self.take(',')
                args.append(self.parse(1,depth+1))
            self.take(')')
            x=self.call(word,tuple(args))
        else:
            field=None
            if self.peek()=='.':
                self.take('.')
                field=self.take()
            x=self.read(word,field)
        while PRECEDENCE.get(self.peek(),0)>=minimum:
            op=self.take()
            x=binary(op,x,self.parse(PRECEDENCE[op]+1,depth+1))
        return x

    def read(self, word, field):
        full=word+'.'+field if field else word
        args=(full,)
        if full=='roster.sense':
            return Node('read',args,'int',0,MAX_TEAM_SENSE)
        if word in ('target','self') and field in ('level','base','special'):
            require(word!='target' or self.allow_target, 'target 只能在效果值中引用')
            if field=='special':
                return Node('read',args,'bool')
            return Node('read',args,'int',1 if field=='level' else 0,99)
        if word in AREAS:
            require(field in (None,'same','special') or field in self.db['kinds'], '未知类型或筛选 '+full)
            return Node('read',args,'cards',0,AREAS[word])
        if word in ('adj','team'):
            require(field is None or field in ATTR,'未知机体属性 '+full)
            return Node('read',args,'series' if field else 'units',0,MAX_LINEUP)
        if word in ('true','false') and not field:
            return Node('read',args,'bool')
        require(not field and word in self.names,'未知名称或局部引用未定义 '+full)
        v=self.names[word]
        return Node('var',args,v.kind,v.lo,v.hi)

    def call(self,op,a):
        types=tuple(t.kind for t in a)
        if op=='count' and len(a)==1 and a[0].kind in ('cards','units'):
            return Node(op,a,'int',0,a[0].hi)
        if op in ('sum','max') and types==('series',):
            return Node(op,a,'int',0,MAX_LINEUP * 9999 if op=='sum' else 9999)
        if op in ('max','min') and types==('int','int'):
            fn=min if op=='min' else max
            return Node(op,a,'int',fn(t.lo for t in a),fn(t.hi for t in a))
        if op=='choose' and types==('bool','int','int'):
            return Node(op,a,'int',min(a[1].lo,a[2].lo),max(a[1].hi,a[2].hi))
        if op in ('tag','card') and types==('cards','key'):
            if op=='card':
                require(a[1].args[0] in self.db['cards'],'引用不存在的卡牌 ID')
            return Node(op,a,'cards',0,a[0].hi)
        raise ValueError('未知函数或参数类型不符 '+op+str(types))


def expression(s,db,names,kind=None,allow_target=False):
    p=Parser(s,db,names,allow_target)
    node=p.parse()
    require(not p.peek(),f'第 {p.tokens[p.at][1]} 列存在多余内容')
    require(node.kind==kind if kind else node.kind in ('int','bool','cards'), '表达式返回类型不符')
    require(len(node.text())<=512, '规范表达式过长，请提取为 let')
    return node


def compile_card(db,card):
    """let 按依赖拓扑展开，不依赖 JSON 字典顺序。"""
    names={}
    pending=card.get('let',{})
    require(len(pending)<=32,'局部量超过 32 个')
    require(not set(pending)&RESERVED,'局部量与保留字冲突')
    def resolve(key,stack):
        if key in names:
            return
        require(key not in stack, '局部量循环 '+ ' -> '.join(stack+[key]))
        src=pending[key]
        words=TOKEN.findall(str(src))
        for i,t in enumerate(words):
            if t in pending and (not i or words[i-1]!='.'):
                resolve(t,stack+[key])
        try:
            names[key]=expression(src,db,names)
        except ValueError as e:
            raise ValueError(f'let.{key}: {e}') from e
    for k in pending:
        resolve(k,[])
    ids=set()
    rules=[]
    for i,r in enumerate(card['rules']):
        path=f"rules[{i}]({r['id']})"
        require(r['id'] not in ids,path+' 规则编号重复')
        ids.add(r['id'])
        try:
            path+='.when'
            cond=expression(r.get('when','true'),db,names,'bool')
            effects=[]
            for j,e in enumerate(r['effects']):
                require(e['op']=='addStars','未知动作')
                path=f"rules[{i}].effects[{j}].to"
                to=expression(e['to'],db,names,'cards')
                path=f"rules[{i}].effects[{j}].value"
                amount=expression(e['value'],db,names,'int',True)
                require(amount.lo>=0,'加星可能为负，可使用 max(0, ...) 限制')
                effects.append((to,amount))
            rules.append((r['id'],r.get('group'),cond,effects))
        except ValueError as e:
            raise ValueError(path+': '+str(e)) from e
    return names,rules


def evaluate(node, env, cards):
    """封闭解释器。env 仅包含本次试算的只读盘面量与局部值。"""
    op,a=node.op,node.args
    if op in ('key','literal'):
        return a[0]
    if op in ('read','var'):
        name=a[0]
        if name in env:
            return env[name]
        area,f=name.split('.')
        seq=env[area]
        if area in ('team','adj'):
            return [u[f] for u in seq]
        if f=='special':
            return {p for p in seq if cards[p]['special']}
        kind=cards[env['pos']]['kind'] if f=='same' else f
        return {p for p in seq if cards[p]['kind']==kind}
    values=[evaluate(arg,env,cards) for arg in a]
    if op in BINARY:
        return BINARY[op](*values)
    v=values[0]
    if op=='not': return not v
    if op=='count': return len(v)
    if op=='sum': return sum(v)
    if op=='max': return max(v, default=0) if len(a)==1 else max(values)
    if op=='min': return min(values)
    if op=='choose': return values[1] if v else values[2]
    if op=='tag': return {p for p in v if values[1] in cards[p]['tags']}
    if op=='card': return {p for p in v if values[1]==cards[p]['id']}
    raise ValueError(op)
