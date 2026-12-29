// placement.v1 的可视化编辑。这里只处理表达式结构，保存时仍由 card_lang 校验。
const RulePicker=(()=>{
  const titles={condition:'触发条件',target:'受益卡牌',value:'加星数值',any:'局部量'}
  const types={condition:'条件',target:'卡牌集合',value:'数值'}
  const areas={self:'本卡',n4:'上下左右',n8:'周围八格',row:'同行其他卡',col:'同列其他卡',board:'整个棋盘'}
  const actors={adj:'相邻机体',team:'上阵机体'}
  const stats={will:'意志',logic:'逻辑',sense:'感知'}
  const comparisons={'>=':'至少 ≥','==':'恰好 =','<=':'至多 ≤','>':'大于 >','<':'小于 <','!=':'不等于 ≠'}
  const priority={or:1,and:2,not:3,'==':4,'!=':4,'<':4,'<=':4,'>':4,'>=':4,
    '|':5,'&':6,'+':7,'-':7,'*':8,'//':8}
  const has=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key)
  const safeKey=/^[^'\x00-\x1f]+$/
  const check=(ok,reason='无法拆分这段表达式')=>{if(!ok) throw Error(reason)}

  // 每个函数定义可选的参数类型与初始值。子表达式和根表达式共用同一套控件。
  function model({library,card={},type,letName}){
    const kinds={'':'全部类型',same:'与本卡同类',...library.kinds,special:'特殊格上的卡'}
    const cards=Object.create(null), tags=Object.create(null), locals={value:{},condition:{},target:{}}
    for(const [id,c] of Object.entries(library.cards)){
      if(safeKey.test(id)) cards[id]=c.name+' · '+id
      for(const t of c.tags||[]) if(safeKey.test(t)) tags[t]=t
    }
    for(const t of card.tags||[]) if(safeKey.test(t)) tags[t]=t
    const source={self:'本卡'}
    if(type==='value') source.target='受益卡'
    const num=['数值','value','1'], other=['另一数值','value','3']
    const scope=['卡牌范围','target','n4'], board=['卡牌范围','target','board']
    const units=['机体范围',actors], test=['条件','condition','count(n4) >= 1']
    const ops={
      truth:['condition','固定条件',['触发方式',{true:'始终触发',false:'从不触发'}]],
      cmp:['condition','数量或数值比较',['判断数值','value','count(n4)'],['比较',comparisons],['门槛','value','1']],
      special:['condition','位于特殊格',['判断对象',source]],
      and:['condition','同时满足 · 且',test,['并且','condition','self.special']],
      or:['condition','任一满足 · 或',test,['或者','condition','self.special']],
      not:['condition','不满足 · 非',test],
      area:['target','按范围选择',['所在范围',areas],['卡牌筛选',kinds]],
      card:['target','按卡名选择',board,['指定卡牌',cards]],
      tag:['target','按标签选择',board,['指定标签',tags]],
      '|':['target','合并两组 · 去重',scope,['再加上','target','self']],
      '&':['target','两组共有',scope,['同时属于','target','board.special']],
      diff:['target','从第一组排除',board,['排除','target','self']],
      number:['value','固定数字',['数字','integer']],
      count:['value','统计卡牌数量',scope],
      units:['value','统计机体数量',units],
      stat:['value','机体属性',['统计方式',{max:'最高值',sum:'合计'}],units,['属性',stats]],
      sense:['value','全队总感知'],
      field:['value','卡牌属性',['读取对象',source],['属性',{level:'等级',base:'基础星数'}]],
      '//':['value','每满一档 · 整除',['累计数值','value','roster.sense'],['每满','positive']],
      '*':['value','乘以固定倍数',num,['倍数','integer']],
      scale:['value','固定倍数乘以',['倍数','integer'],num],
      '+':['value','两数相加',num,other],
      '-':['value','两数相减',num,['减去','value','1']],
      min:['value','取较小值 · 设上限',num,other],
      max:['value','取较大值 · 设下限',num,['另一数值','value','0']],
      choose:['value','按条件取值',test,['满足时','value','3'],['否则','value','1']]
    }
    const isChild=kind=>typeof kind==='string' && has(types,kind)
    function node(op,...args){
      const [kind,,...fields]=ops[op]
      check(args.length===fields.length)
      fields.forEach(([,k],i)=>{
        const a=args[i]
        if(isChild(k)) check(a.kind===k)
        else if(typeof k==='object') check(has(k,a) || (op==='tag' && safeKey.test(a)))
        else check(/^\d+$/.test(a))
      })
      check(!(op==='area' && args[0]==='self' && args[1]==='special'))
      return {kind,op,args}
    }

    // 与 card_lang.PRECEDENCE 相同。无法还原时保留用户原文，绝不执行表达式。
    function parse(sourceText){
      const s=String(sourceText)
      check([...s].length<=512,'表达式超过 512 字符，请提取局部量')
      const token=/\s+|[a-z][a-z0-9_]*|[0-9]+|'[^'\x00-\x1f]+'|\/\/|==|!=|>=|<=|[+*|&,.()<>-]/gy
      const tokens=[]
      while(token.lastIndex<s.length){
        const m=token.exec(s)
        check(m)
        if(m[0].trim()) tokens.push(m[0])
      }
      check(tokens.length<=128,'表达式超过 128 个词元，请提取局部量')
      let i=0
      const take=expected=>{
        const word=tokens[i++]
        check(word && (!expected || expected===word))
        return word
      }
      function atom(depth){
        const w=take()
        if(w==='('){
          const result=expr(1,depth+1)
          take(')')
          return result
        }
        if(w==='not') return node('not',expr(3,depth+1))
        if(/^\d+$/.test(w)) return node('number',w)
        if(w==='true'||w==='false') return node('truth',w)
        if(tokens[i]==='('){
          take('(')
          let result
          if((w==='max'||w==='sum'||w==='count') && has(actors,tokens[i])){
            const who=take()
            if(w==='count') result=node('units',who)
            else {take('.'); result=node('stat',w,who,take())}
          } else {
            const first=expr(1,depth+1)
            if(w==='count') result=node(w,first)
            else {
              take(',')
              if(w==='tag'||w==='card'){
                const key=take()
                check(key.startsWith("'"))
                result=node(w,first,key.slice(1,-1))
              } else {
                const second=expr(1,depth+1)
                if(w==='choose'){take(',');result=node(w,first,second,expr(1,depth+1))}
                else {check(w==='min'||w==='max'); result=node(w,first,second)}
              }
            }
          }
          take(')')
          return result
        }
        if(tokens[i]==='.'){
          take('.')
          const f=take()
          if(w==='roster' && f==='sense') return node('sense')
          if(w==='self'||w==='target'){
            if(f==='special') return node('special',w)
            if(f==='level'||f==='base') return node('field',w,f)
          }
          return node('area',w,f)
        }
        if(has(areas,w)) return node('area',w,'')
        for(const kind of Object.keys(types)) if(has(locals[kind],w)) return node('let_'+kind,w)
        throw Error('当前名称无法解析')
      }
      function expr(min=1,depth=0){
        check(depth<=24,'表达式嵌套过深，请提取局部量')
        let a=atom(depth)
        while(has(priority,tokens[i]) && tokens[i]!=='not' && priority[tokens[i]]>=min){
          const op=take(), b=expr(priority[op]+1,depth+1)
          if(has(comparisons,op)) a=node('cmp',a,op,b)
          else if(op==='-' && a.kind==='target') a=node('diff',a,b)
          else if(op==='*' && a.op==='number') a=node('scale',a.args[0],b)
          else if(op==='*'||op==='//'){check(b.op==='number');a=node(op,a,b.args[0])}
          else a=node(op,a,b)
        }
        return a
      }
      const result=expr()
      check(i===tokens.length)
      return result
    }

    // 允许向后引用局部量。暂时无法解析或依赖正编辑变量的项不在候选中。
    const pending=new Map(Object.entries(card.let||{}))
    pending.delete(letName)
    for(let changed=true;changed;){
      changed=false
      for(const [name,v] of pending){
        if(!/^[a-z][a-z0-9_]*$/.test(name)) continue
        try{
          const kind=parse(v).kind
          locals[kind][name]=name
          ops['let_'+kind]=[kind,'引用局部量',['选择局部量',locals[kind]]]
          pending.delete(name)
          changed=true
        }catch{ /* 依赖尚未解析 */ }
      }
    }
    function make(op,previous){
      const [kind,,...fields]=ops[op]
      // 同类二元运算换算符时保留两边，避免把整条旧规则再嵌一层。
      if(previous){
        const pairs=[['and','or'],['|','&','diff'],['+','-','min','max']]
        if(pairs.some(set=>set.includes(op)&&set.includes(previous.op))){
          return node(op,...previous.args)
        }
        if(['*','scale'].includes(op) && ['*','scale'].includes(previous.op) && op!==previous.op){
          return node(op,...previous.args.slice().reverse())
        }
      }
      return {kind,op,args:fields.map(([,k,fallback],i)=>{
        if(isChild(k)){
          if(previous?.kind===k && (i===0 || op==='scale')) return previous
          return parse(fallback)
        }
        if(typeof k==='object') return Object.keys(k)[0]??''
        return k==='positive'?'400':'1'
      })}
    }
    return {parse,make,ops,isChild}
  }

  // 保留运算次序，尤其是先整除再乘的档位规则。
  function format(n,min=0){
    const {op,args:[a,b,c]}=n
    switch(op){
      case 'area':return a+(b?'.'+b:'')
      case 'card':case 'tag':return op+'('+format(a)+", '"+b+"')"
      case 'special':return a+'.special'
      case 'sense':return 'roster.sense'
      case 'field':return a+'.'+b
      case 'stat':return a+'('+b+'.'+c+')'
      case 'units':return 'count('+a+')'
      case 'count':case 'choose':case 'max':case 'min':
        return op+'('+n.args.map(x=>format(x)).join(', ')+')'
    }
    const sign=op==='cmp'?b:op==='diff'?'-':op==='scale'?'*':op
    if(!has(priority,sign)) return a
    const rank=priority[sign]
    const term=(arg,p)=>typeof arg==='string'?arg:format(arg,p)
    const body=op==='not'?'not '+format(a,rank):term(a,rank)+' '+sign+' '+term(op==='cmp'?c:b,rank+1)
    return rank<min?'('+body+')':body
  }

  const presets={
    condition:[['卡牌数量','count(n4.same) >= 1'],['机体数量','count(adj) >= 1'],
      ['属性门槛','max(adj.will) >= 400'],['特殊格','self.special'],['无条件','true']],
    target:[['本卡','self'],['相邻卡','n4'],['同行同类','row.same'],
      ['本卡与周围','self | n8'],['全盘其他卡','board - self']],
    value:[['固定加星','1'],['每张加星','2 * count(n4.same)'],
      ['每满加星','2 * (roster.sense // 400)'],['按条件加星','choose(target.special, 3, 1)']],
    any:[['卡牌数量','count(n4)'],['每满一档','max(adj.will) // 200'],
      ['触发判断','count(n4) >= 1'],['卡牌集合','n4.same']]
  }
  function summary(n,ops){
    const {op,args}=n
    const [a,b,c]=args.map((x,i)=>{
      const k=ops[op][i+2][1]
      if(typeof x==='object') return summary(x,ops)
      return typeof k==='object' && has(k,x)?k[x]:x
    })
    switch(op){
      case 'area':{
        if(!args[1]) return args[0]==='board'?'全盘卡牌':a
        const filter=args[1]==='same'?'同类卡':args[1]==='special'?'特殊格上的卡':b+'卡'
        const area={row:'同行其他',col:'同列其他',board:'全盘',self:'本卡仅限'}
        return (area[args[0]]||a)+filter
      }
      case 'card':return a+'中的「'+b.split(' · ')[0]+'」'
      case 'tag':return a+'中带有「'+b+'」标签的卡'
      case 'special':return a+'位于特殊格'
      case 'field':return a+'的'+b
      case 'sense':return '全队总感知（含未上阵成员）'
      case 'stat':return b+(args[0]==='max'?'最高':'总')+c
      case 'units':case 'count':return a+'的数量'
      case 'choose':return '若'+a+'，取'+b+'，否则取'+c
      case 'cmp':{
        const unit=args[2].op==='number'?{count:' 张',units:' 台'}[args[0].op]:''
        return a+' '+b.split(' ')[0]+' '+c+(unit||'')
      }
      case 'not':return '不满足（'+a+'）'
      case 'min':case 'max':return '取「'+a+'」与「'+b+'」中较'+(op==='min'?'小':'大')+'值'
      case '//':return a+'每满 '+b+' 算一档'
      case 'scale':
        if(args[1].op==='//') return b+'，每档 '+a
        if(args[1].op==='count') return summary(args[1].args[0],ops)+'，每张 '+a
        break
    }
    const signs={and:'且',or:'或','|':'合并','&':'取交集',diff:'排除','+':'+','-':'−','*':'×',scale:'×'}
    return has(signs,op)?'（'+a+' '+signs[op]+' '+b+'）':a
  }
  function describe(options){
    try{
      const {parse,ops}=model(options)
      const n=parse(options.value)
      return options.type==='any'||n.kind===options.type?summary(n,ops):''
    }catch{ return '' }
  }
  function el(tag,cls,text){
    const e=document.createElement(tag)
    if(cls) e.className=cls
    if(text!==undefined) e.textContent=text
    return e
  }
  function icon(d){
    const ns='http://www.w3.org/2000/svg'
    const svg=document.createElementNS(ns,'svg'), path=document.createElementNS(ns,'path')
    svg.setAttribute('viewBox','0 0 24 24')
    svg.setAttribute('aria-hidden','true')
    path.setAttribute('d',d)
    svg.append(path)
    return svg
  }
  function btn(text,handler,cls){
    const b=el('button',cls,text)
    b.type='button'
    b.onclick=handler
    return b
  }
  function select(label,items,value,change){
    const box=el('select')
    box.setAttribute('aria-label',label)
    for(const [key,title] of Object.entries(items)){
      const opt=el('option','',title)
      opt.value=key
      box.append(opt)
    }
    box.value=value
    box.onchange=()=>change(box.value,box)
    return box
  }
  let active=null
  function open({type,value,library,card={},onApply,letName}){
    if(active){
      active.close()
      active.remove()
    }
    const {ops,parse,make,isChild}=model({type,library,card,letName})
    const original=String(value??'')
    const dialog=el('dialog','rp-dialog')
    active=dialog
    dialog.id='rulePicker'
    dialog.setAttribute('aria-labelledby','rpTitle')
    dialog.onclose=()=>{
      dialog.remove()
      if(active===dialog) active=null
    }
    // 此窗口拥有自己的 Esc 与键盘事件，避免触发底层编辑器快捷键。
    dialog.onkeydown=e=>e.stopPropagation()
    const head=el('div','rp-head'),mark=el('div','rp-mark')
    mark.append(icon('M4 19h4l3-14h4 M5 11h9 M14 14l6 6 M20 14l-6 6'))
    const title=el('div','rp-title','选择逻辑函数')
    title.id='rpTitle'
    const close=btn('',()=>dialog.close(),'rp-close')
    close.append(icon('M6 6l12 12M18 6L6 18'))
    close.setAttribute('aria-label','关闭逻辑函数选择')
    head.append(mark,title,el('span','rp-topic',titles[type]),close)
    const content=el('div','rp-content'),quick=el('div','rp-quick')
    const presetLine=el('div','rp-line','常用模板')
    const reset=btn('还原原式',()=>start(),'rp-reset')
    reset.prepend(icon('M3 10a9 9 0 1 1 2 8 M3 4v6h6'))
    presetLine.append(reset)
    const container=el('div','rp-tree'),hint=el('div','rp-hint')
    const tags=el('datalist')
    tags.id='rpTags'
    for(const key of Object.keys(ops.tag[3][1])) tags.append(el('option','',key))
    const foot=el('div','rp-footer'),text=el('div','rp-summary'),code=el('code','rp-code')
    const actions=el('div','rp-actions')
    const error=el('div','rp-error')
    error.setAttribute('role','status')
    const apply=btn('应用表达式',()=>{
      dialog.close()
      onApply(code.textContent)
    },'rp-apply')
    apply.prepend(icon('M4 12l5 5L20 6'))
    actions.append(error,btn('取消',()=>dialog.close()),apply)
    foot.append(text,code,actions)
    content.append(presetLine,quick,container,hint)
    dialog.append(head,content,foot,tags)

    let root,pristine
    const menuFor=kind=>Object.fromEntries(Object.entries(ops)
      .filter(([key,[k]])=>(kind==='any'||kind===k) && (key!=='card'||Object.keys(ops.card[3][1]).length))
      .map(([op,[k,title]])=>[op,kind==='any'?types[k]+' · '+title:title]))
    function update(){
      const expr=root?format(root):original
      code.textContent=pristine && original.trim()?original:expr
      reset.disabled=pristine
      text.textContent=root?summary(root,ops):'原式已保留。可选模板替换，或取消后继续手写。'
      for(const b of quick.children) b.setAttribute('aria-pressed',String(b.dataset.expr===expr))
      let problem=''
      const bad=container.querySelector('input:invalid')
      if(!root) problem='未能解析当前表达式'
      else if(bad) problem=bad.type==='number'?'请填写范围内的整数':'请选择或填写有效标签'
      else {
        try{ parse(code.textContent) }
        catch(e){ problem=e.message }
      }
      error.textContent=problem
      apply.disabled=!!problem
    }

    // 组合运算保留原节点作为第一项，其余参数自动填上可修改的示例值。
    function editor(n,kind,label,replace,depth=0){
      const section=el('div','rp-node')
      const line=el('div','rp-row')
      const change=(op,anchor)=>{
        if(!op) return
        replace(op.startsWith('keep:')?n.args[Number(op.slice(5))]:make(op,n))
        render(anchor)
      }
      const choices=menuFor(kind)
      if(!n) choices['']='请选择函数'
      else ops[n.op].slice(2).forEach(([title,k],i)=>{
        if(k===n.kind) choices['keep:'+i]='只保留「'+title+'」'
      })
      const picker=select(depth?label+'函数':'根函数',choices,n?.op??'',change)
      picker.className='rp-func'
      line.append(el('span','rp-label',label),picker)
      section.append(line)
      if(!n) return section
      const fields=ops[n.op].slice(2)
      const children=el('div','rp-args')
      fields.forEach(([title,k],i)=>{
        const current=n.args[i]
        const assign=v=>{n.args[i]=v}
        if(isChild(k)){
          children.append(editor(current,k,title,assign,depth+1))
          return
        }
        const field=el('label','rp-field')
        field.append(el('span','',title))
        let input
        if(k==='integer'||k==='positive'||n.op==='tag'){
          input=el('input')
          if(n.op==='tag'){
            input.type='text'
            input.placeholder='输入标签'
            input.maxLength=512
            input.setAttribute('list',tags.id)
          } else {
            input.type='number'
            input.min=k==='positive'?'1':'0'
            input.max='2147483647'
            input.step='1'
          }
          input.value=current
          input.required=true
          input.oninput=()=>{
            const v=input.value
            const valid=n.op==='tag'?safeKey.test(v):/^\d+$/.test(v)
            input.setCustomValidity(valid?'':'无效值')
            assign(v)
            pristine=false
            update()
          }
        } else {
          const options={...k}
          if(n.op==='area' && i===1 && n.args[0]==='self') delete options.special
          input=select(title,options,current,(v,anchor)=>{
            assign(v)
            if(n.op==='area' && i===0){
              if(v==='self' && n.args[1]==='special') n.args[1]=''
              render(anchor)
            } else {pristine=false;update()}
          })
        }
        input.setAttribute('aria-label',title)
        field.append(input)
        line.append(field)
      })
      if(children.childElementCount){
        // 深层组合停止增加缩进，窄屏也保留足够的输入宽度。
        if(depth>=3) children.classList.add('rp-flat')
        section.append(children)
      }
      return section
    }
    function render(anchor,initial=false){
      const index=[...container.querySelectorAll('select')].indexOf(anchor)
      pristine=initial
      container.replaceChildren(editor(root,type,'函数',v=>{root=v}))
      hint.textContent={
        target:'同行、同列和相邻范围都排除本卡。合并两组会自动去重。',
        value:'每张受益卡单独计算。整除先取完整档数，最终加星不能为负。',
        condition:'可将当前条件改为「同时满足」或「任一满足」，继续添加判断。'
      }[root?.kind]||'选择常用模板可替换原式。'
      update()
      if(index>=0) container.querySelectorAll('select')[index]?.focus({preventScroll:true})
      else content.scrollTop=0
    }
    function start(){
      root=null
      try{
        const fallback={condition:'true',target:'self',value:'1',any:'1'}
        const existing=parse(original.trim()?original:fallback[type])
        if(type==='any'||existing.kind===type) root=existing
      }catch{ /* 无法拆分的原式保留在预览中 */ }
      render(null,true)
    }
    for(const [name,expr] of presets[type]){
      const b=btn(name,()=>{root=parse(expr);render()})
      b.dataset.expr=expr
      quick.append(b)
    }
    start()
    document.body.append(dialog)
    dialog.showModal()
    container.querySelector('select').focus({preventScroll:true})
  }
  if(typeof module!=='undefined' && module.exports) module.exports={model,format,describe,presets}
  return {open,describe}
})()
