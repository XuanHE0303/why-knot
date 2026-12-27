import assert from 'node:assert/strict'
import './graph.js'
const {matches,buildIndex,aiPrompt,aiResult,pairKey,pinTone,studyCounts:counts}=globalThis.weaveGraph
const quote=(id,text,note='')=>({id,text,note,label:text.slice(0,5)})
const a=quote('a','网能把远处的振动传回来','可不可以让相关笔记只在我需要时出现？')
const b=quote('b','写论文时，能不能让相关笔记在我停下来时出现？')
const root={id:'r',pins:[a]},child={id:'c',parent:'r',pins:[quote('d',a.text)]},leaf={id:'f',parent:'c',pins:[quote('e','主动提醒与写作')]},other={id:'q',pins:[b]}
const {groups,owners,pins}=buildIndex([root,child,leaf,other])
assert.equal(groups.size,2)
assert.equal(owners.get('f').root,root)
assert.equal(pinTone(pins.get('d')),'plain')
assert.equal(pinTone(pins.get('a')),'noted')
const more={id:'x',parent:'r',from:'a',pins:[]}
const followups=buildIndex([root,child,leaf,more]).pins
assert.equal(pinTone(followups.get('a')),'asked')
assert.equal(followups.get('a').followups[0],more)
assert.equal(pinTone(followups.get('d')),'plain')
assert.equal(pinTone({p:{note:'   '},followups:[]}),'plain')
assert.equal(owners.get('f').items.length,3)
const hints=matches(pins,new Set())
assert.equal(hints.length,1)
assert.equal(hints[0].b,'b')
assert.equal(matches(pins,new Set([pairKey('b','a')])).length,0)
const A=pins.get('a'),pool=[pins.get('b'),pins.get('d')]
assert(!aiPrompt(A,pool).includes(a.note))
const good={index:0,type:'方法迁移',reason:'振动提示可启发笔记提醒。',left:'振动传回来',right:'相关笔记'}
const result=aiResult(JSON.stringify([good,good,{...good,index:1},{...good,index:7}]),A,pool)
assert.equal(result.length,1)
for(const item of [{...good,left:'虚构的引文'},{...good,right:'虚构的引文'},{...good,index:1,right:good.left},{...good,index:2},null,{}]){
 assert.equal(aiResult(JSON.stringify([item]),A,pool).length,0)
}
assert.throws(()=>aiResult('bad data',A,pool))
assert.equal(aiResult('[]',A,pool).length,0)
console.log('PASS · web grouping, nested branches, local reminder, suppression, AI payload, evidence validation, deduplication')

const picked=[root,more,other],pairs=[{a:a.id,b:b.id,reason:'private'}]
const summary=counts(picked,pairs,buildIndex(picked))
assert.equal(summary['已追问含草稿'],1)
assert.equal(summary['其中同时有备注'],1)
assert.equal(summary['仅划线'],1)
assert.equal(summary['其中跨网关联'],1)
assert.equal(counts([root],pairs,buildIndex(picked))['已确认关联'],0)
assert.ok(Object.values(summary).every(Number.isSafeInteger))
console.log('PASS · aggregate study export excludes free text, notes, identifiers and out-of-scope links')
