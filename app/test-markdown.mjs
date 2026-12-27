import assert from 'node:assert/strict'
import './markdown.js'

const exportMD=globalThis.weaveMarkdown
const md='## 模型比较\n\n|模型|速度|\n|---|---|\n|A|快|\n\n```js\nconst a=1\n```'
const root={id:'r',title:'机器人 / AI: [研究] 🧵',draft:'待研究',
  turns:[{id:'q1',q:'研究什么？',text:md,kind:'ChatGPT · 模型 A',sources:[['论文','https://arxiv.org/abs/2307.01928'],['无效','javascript:alert(1)']]}],
  pins:[{id:'p1',turn:'q1',label:'摘录 A',text:'模型比较',note:'我的想法\n第二行',prompt:'隐藏提示'}]}
const a={id:'a',title:'两个方向',parent:'r',from:'p1',source:'模型比较',sourceQuestion:'研究什么？',
  turns:[{id:'q2',q:'方案甲',text:'先测速度。'}],pins:[{id:'p2',turn:'q2',label:'速度',text:'测速度'}]}
const b={id:'b',title:'两个方向',parent:'r',from:'p1',source:'模型比较',turns:[{id:'q3',q:'方案乙',text:'再测精度。'}],pins:[]}
const child={id:'c',title:'第二层追问',parent:'a',from:'p2',source:'测速度',turns:[],pins:[],draft:'怎样测量？\n第二行'}
const unrelated={id:'x',title:'外部私密标题',turns:[{id:'q4',q:'外部私密问题',text:'外部私密回答'}],
  pins:[{id:'p3',turn:'q4',label:'外部私密摘录',text:'外部私密内容',note:'外部私密联想'}]}
const state={active:'c',threads:[root,a,unrelated,b,child],links:[{a:'p3',b:'p1',type:'相互补充',reason:'外部私密关联理由'}],
  proposed:[{a:'p3',b:'p1',reason:'未确认关联'}],muted:[{a:'p3',b:'p1',reason:'已忽略的建议'}],profile:'账号信息'}
const original=structuredClone(state)

function valid(result){
  const {text,filename}=result
  assert.ok(filename.endsWith('.md')&&Buffer.byteLength(filename)<255)
  assert.doesNotMatch(filename,/[\/\\:?*"<>|\x00-\x1f]/)
  assert.doesNotMatch(text,/未确认关联|账号信息|已忽略的建议|隐藏提示|javascript:/)
  const anchors=[...text.matchAll(/<a id="([^"]+)">/g)].map(m=>m[1])
  assert.equal(anchors.length,new Set(anchors).size)
  for(const m of text.matchAll(/\]\(#([^)]+)\)/g))assert.ok(anchors.includes(m[1]),m[1])
  return text
}

const network=valid(exportMD(state))
assert.equal(network,valid(exportMD(state,'r','network')))
for(const phrase of [md,'论文](https://arxiv.org/abs/2307.01928)','我的想法\n> 第二行','方案甲','方案乙','第二层追问',
  '尚无完整回答','怎样测量？\n> 第二行','未导出','相互补充','ChatGPT · 模型 A'])assert.ok(network.includes(phrase),phrase)
assert.doesNotMatch(network,/外部私密/)
assert.match(network,/从这里追问\*\*\n\n- \[2 · 两个方向\]\(#weave-2\)\n- \[4 · 两个方向\]\(#weave-4\)/)
assert.equal(network.match(/方案甲/g).length,1)
const one=valid(exportMD(state,'a','thread'))
assert.notEqual(exportMD(state,'a','thread').filename,exportMD(state,'b','thread').filename)
assert.match(one,/原问题\*\*\n\n> 研究什么？/)
assert.match(one,/原文摘录\*\*\n\n> 模型比较/)
assert.match(one,/方案甲/)
assert.doesNotMatch(one,/我的想法|方案乙|外部私密|怎样测量|模型 A/)
const all=valid(exportMD(state,'c','all'))
const fullBranch={...b,from:undefined,parentTurn:'q1',source:md}
const full={threads:[root,fullBranch],active:'b'}
const linked=valid(exportMD(full))
assert.equal(linked.split('模型比较\n\n|模型').length,2)
assert.match(linked,/\(#weave-1-turn-1\)/)
assert.match(valid(exportMD(full,'b','thread')),/原文摘录/)
assert.match(all,/外部私密摘录/)
assert.match(all,/外部私密关联理由/)
assert.doesNotMatch(all,/未导出/)
assert.deepEqual(state,original)

const sharing=structuredClone(state)
sharing.links.push({a:'p1',b:'p2',type:'例证',reason:'笔记理由'})
sharing.threads.at(-1).title='私密草稿标题'
const carry=exportMD(sharing,'a','network',{resume:true,question:'请验证实验设计'})
assert.match(carry.filename,/-ChatGPT\.md$/)
const clean=valid(carry)
assert.match(clean,/接着「2 · 两个方向」/)
assert.match(clean,/请验证实验设计/)
assert.match(clean,/方案甲/)
assert.match(clean,/摘录关联/)
assert.match(clean,/例证/)
assert.doesNotMatch(clean,/我的想法|笔记理由|待研究|怎样测量|私密草稿标题|外部私密/)
const detailed=valid(exportMD(sharing,'r','network',{resume:true,notes:true,drafts:true}))
assert.match(detailed,/我的想法/)
assert.match(detailed,/笔记理由/)
assert.match(detailed,/怎样测量/)
assert.doesNotMatch(detailed,/外部私密/)
assert.doesNotMatch(valid(exportMD(sharing,'a','thread',{resume:true,notes:true})),/方案乙|笔记理由|我的想法/)
assert.match(valid(exportMD(sharing,'a','all',{resume:true})),/外部私密问题/)
assert.doesNotMatch(valid(exportMD(sharing,'a','all',{resume:true})),/外部私密联想|外部私密关联理由/)
console.log('PASS · ChatGPT continuation, source scope, draft and note privacy')

const sourced=structuredClone(state)
Object.assign(sourced.threads[0].turns[0],{
  text:'机器人如何提问？〔1〕 未知〔2〕',cited:true,filenames:['访谈.docx'],
  sources:[['研究网页','https://example.org/articles/(paper)?q=1'],['非法','javascript:bad()']]
})
const cited=valid(exportMD(sourced,'r','thread'))
assert.ok(cited.includes('[〔1〕](https://example.org/articles/%28paper%29?q=1) 未知〔2〕'))
assert.ok(cited.includes('1. [研究网页](https://example.org/articles/%28paper%29?q=1)'))
assert.ok(cited.includes('访谈.docx'))

// Removing an excerpt does not delete the child conversation or its source.
const withoutPin=structuredClone(state)
withoutPin.threads[0].pins=[]
assert.match(valid(exportMD(withoutPin)),/原文摘录\*\*\n\n> 模型比较/)
const odd={id:'o',title:'<>\n![title](/)\n'+'🧵'.repeat(200),turns:[{q:'',text:'```txt\n未完成的代码'}],draft:'待补充'}
assert.match(valid(exportMD({threads:[odd]},'o','thread')),/未完成的代码\n```\n\n### 草稿/)
assert.throws(()=>exportMD(state,'missing','network'),/没有找到/)
assert.throws(()=>exportMD(state,'a','other'),/导出范围/)
console.log('PASS · Markdown scopes, siblings, deep branches, excerpts, drafts, references, links, filenames and privacy')
