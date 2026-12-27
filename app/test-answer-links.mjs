import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

// Exercise the actual renderer without a browser, network or conversation data.
const js=readFileSync(new URL('./weave.js',import.meta.url),'utf8')
const slice=(from,to)=>js.slice(js.indexOf(from),js.indexOf(to,js.indexOf(from)))
class Element {
  constructor(tag,cls='',text=''){
    this.tag=tag;this.className=cls;this.children=[];this.dataset={}
    if(text)this.append(text)
  }
  append(...items){
    for(let item of items){
      if(typeof item==='string')item=textNode(item)
      if(item.tag==='#fragment'){this.append(...item.children);continue}
      this.children.push(item);item.parentElement=this
    }
  }
  replaceWith(...items){
    const parent=this.parentElement,nodes=parent.children
    parent.children=[]
    parent.append(...nodes.flatMap(x=>x===this?items:[x]))
  }
  setAttribute(key,value){this[key]=value}
  closest(tags){return tags.split(',').includes(this.tag)?this:this.parentElement?.closest(tags)}
  all(tag){return [...(this.tag===tag?[this]:[]),...this.children.flatMap(x=>x.all(tag))]}
  get firstChild(){return this.children[0]}
  get lastChild(){return this.children.at(-1)}
  get length(){return this.data?.length}
  get textContent(){return this.data??this.children.map(n=>n.textContent).join('')}
  set textContent(s){this.children=[];this.append(s)}
  get innerText(){return this.hidden?'':this.data??this.children.map(n=>n.innerText).join('')}
}
const el=(...args)=>new Element(...args)
const textNode=data=>Object.assign(el('#text'),{data})
const document={
  createTextNode:textNode,createDocumentFragment:()=>el('#fragment'),
  createTreeWalker(root){
    const iter=root.all('#text').values()
    return {nextNode(){return this.currentNode=iter.next().value}}
  }
}
const {block,markText}=vm.runInNewContext([
  slice('function inline(','function contentFor('),
  slice('function markText(','function seed('),
  slice('function safeLink(','function urlInQuestion('),
  '({block,markText})'
].join('\n'),{
  document,el,URL,button:()=>el('button'),icon:()=>el('svg'),NodeFilter:{SHOW_TEXT:4},
  turns:{querySelectorAll:()=>[]},thread:()=>({pins}),contentFor:()=>[para]
})
const render=(text,kind='p',turn={})=>block(kind,text,0,turn).firstChild
const links=box=>box.all('a').map(x=>x.href)
const src='一、**研究 [原文](https://example.org/a_(b)?x=1&y=2) 参考**，见[**论文**](<https://arxiv.org/abs/2307.01928> "Title")。后文'
const para=render(src),original=src.replaceAll('**','')
assert.equal(para.textContent,original)
assert.equal(para.innerText,'一、研究 原文 参考，见论文。后文')
assert.deepEqual(links(para),['https://example.org/a_(b)?x=1&y=2','https://arxiv.org/abs/2307.01928'])
for(const a of para.all('a')){
  assert.equal(a.className,'answerLink')
  assert.equal(a.target,'_blank')
  assert.equal(a.rel,'noopener noreferrer')
  assert.equal(a.all('strong').length,1)
}
const pins=['https://example.org','后文','论文'].map((s,id)=>{
  const start=original.indexOf(s)
  return {id,a:0,b:0,start,end:start+s.length}
})
markText()
assert.deepEqual(para.all('mark').map(m=>m.innerText),['原文','论文','后文'])
assert.ok(para.all('a').every(a=>!a.all('mark')[0].onclick))
assert.equal(para.textContent,original)
assert.deepEqual(links(render('看（https://example.org/a_(b)），www.example.org/路径。<http://example.com> 以及 (https://example.net).')),
  ['https://example.org/a_(b)','https://www.example.org/%E8%B7%AF%E5%BE%84','http://example.com/','https://example.net/'])
assert.deepEqual(links(render('[不安全](javascript:alert(1)) https://a:b@example.org/ [账号](https://u@www.example.com) ftp://www.example.net')),[])
assert.deepEqual(links(render('\x60https://example.org\x60 \x60\x60https://example.com\x60\x60')),[])
assert.deepEqual(links(render('https://example.org','pre')),[])
assert.deepEqual(links(render('|来源|网站|\n|---|---|\n|[论文](https://example.org)|https://example.net|','table')),
  ['https://example.org/','https://example.net/'])
const cited=render('https://example.org〔1〕 [正文〔1〕](https://example.com)','p',{cited:true,sources:[['文献','https://example.net']]})
assert.deepEqual(links(cited),['https://example.org/','https://example.net/','https://example.com/'])
assert.equal(cited.all('a')[1].className,'cite')
console.log('PASS · clickable URLs, Markdown, CJK, safe targets, citations, tables, code and legacy pin offsets')
