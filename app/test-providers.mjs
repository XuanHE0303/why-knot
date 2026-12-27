import assert from 'node:assert/strict'
import {createProviders} from './providers.mjs'
import {createDeepSeek} from './deepseek.mjs'

// Exercise the full key path with mocked transport. The other provider must
// never receive a prompt if its connection ID has changed in another tab.
const gpt=new Map(),calls=[]
const chatgpt={
  status:browser=>({connection:gpt.get(browser),online:gpt.has(browser),profiles:[]}),
  start:browser=>calls.push('start-'+browser),
  finish:browser=>gpt.set(browser,'login-'+browser),
  cancel:browser=>calls.push('cancel-'+browser),
  models:async()=>[{slug:'mock'}],
  ask:async browser=>{calls.push('ask-'+browser);return 'answer'},
  logout:browser=>gpt.delete(browser)
}
const gate=Promise.withResolvers()
const ds=createDeepSeek(async(url,init)=>{
  if(url.endsWith('/models')){
    if(init.headers.Authorization==='Bearer pending')await gate.promise
    if(init.headers.Authorization==='Bearer rejected')return new Response('',{status:401})
    return Response.json({data:[{id:'mock'}]})
  }
  return new Response('data: {"choices":[{"delta":{"content":"hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
})
const router=createProviders(chatgpt,ds)
router.start('one')
await router.finish('one')
const signed=router.status('one')
assert.ok(signed.capabilities.search)
await assert.rejects(router.connectDeepSeek('one','test-key'),{status:409})
const pending=router.connectDeepSeek('two','pending')
assert.throws(()=>router.start('two'),{status:409})
await assert.rejects(router.connectDeepSeek('two','test-key'),{status:409})
gate.resolve()
assert.deepEqual(await pending,{connected:true})
const two=router.status('two')
assert.equal(two.provider,'deepseek')
assert.equal(two.capabilities.images,false)
assert.equal(two.capabilities.search,false)
assert.ok(!JSON.stringify(two).includes('pending'))
assert.throws(()=>router.start('two'),{status:409})
assert.throws(()=>router.finish('two'),{status:409})
const input={model:'mock',turns:[{role:'user',content:'test'}],connection:two.connection}
assert.equal(await router.ask('two',input),'hello')
await assert.rejects(router.ask('one',input),{status:401})
await assert.rejects(router.logout('one',two.connection),{status:401})
await assert.rejects(router.models('two',signed.connection),{status:401})
assert.equal(await router.ask('one',{connection:signed.connection}),'answer')
assert.equal(await router.logout('two',two.connection),true)
await assert.rejects(router.connectDeepSeek('two','rejected'),{status:401})
assert.equal(router.status('two').connection,undefined)
await router.finish('two')
await assert.rejects(router.ask('two',input),{status:401})
assert.deepEqual(calls.filter(c=>c.startsWith('ask')),['ask-one'])
assert.equal(router.status('one').connection,signed.connection)
console.log('PASS · explicit provider switch, concurrent sign-in, browser isolation, failed keys and stale connection IDs')
