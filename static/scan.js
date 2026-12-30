// 在浏览器里读取像素。截图仅用于预览，匹配卡牌和机体时只保存图标或头像特征。
const CardScan = (() => {
  function canvas(w,h) {
    const c=document.createElement('canvas')
    c.width=w;c.height=h
    c.getContext('2d',{willReadFrequently:true})
    return c
  }

  // 先找顶部星数所在的黄色矩形，再用六列和六行的边缘微调格距，避开黑边和窗口偏移。
  function locate(src) {
    const factor=Math.min(1,1900/src.width)
    const c=canvas(Math.round(src.width*factor),Math.round(src.height*factor))
    const w=c.width,h=c.height,ctx=c.getContext('2d')
    ctx.drawImage(src,0,0,w,h)
    const rgba=ctx.getImageData(0,0,w,h).data
    const rows=new Uint32Array(h)
    const yellow=i=>rgba[i]>208 && rgba[i+1]>208 && rgba[i+2]<148 && Math.abs(rgba[i]-rgba[i+1])<28
    for(let i=0;i<rgba.length;i+=4) if(yellow(i)) rows[Math.floor(i/(w*4))]++
    const max=rows.reduce((a,b)=>Math.max(a,b),0)
    let top=0,bottom=0
    for(let y=0;y<h;y++){
      if(rows[y]<max*.42)continue
      let a=y
      while(y<h&&rows[y]>=max*.42)y++
      if(y-a>bottom-top){top=a;bottom=y}
    }
    const columns=[]
    for(let x=0;x<w;x++){
      let n=0
      for(let y=top;y<bottom;y++)if(yellow((y*w+x)*4))n++
      if(n>(bottom-top)*.32)columns.push(x)
    }
    const left=columns[0], width=columns.at(-1)+1-left
    let pitch=width*151/194
    const fail=()=>{throw Error('定位失败。请保留顶部黄色星数栏和完整的 6×6 盘面，关闭卡牌详情后再截一张。')}
    if(left===undefined||!Number.isFinite(pitch)||pitch<35||Math.abs((bottom-top)/pitch-.435)>.06)fail()
    const ox=left+.18*pitch,oy=top+.845*pitch
    if(ox+5.9*pitch>w||oy+5.9*pitch>h)fail()
    const xs=new Float32Array(w),ys=new Float32Array(h)
    for(let y=Math.max(1,Math.floor(oy));y<Math.min(h,oy+6*pitch);y++){
      for(let x=Math.max(1,Math.floor(ox));x<Math.min(w,ox+6*pitch);x++){
        const i=(y*w+x)*4+1
        xs[x]+=Math.min(40,Math.abs(rgba[i]-rgba[i-4]))
        ys[y]+=Math.min(40,Math.abs(rgba[i]-rgba[i-4*w]))
      }
    }
    function fit(v,start){
      let best=-1,first,step
      for(let j=-25;j<=25;j++){
        const s=pitch*(1+j/1000)
        for(let a=start-pitch*.045;a<=start+pitch*.045;a+=.5){
          let score=0
          for(let k=0;k<6;k++)for(const off of [.058,.942]){
            const i=Math.round(a+(k+off)*s)
            score+=(v[i]||0)+.45*((v[i-1]||0)+(v[i+1]||0))
          }
          if(score>best){best=score;first=a;step=s}
        }
      }
      if(best<pitch*320)fail()
      return [first,step]
    }
    const [x,sx]=fit(xs,ox),[y,sy]=fit(ys,oy)
    return {x:x*src.width/w,y:y*src.height/h,sx:sx*src.width/w,sy:sy*src.height/h}
  }

  // 所有识别区域转换为统一的网格坐标，便于比较不同分辨率的图标。
  function normalize(src,box){
    const c=canvas(1580,1070),ctx=c.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(src,-151*box.x/box.sx,150-151*box.y/box.sy,151*src.width/box.sx,151*src.height/box.sy)
    return c
  }

  function crop(src,x,y,w,h){
    const c=canvas(w,h)
    c.getContext('2d').drawImage(src,-Math.round(x),-Math.round(y))
    return c
  }
  function pixels(c){
    return c.getContext('2d',{willReadFrequently:true}).getImageData(0,0,c.width,c.height).data
  }

  // 忽略左上特殊格角标、右上属性图标和底部文字。灰度分块允许少量缩放和动画高光。
  function icon(c,weights){
    const a=pixels(c)
    let code=''
    for(let y=6;y<102;y+=6)for(let x=7;x<127;x+=6){
      if((x<43&&y<42-x*.75)||(x>=85&&y<48))continue
      let n=0,glare=0
      for(let i=0;i<6;i++)for(let j=0;j<6;j++){
        const p=4*((y+j)*c.width+x+i)
        const lo=Math.min(a[p],a[p+1],a[p+2]),hi=Math.max(a[p],a[p+1],a[p+2])
        n+=Math.min(1,Math.max(0,(233-lo)/164))
        if(hi>178&&hi-lo>28)glare++
      }
      // 黑白主图中，高亮彩色像素越多，越可能被蓝色或粉色流光遮住。
      if(weights)weights.push(1-.9*glare/36)
      code+=Math.round(n*15/36).toString(16)
    }
    return code
  }

  function diff(a,b){
    if(a.length!==b.length)return 1
    let e=0
    for(let i=0;i<a.length;i++)e+=Math.abs(parseInt(a[i],16)-parseInt(b[i],16))
    return e/(a.length*15)
  }

  // 右上角的属性图案有独立的配色。只在颜色明显且单一时用于校验。
  function badge(c){
    const a=pixels(c),counts=[0,0,0,0]
    for(let y=6;y<42;y++)for(let x=92;x<128;x++){
      const z=4*(y*c.width+x),r=a[z],g=a[z+1],b=a[z+2]
      if(r>170&&g>165&&b+70<g)counts[0]++
      else if(r>165&&r>g+70&&b>g+22)counts[1]++
      else if(b>160&&g>r+35&&b>g+20)counts[2]++
      else if(b>155&&b>r+25&&r>g+12)counts[3]++
    }
    const peak=Math.max(...counts)
    if(peak<70||peak<.75*counts.reduce((a,b)=>a+b))return ''
    return ['break','crit','dodge','block'][counts.indexOf(peak)]
  }

  // 流光会冲淡部分笔画。按两边的墨迹总能量归一化，空白重合不算证据。
  // 保留旧图标编码，头像识别仍沿用原来的 diff。
  function iconLoss(a,b,weights){
    if(!a||!b||a.length!==b.length)return 1
    let error=0,energy=0
    for(let i=0;i<a.length;i++){
      const x=parseInt(a[i],16),y=parseInt(b[i],16)
      const w=weights?.[i]??1
      error+=w*(x-y)**2
      energy+=w*(x*x+y*y)
    }
    return energy?error/energy:1
  }
  function samples(cards,templates,learned){
    const builtIn=typeof CardFeatures==='undefined'?{}:CardFeatures
    const bank=[],names=new Map()
    for(const [name,c] of Object.entries(cards)){
      names.set(c.id,name)
      bank.push([name,builtIn[c.id]])
      if(c.iconCode)bank.push([name,c.iconCode])
    }
    bank.push(...Object.entries(templates))
    for(const pair of learned)if(Array.isArray(pair)){
      const [name,code,id]=pair
      if(!id||names.has(id))bank.push([id?names.get(id):name,code])
    }
    return bank.filter(pair=>Array.isArray(pair)&&Object.hasOwn(cards,pair[0])&&
      typeof pair[1]==='string'&&/^[\da-f]{248}$/i.test(pair[1]))
  }
  function matchIcon(code,cap,kind,cards,bank,weights){
    // 每个名字只保留最接近的一个样本，避免同名卡在比较前两名时互相干扰。
    const best=new Map()
    for(const [name,sample] of bank){
      const c=cards[name]
      const conflict=(kind&&c.kindId!==kind)||(cap&&(c.rarityCap??c.cap)!==cap)
      const loss=iconLoss(code,sample,weights)+(conflict ? .14 : 0)
      if(!best.has(name)||loss<best.get(name).loss)best.set(name,{name,loss,conflict})
    }
    const ranked=[...best.values()].sort((a,b)=>a.loss-b.loss)
    const top=ranked[0],gap=(ranked[1]?.loss??1)-(top?.loss??1)
    // 严重流光时仅当类型、品质都有佐证且明显领先次选才放宽阈值。
    const glare=weights?.some(w=>w<.5)
    const sure=top&&!top.conflict&&((top.loss<.14&&gap>.035)||
      (glare&&kind&&cap&&top.loss<.18&&gap>.10))
    const suggestions=ranked.filter(a=>!a.conflict&&a.loss<.38).slice(0,3).map(a=>a.name)
    return {name:sure?top.name:'',suggestions}
  }

  function quality(c){
    const a=pixels(c)
    const counts=[0,0,0,0]
    let white=0
    for(let y=3;y<130;y+=2)for(let x=4;x<130;x+=2){
      const p=4*(y*134+x),r=a[p],g=a[p+1],b=a[p+2]
      if(y<100&&Math.min(r,g,b)>216)white++
      if(y<103)continue
      if(g>r+48&&g>b+42&&g>135)counts[0]++
      else if(b>g+21&&g>r+23&&b>165)counts[1]++
      else if(b>r+29&&r>g+13&&b>160)counts[2]++
      else if(r>200&&g>130&&r>=g&&g>b+80)counts[3]++
    }
    const peak=Math.max(...counts)
    if(white<850)return null
    if(peak<125)return white>1600?0:null
    return 15+5*counts.indexOf(peak)
  }

  // 将文字前景收紧并归一化，匹配本机字体渲染的候选。缺乏把握时交给用户选择。
  function glyph(c,test,width=64,height=20){
    const a=pixels(c),ctx=c.getContext('2d')
    let l=c.width,r=-1,t=c.height,b=-1
    const mask=ctx.createImageData(c.width,c.height)
    for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
      const p=4*(y*c.width+x)
      if(!test(a[p],a[p+1],a[p+2]))continue
      mask.data[p+3]=255
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
    }
    if(r-l<2||b-t<4)return null
    ctx.putImageData(mask,0,0)
    const out=canvas(width,height),dst=out.getContext('2d')
    dst.imageSmoothingQuality='high'
    dst.drawImage(c,l,t,r-l+1,b-t+1,0,0,width,height)
    return pixels(out).filter((_,i)=>i%4===3)
  }
  const fonts=new Map()
  function printed(text,font,width){
    const k=width+':'+text+':'+font
    if(!fonts.has(k)){
      const c=canvas(190,50),ctx=c.getContext('2d')
      ctx.fillRect(0,0,c.width,c.height)
      ctx.fillStyle='white';ctx.font=font;ctx.fillText(text,3,38)
      fonts.set(k,glyph(c,r=>r>115,width))
    }
    return fonts.get(k)
  }
  function readText(mask,options,styles,width){
    if(!mask)return {}
    const scores=options.map(name=>{
      const loss=Math.min(...styles.map(font=>{
        const other=printed(name,font,width)
        if(!other)return 1
        let e=0,u=0,v=0
        for(let i=0;i<mask.length;i++){
          e+=mask[i]*other[i];u+=mask[i]**2;v+=other[i]**2
        }
        return 1-e/Math.sqrt(u*v||1)
      }))
      return {name,loss}
    }).sort((a,b)=>a.loss-b.loss)
    return scores.length?{...scores[0],gap:(scores[1]?.loss??1)-scores[0].loss}:{}
  }
  function label(c,names){
    const mask=glyph(crop(c,7,103,120,26),(r,g,b)=>r<133&&g<159&&b<183)
    return readText(mask,names,['24px "Microsoft YaHei"','24px SimHei','24px SimSun'],64)
  }
  function budget(c){
    const white=(r,g,b)=>Math.min(r,g,b)>188
    const styles=['900 30px Arial','bold 28px "Microsoft YaHei"','900 32px "Arial Black"']
    const numbers=Array.from({length:37},(_,i)=>String(i))
    const hit=readText(glyph(crop(c,828,34,44,41),white,36),numbers,styles,36)
    if(hit.loss<.26&&hit.gap>.018)return Number(hit.name)
    // 两位数整体字形相近时，分别复核十位和个位。
    if(hit.loss<.2&&hit.name.length===2){
      for(let i=0;i<2;i++){
        const digit=readText(glyph(crop(c,828+i*22,34,22,41),white,18),numbers.slice(0,10),styles,18)
        if(digit.name!==hit.name[i]||digit.loss>.2||digit.gap<.018)return null
      }
      return Number(hit.name)
    }
    return null
  }

  // 顶栏、机位编号和卡底共用 9 行点阵字。每行用二进制位表示，
  // 「1」宽 5 点、「4」宽 7 点，其余宽 6 点。先分割再比对，避免系统字体差异。
  const digits=[
    [30,51,55,55,51,59,59,51,30], [3,7,31,3,3,3,3,3,3],
    [30,51,51,3,6,12,24,48,63], [30,51,51,3,14,3,51,51,30],
    [48,48,54,54,54,102,127,6,6], [63,48,48,48,62,3,3,6,60],
    [14,12,24,62,51,51,51,51,30], [63,3,6,6,12,12,24,24,24],
    [30,51,51,59,30,55,51,51,30], [30,51,51,51,51,31,6,12,28]
  ]
  function bands(a,stride,left,top,right,bottom,ink){
    const out=[]
    for(let x=left;x<right;x++)for(let y=top;y<bottom;y++){
      const i=4*(y*stride+x)
      if(!ink(a[i],a[i+1],a[i+2]))continue
      if(!out.length||out.at(-1).r<x)out.push({l:x,r:x,t:y,b:y,area:0})
      const v=out.at(-1)
      v.t=Math.min(v.t,y);v.b=Math.max(v.b,y+1);v.r=x+1;v.area++
    }
    return out.filter(v=>v.area>=8)
  }
  function boardDigits(a,stride,left,top,right,bottom,size,center,ink=(r,g,b)=>Math.max(r,g,b)<124){
    const parts=bands(a,stride,left,top,right,bottom,ink)
    // 数字被遮挡或连笔时，不要只读其中一部分。
    if(!parts.length||parts.length>4||Math.abs((parts[0].l+parts.at(-1).r)/2-center)>size*.23)return ''
    let value=''
    for(const {l,r,t,b} of parts){
      const h=b-t,w=r-l
      if(Math.abs(h-size)>size*.17||w/h<.4||w/h>.92)return ''
      const choices=digits.map((rows,n)=>{
        const width=n===1?5:n===4?7:6
        let errors=0
        for(let y=0;y<9;y++)for(let x=0;x<width;x++){
          const i=4*(Math.floor(t+h*(y+.5)/9)*stride+Math.floor(l+w*(x+.5)/width))
          const expected=(rows[y]>>(width-1-x))&1
          if(Number(ink(a[i],a[i+1],a[i+2]))!==expected)errors++
        }
        return {n,loss:errors/(width*9)+.25*Math.abs(w/h-width/9)}
      }).sort((a,b)=>a.loss-b.loss)
      if(choices[0].loss>.14||choices[1].loss-choices[0].loss<.04)return ''
      value+=choices[0].n
    }
    return value
  }
  function cardStars(face){
    // 低星卡显示一排居中的星。单颗靠左则后面必须有可辨认的数字。
    const a=pixels(face)
    const stars=bands(a,face.width,3,105,131,129,(r,g,b)=>r>221&&g>228&&b<160)
    if(!stars.length||stars.length>5||stars.some(v=>v.area<23||v.area>170||v.r-v.l<7||v.r-v.l>21))return null
    const centers=stars.map(v=>(v.l+v.r)/2)
    if(Math.abs((centers[0]+centers.at(-1))/2-67)<=4){
      return centers.every((x,i)=>!i||Math.abs(x-centers[i-1]-25)<=4)?centers.length:null
    }
    if(stars.length!==1||centers[0]<45||centers[0]>61)return null
    // 压缩时底纹颜色会渗入数字。先按亮度读，模糊时再比较三个通道的峰值。
    const read=ink=>boardDigits(a,face.width,Math.round(centers[0])+13,103,119,130,22,81,ink)
    const text=read((r,g,b)=>r+2*g+b<430)||read((r,g,b)=>Math.max(r,g,b)<150)
    if(!/^[1-9]\d?$/.test(text)||Math.abs(centers[0]-(text.length===2?51:59))>5)return null
    return Number(text)
  }
  function totalStars(line){
    const text=boardDigits(pixels(line),line.width,0,0,line.width,line.height,29,45)
    return /^(0|[1-9]\d{0,3})$/.test(text)?Number(text):null
  }
  function boardUnits(board,previous=''){
    const known=[],unknown=[],occupied=new Set(),units=[]
    // 连在一起的机体可能有多个 2×2 候选框。用左上角的 01～04 定位，仍最多上阵 3 台。
    for(let pos=0;pos<30;pos++){
      if(pos%6===5)continue
      const cells=[pos,pos+1,pos+6,pos+7]
      const covered=cells.filter(p=>board[p].covered).length
      if(covered<3)continue
      const face=board[pos].face
      const text=boardDigits(pixels(face),face.width,7,1,79,55,42,43)
      if(/^0[1-4]$/.test(text))known.push({pos,cells,index:Number(text)-1})
      else if(covered===4)unknown.push({pos,cells,index:null})
    }
    for(const {pos,cells,index} of known.concat(unknown)){
      if(units.length===3||cells.some(p=>occupied.has(p)))continue
      units.push({pos,index})
      for(const p of cells){
        occupied.add(p)
        board[p].covered=true
        board[p].state='TS'.includes(previous[p])?'T':'O'
      }
    }
    for(const u of units)if(known.filter(v=>v.index===u.index).length>1)u.index=null
    return units.sort((a,b)=>a.pos-b.pos)
  }

  // 用格挡盾牌的顶边定位，再按会心、闪避和破招图标复核间距，不依赖窗口或盘面位置。
  function locateStats(a,w,h){
    const purple=i=>Math.abs(a[i]-184)<32&&Math.abs(a[i+1]-166)<32&&a[i+2]>195
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      if(!purple(4*(y*w+x)))continue
      const left=x
      while(x<w&&purple(4*(y*w+x)))x++
      const width=x-left,cx=(x+left)/2
      if(width<9||width>100||purple(4*((y-1)*w+Math.floor(cx))))continue
      let pink=0,top,bottom
      for(let j=Math.max(0,y-7*width);j<y-3*width;j++){
        for(let k=left;k<x;k++){
          const i=4*(j*w+k)
          if(a[i]>193&&a[i+1]<130&&a[i+2]>93&&a[i+2]<186){
            top??=j;bottom=j;pink++
          }
        }
      }
      if(pink<width*width*.12)continue
      const cy=(top+bottom+1)/2,s=(y-cy)/124
      if(Math.abs(width/s-26)>7||cy<455*s||cy+154*s>h||cx+194*s>w)continue
      let blue=0,yellow=0
      for(let j=Math.round(cy+30*s);j<cy+108*s;j++)for(let k=left;k<x;k++){
        const i=4*(j*w+k)
        if(j<cy+64*s&&a[i]<155&&a[i+1]>143&&a[i+2]>194)blue++
        if(j>cy+73*s&&a[i]>175&&a[i+1]>175&&a[i+2]<115)yellow++
      }
      if(blue>75*s*s&&yellow>70*s*s)return {cx,cy,s}
    }
    return null
  }

  // 只取绿色选框内头像的颜色分布，避开下方战力数字。
  function selectedFace(src,a,w,h,s){
    const green=(x,y)=>{
      const i=4*(y*w+x)
      return Math.abs(a[i]-160)<46&&a[i+1]>218&&Math.abs(a[i+2]-127)<49
    }
    const inset=Math.max(1,Math.round(2*s))
    for(let y=0;y<h-275*s;y+=Math.max(1,Math.floor(3*s)))for(let x=0;x<w;x++){
      if(!green(x,y))continue
      const left=x
      while(x<w&&green(x,y))x++
      const size=x-left
      if(Math.abs(size/s-297)>15||!green(left+inset,Math.round(y+size*.7))||!green(x-1-inset,Math.round(y+size*.7)))continue
      const face=canvas(150,150),ctx=face.getContext('2d')
      ctx.drawImage(src,left+size*.04,y+size*.03,size*.92,size*.92,0,0,150,150)
      const thumb=canvas(12,12),dst=thumb.getContext('2d')
      dst.imageSmoothingQuality='high'
      dst.drawImage(face,0,0,150,112,0,0,12,12)
      const code=Array.from(pixels(thumb).filter((_,i)=>i%4!==3),n=>(n>>4).toString(16)).join('')
      return {face,code}
    }
    return {}
  }

  // 养成数值位于白色括号内，其他主数值为黄色，绿色加成只保留在预览中。
  function statNumber(line,training){
    const a=pixels(line),columns=new Uint8Array(line.width)
    const ink=training?(r,g,b)=>Math.min(r,g,b)>147&&Math.max(r,g,b)-Math.min(r,g,b)<45:
      (r,g,b)=>r>148&&g>148&&r-b>20&&g-b>20
    for(let y=0;y<line.height;y++)for(let x=0;x<line.width;x++){
      const i=4*(y*line.width+x)
      if(ink(a[i],a[i+1],a[i+2]))columns[x]++
    }
    const parts=[]
    for(let x=0;x<columns.length;x++){
      if(!columns[x])continue
      const start=x
      while(columns[x])x++
      if(x-start>=3)parts.push([start,x-start])
    }
    if(training){parts.shift();parts.pop()}
    if(!parts.length||parts.length>4)return null
    let value=''
    for(const [x,w] of parts){
      if(w<5||w>18)return null
      const mask=glyph(crop(line,x,0,w,line.height),ink,16)
      const hit=readText(mask,[...'0123456789'],['30px Arial','30px "Microsoft YaHei"','30px sans-serif'],16)
      if(!(hit.loss<.29&&hit.gap>.012))return null
      value+=hit.name
    }
    return Number(value)
  }

  function unit(src){
    const w=src.width,h=src.height,c=canvas(w,h)
    c.getContext('2d').drawImage(src,0,0)
    const a=pixels(c),pos=locateStats(a,w,h)
    if(!pos)return null
    const {cx,cy,s}=pos
    const rows=[-421,-383,-345,-231,-193,-1,45,91,137].map((dy,i)=>{
      const line=canvas(310,36)
      line.getContext('2d').drawImage(src,cx-24*s,cy+(dy-18)*s,310*s,36*s,0,0,310,36)
      const start=i<3?128:i<5?94:137
      return {line,value:statNumber(crop(line,start,0,i<3?145:108,36),i<3)}
    })
    return {rows,...selectedFace(src,a,w,h,s)}
  }

  // 买入页由左侧选项卡的绿色下划线定位。回收页的下划线在右半，不能当成商品。
  function buyTab(panel){
    const a=pixels(panel)
    function stripe(offset){
      for(let y=4;y<22;y++){
        let n=0
        for(let x=offset;x<offset+250;x++){
          const i=4*(y*panel.width+x),r=a[i],g=a[i+1],b=a[i+2]
          if(g>172&&g>r+36&&g>b+52)n++
        }
        if(n>195)return true
      }
      return false
    }
    return stripe(78)&&!stripe(366)
  }

  function parsePT(text,balance){
    // “本次花费 / 当前持有 PT” 取斜线后的余额，不扣减尚未确认的交易。
    const match=balance?/^\d{1,6}\/(\d{1,6})PT$/.exec(text):/^([1-9]\d{0,5})PT$/.exec(text)
    return match?Number(match[1]):null
  }
  function readPT(line,balance){
    const a=pixels(line),cols=new Uint8Array(line.width)
    // 彩色价签压缩后蓝色容易渗入深色笔画，同时参考绿色通道。
    const ink=balance?(r,g,b)=>Math.min(r,g,b)>130:(r,g,b)=>Math.max(r,g,b)+g<280
    for(let y=0;y<line.height;y++)for(let x=0;x<line.width;x++){
      const i=4*(y*line.width+x)
      if(ink(a[i],a[i+1],a[i+2]))cols[x]++
    }
    const styles=balance?['bold 30px Arial','bold 30px "Microsoft YaHei"','30px Arial']:
      ['30px Arial','30px "Microsoft YaHei"','30px SimHei']
    let text=''
    for(let x=0;x<line.width;x++){
      if(!cols[x])continue
      const start=x
      while(cols[x])x++
      if(x-start<5||x-start>22||text.length>=15)return null
      const part=glyph(crop(line,start,0,x-start,line.height),ink,16)
      const hit=readText(part,[...'0123456789/PT'],styles,16)
      if(!(hit.loss<.27&&hit.gap>.012))return null
      text+=hit.name
    }
    return parsePT(text,balance)
  }

  function readShop(src,box,card){
    // 以棋盘左上角为原点复用格距，统一窗口边框、黑边和缩放。
    const panel=canvas(800,900)
    panel.getContext('2d').drawImage(src,800-151*box.x/box.sx,12-151*box.y/box.sy,
      151*src.width/box.sx,151*src.height/box.sy)
    const shop=[],tradeScreen=buyTab(panel)
    if(!tradeScreen)return {shop,tradeScreen,pt:null,ptFace:null}
    const ptFace=crop(panel,280,847,340,40),pt=readPT(ptFace,true)
    for(let slot=0;slot<6;slot++){
      const col=slot%3,row=Math.floor(slot/3),x=60+197*col,y=107+319*row
      // 商品是长卡。分别归一化主图和卡名，避免把价格栏或“已有”贴纸当作卡名。
      const face=canvas(134,134),ctx=face.getContext('2d')
      ctx.drawImage(panel,x,y+3,179,136,0,0,134,102)
      ctx.drawImage(panel,x,y+148,179,40,0,102,134,30)
      const cap=quality(face)
      if(!cap)continue
      const item=card(face,cap,'商店 '+(row+1)+' 行 '+(col+1)+' 列',false,slot)
      item.price=readPT(crop(panel,x+9,y+191,161,34),false)
      shop.push(item)
    }
    return {shop,tradeScreen,pt,ptFace}
  }

  function analyze(src,cards,templates={},learned=[],previous='',boxes=[]){
    const bank=samples(cards,templates,learned),names=Object.keys(cards)
    const box=locate(src),c=normalize(src,box)
    const title=glyph(crop(c,205,32,170,43),(r,g,b)=>Math.min(r,g,b)>188)
    // Arial 的窄加号更接近「聚光灯++」标题，中文沿用系统回退字体。
    const hit=boxes.length>1?readText(title,boxes,['bold 30px "Microsoft YaHei"','bold 30px SimHei','bold 30px SimSun','bold 30px Arial'],64):{}
    const preset=hit.loss<.22&&hit.gap>.06?hit.name:''
    const seen=[],board=[]
    function card(face,cap,place,side,slot){
      const weights=[],code=icon(face,weights),kind=badge(face)
      let {name,suggestions}=matchIcon(code,cap,kind,cards,bank,weights)
      let origin=name?'图标':''
      // 棋盘只印星数，右侧仓库及商店在色条上印卡名。
      if(!name&&typeof place==='string'){
        const options=names.filter(k=>(!kind||cards[k].kindId===kind)&&(!cap||(cards[k].rarityCap??cards[k].cap)===cap))
        const text=label(face,options)
        if(text.loss<.26&&text.gap>.04){name=text.name;origin='字形待核'}
      }
      return {face,cap:cap||cards[name]?.cap||0,place,code,name,kind,suggestions,origin,side,slot}
    }
    for(let p=0;p<36;p++){
      const x=151*(p%6)+75.5,y=150+151*Math.floor(p/6)+75.5
      const face=crop(c,x-67,y-67,134,134),cap=quality(face),a=pixels(face)
      let tint=0,neutral=0,mid=0,edge=0,pink=0
      for(let j=0;j<134;j++)for(let i=0;i<134;i++){
        const z=(j*134+i)*4,r=a[z],g=a[z+1],b=a[z+2]
        if(i+j<50&&r>202&&r-g>24&&b-g>15)tint++
        if(i>8&&i<125&&j>9&&j<125&&Math.max(r,g,b)-Math.min(r,g,b)<19)neutral++
        if(j>=96&&j<106){
          if(i>=48&&i<86)mid+=g/380
          if((i>=10&&i<21)||(i>=113&&i<124))edge+=g/220
        }
        if(i<5&&b>160&&r>156&&b-g>16)pink++
      }
      const covered=cap===null&&(neutral<7000||(neutral<9400&&pink<25))
      const open=cap!==null||covered||edge>139
      const special=cap!==null?tint>190:covered?['S','T'].includes(previous[p]):edge-mid>8
      const state=open?(special?'T':'O'):(special?'S':'L')
      board.push({state,covered,face})
      if(cap!==null)seen.push({...card(face,cap,p,false),actualStars:cardStars(face)})
    }
    const units=boardUnits(board,previous)
    // 头像局部白底有时会被当成卡片。仅在机位编号及覆盖范围确认后移除。
    for(let i=seen.length-1;i>=0;i--)if(board[seen[i].place].covered)seen.splice(i,1)
    // 右侧卡槽横向固定，纵向跟随滚动条。检测白底横带，再核验下方品质条。
    for(let col=0;col<3;col++){
      const x=Math.round((1065+157.6*col))
      const a=pixels(crop(c,x,202,134,771))
      let begin=-1,miss=0
      for(let y=0;y<778;y++){
        let count=0
        for(let i=0;i<134;i++){
          const z=4*(y*134+i)
          if(Math.min(a[z],a[z+1],a[z+2])>215)count++
        }
        if(count>=24){if(begin<0)begin=y;miss=0}
        else if(begin>=0&&++miss>5){
          if(y-begin>=94&&begin+131<=771){
            const face=crop(c,x,202+begin,134,134),cap=quality(face)
            const row=Math.floor(begin/153)
            if(cap!==null)seen.push(card(face,cap,'右'+(col+1)+'列 · '+(row+1),true,row*3+col))
          }
          begin=-1
        }
      }
    }
    const trade=readShop(src,box,card)
    const visible=seen.concat(trade.shop)
    const known=visible.filter(q=>q.name).map(q=>[q.name,q.code])
    for(const a of visible.filter(q=>!q.name)){
      const {name}=matchIcon(a.code,a.cap,a.kind,cards,known)
      if(name&&(!a.suggestions.length||a.suggestions[0]===name)&&
          matchIcon(a.code,a.cap,a.kind,cards,bank.concat(known)).name===name){
        a.name=name;a.cap||=cards[name].cap;a.origin='同图标'
      }
    }
    const onBoard=seen.filter(a=>!a.side).length
    if(board.filter(a=>a.covered).length>15||board.every(a=>a.state==='L'))throw Error('画面不完整，请使用芯盒全屏截图。')
    return {board,seen,onBoard,budget:budget(c),box,preset,units,totalStars:totalStars(crop(c,40,30,94,39)),...trade}
  }
  // 版型仅决定底纹，解锁进度以截图或当前对局为准。
  function pattern(grid,layout){
    return [...grid].map((v,p)=>{
      if(v==='X')return v
      const special='ST'.includes(layout[p])
      return 'OT'.includes(v)?(special?'T':'O'):(special?'S':'L')
    }).join('')
  }
  // 只沿三列卡栏的整行滚动。重叠区必须完全一致，排列有歧义时不累加。
  function stitch(previous,current){
    if(!previous.length||!current.length)return null
    let match=null
    for(let offset=3-Math.floor(current.length/3)*3;offset<=previous.length-3;offset+=3){
      const start=Math.max(0,offset),end=Math.min(previous.length,offset+current.length)
      const shared=previous.slice(start,end)
      if(!shared.every((item,i)=>item===current[start-offset+i]))continue
      if(shared.length===current.length)return {slots:previous,overlap:shared.length}
      if(shared.length===previous.length)return {slots:current,overlap:shared.length}
      if(new Set(shared).size<2)continue
      if(match)return null
      const slots=offset<0?current.slice(0,-offset).concat(previous):previous.concat(current.slice(shared.length))
      match={slots,overlap:shared.length}
    }
    return match
  }
  // 机体属性浮窗与求解器使用的四项顺序不同。
  function unitStats([will,logic,sense,attack,pressure,critical,dodge,breakthrough,block]){
    return {will,logic,sense,attack,pressure,base:[breakthrough,block,critical,dodge]}
  }
  function matchFace(code,faces){
    if(!code)return ''
    const hits=faces.map(([name,saved])=>({name,d:diff(code,saved)})).sort((a,b)=>a.d-b.d)
    if(!hits.length||hits[0].d>.065||hits[1]&&hits[1].d-hits[0].d<.025)return ''
    return hits[0].name
  }
  return {analyze,buyTab,parsePT,icon,matchIcon,samples,badge,quality,diff,label,stitch,pattern,unit,unitStats,matchFace,
    cardStars,totalStars,boardUnits}
})()
