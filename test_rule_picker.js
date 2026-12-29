const {test}=require('node:test')
const assert=require('node:assert/strict')
const library=require('./cards.v2.json')
const advanced=require('./docs/card-rules/advanced.card.json')
const {model,format,describe,presets}=require('./static/rule-picker')

test('自带卡库与组合示例的所有表达式都可拆解、修改并按原语义回填',()=>{
  for(const card of [...Object.values(library.cards),advanced]){
    function check(type,value,letName){
      const input={library,card,type,value,letName}
      const {parse}=model(input)
      const root=parse(value)
      if(type!=='any') assert.equal(root.kind,type)
      assert.deepEqual(parse(format(root)),root,card.name+' · '+value)
      assert.ok(describe(input),card.name+' · '+value)
    }
    for(const [name,v] of Object.entries(card.let||{})) check('any',v,name)
    for(const rule of card.rules){
      check('condition',rule.when??'true')
      for(const effect of rule.effects){
        check('target',effect.to)
        check('value',effect.value)
      }
    }
  }
})

test('常用模板、函数默认参数与嵌套的可视化组合',()=>{
  for(const [type,templates] of Object.entries(presets)){
    const {ops,parse,make}=model({library,type,card:advanced})
    for(const [,expr] of templates){
      const n=parse(expr)
      if(type!=='any') assert.equal(n.kind,type)
      assert.equal(format(n),expr)
    }
    for(const [name,[kind]] of Object.entries(ops)){
      assert.equal(parse(format(make(name))).kind,kind,name)
    }
    const ready=make('and',parse('count(n8.break) >= 1'))
    assert.equal(format(ready),'count(n8.break) >= 1 and self.special')
    assert.equal(format(make('or',ready)),'count(n8.break) >= 1 or self.special')
    const amount=make('scale',make('min',parse('max(adj.will) // 200')))
    amount.args[0]='2'
    assert.equal(format(amount),'2 * min(max(adj.will) // 200, 3)')
  }
})

test('区分引用类型、运算顺序、正编辑变量与作用域',()=>{
  const options={library,card:{let:{later:'base_num * 2',base_num:3,partners:'row | n8'}}}
  const label=(type,value,letName)=>describe({...options,type,value,letName})
  assert.equal(label('target','partners'),'partners')
  assert.equal(label('value','later'),'later')
  assert.equal(label('any','later','base_num'),'')
  assert.equal(label('target','later'),'')
  assert.equal(label('value','target.level'),'受益卡的等级')
  assert.equal(label('any','target.level'),'')
  assert.equal(label('condition','target.special'),'')
  assert.equal(label('condition','self.special'),'本卡位于特殊格')
  assert.equal(label('value','<script>throw 1</script>'),'')
  assert.equal(label('target',"card(board, 'vc:missing')"),'')
  const {parse}=model({...options,type:'value'})
  for(const expr of ['(n4 | row) & board.special','board - (self | n4)','row - (n4 - n8)',
    '1 + (1 - 1)','2 * (roster.sense // 400)','not (self.special or target.special)',
    'choose(target.special, 3, 1)',"count(tag(n8, '格挡 联携'))"]){
    assert.equal(format(parse(expr)),expr)
  }
})
