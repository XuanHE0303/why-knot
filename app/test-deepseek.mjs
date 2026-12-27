import assert from 'node:assert/strict'
import {Problem} from './common.mjs'
import {createDeepSeek} from './deepseek.mjs'

// All HTTP requests are simulated. No environment credentials or network access.
const catalog = {data:[
  {id:'deepseek-flash', name:'DeepSeek Flash', effort:{supported_levels:['low','high','max'], default_level:'high'}},
  {id:'next-text'}, {id:'audio', output_modalities:['audio']}, {id:'bad/path'}
]}
const chunk = (delta = {}, finish_reason = null) =>
  'data: ' + JSON.stringify({choices:[{delta, finish_reason}]}) + '\r\n\r\n'
const done = 'data: [DONE]\n\n'
const stream = ': keep-alive\n\n' + chunk({reasoning_content:'hidden'}) +
  chunk({content:'你'}) + chunk({content:'好。',reasoning_content:'hidden'}) + chunk({},'stop') + done
function fragmented(text) {
  const bytes = new TextEncoder().encode(text)
  let cursor = 0
  return new Response(new ReadableStream({
    pull(controller) {
      if (cursor === bytes.length) controller.close()
      else controller.enqueue(bytes.slice(cursor, ++cursor))
    }
  }))
}
const calls = []
let respond = () => fragmented(stream)
const api = createDeepSeek(async (url, init) => {
  assert.equal(init.redirect,'error')
  assert.ok(init.signal instanceof AbortSignal)
  calls.push({url, ...init})
  if (init.method === 'GET') {
    assert.equal(url,'https://api.deepseek.com/models')
    return Response.json(catalog)
  }
  assert.equal(url,'https://api.deepseek.com/chat/completions')
  assert.equal(init.method,'POST')
  return respond(init)
})
const user = 'browser-a', other = 'browser-b'
const mockKey = 'placeholder-only'
assert.equal(api.status(user), null)
for (const bad of ['',null,'x\ny','x'.repeat(513)]) await assert.rejects(api.connect(user,bad),Problem)
assert.equal(calls.length,0)
const current = await api.connect(user,' ' + mockKey + ' ')
const {connection} = current
assert.ok(connection.length >= 32)
assert.equal(calls[0].headers.Authorization, 'Bearer ' + mockKey)
assert.deepEqual(current, {online:true, connection, provider:'deepseek', profiles:[], selected:-1})
assert.deepEqual(api.status(user), current)
assert.equal(api.status(other), null)
const second = await api.connect(other,'another-placeholder')
assert.notEqual(second.connection, connection)
await assert.rejects(api.models(user,second.connection),{status:401})
const list = await api.models(user,connection)
assert.deepEqual(list, [
  {slug:'deepseek-flash',label:'DeepSeek Flash',efforts:['none','low','high','max'],defaultEffort:'high'},
  {slug:'next-text',label:'next-text'}
])
list[0].efforts.push('fake')
const turns = [
  {role:'user',content:'第一问'}, {role:'assistant',content:'回答',reasoning_content:'hidden'},
  {role:'user',content:'再问'}
]
const input = {model:'deepseek-flash', connection, turns, effort:'high', materials:[{name:'论文',text:'样本',private:'hidden'}]}
const fragments = [], info = []
const answer = await api.ask(user,input,{onText:x=>fragments.push(x), onInfo:x=>info.push(x)})
assert.deepEqual(fragments,['你','好。'])
assert.equal(answer,'你好。')
assert.deepEqual(info,[{webUsed:false,sources:[]}])
const call = calls.at(-1)
assert.equal(call.headers.Authorization, 'Bearer ' + mockKey)
assert.ok(!call.body.includes('hidden') && !call.body.includes(mockKey))
const payload = JSON.parse(call.body)
assert.equal(payload.stream,true)
assert.equal(payload.model,input.model)
assert.equal(payload.thinking.type,'enabled')
assert.equal(payload.reasoning_effort,'high')
assert.equal(payload.messages[0].role,'system')
assert.match(payload.messages.at(-1).content,/再问[\s\S]+论文.+样本/)
assert.equal(turns.at(-1).content,'再问')
await api.ask(user,{...input,effort:'none'})
assert.deepEqual(JSON.parse(calls.at(-1).body).thinking,{type:'disabled'})
assert.ok(!('reasoning_effort' in JSON.parse(calls.at(-1).body)))
await api.ask(user,{...input,model:'next-text',effort:''})
assert.ok(!('thinking' in JSON.parse(calls.at(-1).body)))

const before = calls.length
await assert.rejects(api.ask(other,input),{status:401})
for (const invalid of [
  {model:'unknown'}, {effort:'fake'}, {model:'next-text'}, {search:true}, {images:['data:...']},
  {turns:[]}, {turns:Array(14).fill(turns[0])}, {turns:turns.slice(0,2)},
  {turns:[{role:'system',content:'x'},turns[0]]}, {materials:[{text:'missing name'}]},
  {materials:Array(9).fill(input.materials[0])}, {materials:[{name:'a',text:'x'.repeat(60001)}]},
  {materials:Array(3).fill({name:'a',text:'x'.repeat(40001)})}
]) await assert.rejects(api.ask(user,{...input,...invalid}),{status:400})
await assert.rejects(api.ask(user,input,{signal:AbortSignal.abort()}),{status:499})
assert.equal(calls.length,before)

for (const bad of [
  chunk({content:'半句'}), chunk({content:'截断'},'length') + done, chunk({},'stop') + done,
  'data: {"error":"placeholder-only"}\n\n', 'data: placeholder-only\n\n', done
]) {
  respond = () => fragmented(bad)
  await assert.rejects(api.ask(user,input),e => e.status === 502 && !e.message.includes(mockKey))
}
for (const status of [402,429,503]) {
  respond = () => new Response(mockKey,{status})
  await assert.rejects(api.ask(user,input),e => e.status === status && !e.message.includes(mockKey))
}
const failed = createDeepSeek(async () => { throw new Error(mockKey) })
await assert.rejects(failed.connect(user,mockKey),e => e.status === 502 && !e.message.includes(mockKey))
assert.equal(failed.status(user),null)
const denied = createDeepSeek(async () => new Response(mockKey,{status:401}))
await assert.rejects(denied.connect(user,mockKey),{status:401})
assert.equal(denied.status(user),null)

// Cancelling one parallel question leaves the other requests intact.
respond = () => fragmented(stream)
const cancel = new AbortController()
const interrupted = api.ask(user,input,{signal:cancel.signal,onText:() => cancel.abort()})
await Promise.all([assert.rejects(interrupted,{status:499}),api.ask(user,input).then(a => assert.equal(a,answer))])
const replacement = await api.connect(user,'new-placeholder')
assert.notEqual(connection,replacement.connection)
await assert.rejects(api.ask(user,input),{status:401})
respond = () => new Response(mockKey,{status:401})
await assert.rejects(api.ask(user,{...input,connection:replacement.connection}),{status:401})
assert.equal(api.status(user),null)
assert.deepEqual(api.status(other),second)
respond = () => fragmented(stream)
const underway = api.ask(other,{...input,connection:second.connection})
api.logout(other)
await assert.rejects(underway,{status:499})
assert.equal(api.status(other),null)
const pending = api.connect(user,mockKey)
api.logout(user)
await assert.rejects(pending,{status:499})
assert.equal(api.status(user),null)
console.log('DeepSeek: mock discovery, isolated connections, text streaming, limits, errors and cancellation passed')
