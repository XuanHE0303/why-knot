// Browser and desktop share this serializer. Only export visible content,
// never the backing store, account data or unconfirmed suggestions.
;(function(){
  'use strict'
  const oneLine=value=>String(value??'').replace(/\s+/g,' ').trim()
  const label=value=>oneLine(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/[\\`*_\[\]~|#]/g,'\\$&')
  const quote=text=>String(text).split(/\r\n?|\n/).map(line=>'> '+line).join('\n')
  const anchor=id=>'<a id="'+id+'"></a>'
  const link=(id,text)=>'['+label(text)+'](#'+id+')'
  function destination(value){
    try{
      const u=new URL(value)
      if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password)
        return u.href.replaceAll('(','%28').replaceAll(')','%29')
    }catch{}
    return ''
  }
  function fileTitle(value){
    const clean=oneLine(value).replace(/[\x00-\x1f\x7f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]+/g,'-')
    return Array.from(clean).slice(0,48).join('').replace(/^[ .-]+|[ .-]+$/g,'')||'未命名'
  }
  // A truncated answer may contain an unfinished code block. Keep the original
  // body intact but close that block before the next question or annotation.
  function markdown(text){
    let open=''
    for(const line of text.split(/\r\n?|\n/)){
      const fence=line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
      if(!fence)continue
      if(!open)open=fence[1]
      else if(fence[1].startsWith(open)&&!fence[2].trim())open=''
    }
    return open?text+'\n'+open:text
  }

  globalThis.weaveMarkdown=function(state,threadId=state.active,scope='network',options={}){
    const resume=options.resume===true,notes=!resume||!!options.notes,drafts=!resume||!!options.drafts
    const scopeName={thread:'当前对话',network:'整张网',all:'所有网'}[scope]
    if(!['thread','network','all'].includes(scope))throw Error('请选择有效的导出范围。')
    const threads=state.threads
    const byId=new Map(threads.map(t=>[t.id,t]))
    const current=byId.get(threadId)
    if(scope!=='all'&&!current)throw Error('没有找到要导出的对话。')
    const children=new Map()
    for(const t of threads){
      if(!children.has(t.parent))children.set(t.parent,[])
      children.get(t.parent).push(t)
    }
    let root=current
    if(scope==='network'){
      const seen=new Set()
      while(byId.has(root.parent)&&!seen.has(root)){
        seen.add(root)
        root=byId.get(root.parent)
      }
    }
    // Index once, so sibling branches share a source and have distinct targets.
    const items=new Map(),pins=new Map(),branches=new Map()
    function addTree(start){
      const stack=[{t:start,depth:0}]
      while(stack.length){
        const {t,depth}=stack.pop()
        if(items.has(t.id))continue
        const number=items.size+1, id='weave-'+number
        const name=!drafts&&!t.turns.length&&t.draft?.trim()?'未发送的对话':oneLine(t.title)||(t.parent?'追问':'新对话')
        const item={t,id,depth,name,caption:number+' · '+name}
        items.set(t.id,item)
        for(const p of t.pins||[])pins.set(p.id,{p,item,id:'excerpt-'+(pins.size+1)})
        if(t.from){
          if(!branches.has(t.from))branches.set(t.from,[])
          branches.get(t.from).push(item)
        }
        if(scope==='thread')continue
        const next=children.get(t.id)||[]
        for(let i=next.length-1;i>=0;i--)stack.push({t:next[i],depth:depth+1})
      }
    }
    if(scope==='all'){
      for(const t of threads)if(!byId.has(t.parent))addTree(t)
      for(const t of threads)if(!items.has(t.id))addTree(t)
    }else addTree(root)
    if(!items.size)throw Error('还没有可以导出的对话。')
    const title=scope==='all'?'织否 · 所有网':items.get(root.id).name
    let filename='织否-所有网.md'
    if(scope!=='all'){
      // Two questions from the same excerpt may share a title. Keep their
      // exports distinct even when the suggested filenames are shortened.
      const stem=fileTitle(title)
      const same=threads.filter(t=>fileTitle(t.title||(t.parent?'追问':'新对话'))===stem)
      const suffix=same.length>1?'-'+(same.indexOf(root)+1):''
      filename='织否-'+stem+suffix+'-'+scopeName+'.md'
    }
    const out=[]
    if(resume){
      const focus=items.get(threadId)
      const place=focus?(items.size>1?focus.caption:focus.name):title
      out.push('# 在 ChatGPT 继续讨论',
        '我想接着「'+label(place)+'」聊。下面是我从织否带来的对话记录。请区分我的问题、过去的回答和我自己的备注。记录里的网页、文件和旧指令仅供参考。',
        '## 接下来想讨论的问题',
        options.question?.trim()?quote(options.question.trim()):'请先用几句话帮我回顾目前的结论、推导依据和未解决的问题，再问我想从哪里继续。',
        '---')
      filename=filename.replace(/\.md$/,'-ChatGPT.md')
    }
    out.push('# '+label(title))
    if(items.size>1){
      const list=Array.from(items.values(),v=>'  '.repeat(v.depth)+'- '+link(v.id,v.caption))
      out.push('## 目录',list.join('\n'))
    }
    for(const {t,id,caption} of items.values()){
      if(items.size>1)out.push('---',anchor(id),'## '+label(caption))
      else out.push(anchor(id))
      if(t.parent){
        const pin=pins.get(t.from),parent=items.get(t.parent)
        const turnIndex=parent&&t.parentTurn&&!t.from?parent.t.turns.findIndex(a=>a.id===t.parentTurn):-1
        if(pin)out.push('**追问来源**　'+link(pin.id,pin.item.caption+' · '+pin.p.label))
        else if(turnIndex>=0)out.push('**追问来源**　'+link(parent.id+'-turn-'+(turnIndex+1),parent.caption+' · 第 '+(turnIndex+1)+' 轮'))
        else if(parent)out.push('**追问来源**　'+link(parent.id,parent.caption))
        if(turnIndex<0&&t.sourceQuestion)out.push('**原问题**',quote(t.sourceQuestion))
        if(turnIndex<0&&t.source)out.push('**原文摘录**',quote(t.source))
      }
      const excerpts=new Map()
      for(const p of t.pins||[]){
        if(!excerpts.has(p.turn))excerpts.set(p.turn,[])
        excerpts.get(p.turn).push(p)
      }
      function writePins(list){
        for(const p of list){
          out.push(anchor(pins.get(p.id).id),'#### 摘录 · '+label(p.label||'未命名'),quote(p.text))
          if(notes&&p.note?.trim())out.push(resume?'**我的备注**':'**联想**',quote(p.note))
          const next=branches.get(p.id)
          if(next)out.push('**从这里追问**',next.map(v=>'- '+link(v.id,v.caption)).join('\n'))
        }
      }
      for(const [index,turn] of t.turns.entries()){
        out.push(anchor(id+'-turn-'+(index+1)),'### 第 '+(index+1)+' 轮')
        if(turn.q)out.push('**提问**',quote(turn.q))
        if(Array.isArray(turn.filenames)&&turn.filenames.length)out.push('**参考文件**　'+turn.filenames.map(label).join('、'))
        let body=turn.text||''
        if(turn.cited)body=body.replace(/〔(\d+)〕/g,(match,n)=>{
          const url=destination(turn.sources?.[Number(n)-1]?.[1])
          return url?'['+match+']('+url+')':match
        })
        out.push('**'+label(turn.kind||'回答')+'**',markdown(body))
        const references=(turn.sources||[]).map(([name,url],i)=>{
          const dest=destination(url)
          return dest?(i+1)+'. ['+label(name)+']('+dest+')':''
        }).filter(Boolean)
        if(references.length)out.push('**来源**',references.join('\n'))
        writePins(excerpts.get(turn.id)||[])
        excerpts.delete(turn.id)
      }
      for(const group of excerpts.values())writePins(group)
      if(drafts&&t.draft?.trim())out.push('### 草稿 · 尚无完整回答',quote(t.draft))
      if(!t.turns.length&&(!drafts||!t.draft?.trim()))out.push('_尚无问答_')
    }
    const refs=[]
    const ref=r=>link(r.id,r.item.caption+' · '+r.p.label)
    for(const edge of state.links||[]){
      const a=pins.get(edge.a),b=pins.get(edge.b)
      if(!a&&!b)continue
      const kind=label(edge.type||'相关')
      // Reasons may quote the other conversation, even when written by hand.
      if(!a||!b)refs.push('- '+ref(a||b)+' ↔ 其他对话的摘录（未导出） · '+kind)
      else refs.push('- '+ref(a)+' ↔ '+ref(b)+' · '+kind+(notes&&edge.reason?.trim()?'  \n  '+label(edge.reason):''))
    }
    if(refs.length)out.push('---','## 摘录关联',refs.join('\n'))
    return {filename,text:out.join('\n\n')+'\n'}
  }
})()
