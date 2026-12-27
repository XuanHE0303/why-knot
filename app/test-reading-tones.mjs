import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import './graph.js'

const js=readFileSync(new URL('./weave.js',import.meta.url),'utf8')
const sync=js.slice(js.indexOf('function syncMarkTones('),js.indexOf('function light('))
// Reuse the same rendered spans as comments and follow-ups change.
const marks=['a','b','a b','b a','a'].map(ids=>({dataset:{ids}}))
const turns={querySelectorAll(selector){assert.equal(selector,'mark');return marks}}
const refresh=vm.runInNewContext(sync+'\nlet idx; threads=>{idx=buildIndex(threads);syncMarkTones()}',{turns,...globalThis.weaveGraph})
const a={id:'a',note:''},b={id:'b',note:''}
const root={id:'root',pins:[a,b]}
const branch={id:'child',parent:'root',from:'a',pins:[]}
function check(threads,left,right,overlap,primary){
  refresh(threads)
  assert.deepEqual(marks.map(m=>m.dataset.tone),[left,right,overlap,overlap,left])
  assert.deepEqual(marks.slice(2,4).map(m=>m.dataset.primary),primary)
}
check([root],'plain','plain','plain',['b','a'])
a.note='一个想法'
check([root],'noted','plain','noted',['a','a'])
b.note='另一条备注'
check([root],'noted','noted','noted',['b','a'])
check([root,branch],'asked','noted','asked',['a','a'])
a.note=''
check([root,branch],'asked','noted','asked',['a','a'])
check([root],'plain','noted','noted',['b','b'])
b.note='  '
check([root],'plain','plain','plain',['b','a'])
console.log('PASS · reading highlights, note edits, branch changes, overlapping excerpts and primary targets')
