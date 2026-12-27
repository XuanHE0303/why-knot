import {strict as assert} from 'node:assert'
import {generateKeyPairSync,sign} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import vm from 'node:vm'
import {createConnection,completedText,modelInfo,citedOutput} from './chatgpt.mjs'

// No account, external requests or saved credentials are used in these tests.
const tmp=mkdtempSync(join(tmpdir(),'why-knot-test-'))
const directory=new URL('.',import.meta.url)
const html=readFileSync(new URL('index.html',directory),'utf8')
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1])
assert.equal(new Set(ids).size,ids.length,'All controls and SVG symbols must have unique IDs')
const js=readFileSync(new URL('weave.js',directory),'utf8')
const readAnswer=vm.runInNewContext(js.slice(js.indexOf('async function readAnswer'),js.indexOf('function startAnswer'))+';readAnswer',{TextDecoder})
function pieces(text){
  const bytes=new TextEncoder().encode(text)
  return new Response(new ReadableStream({
    start(controller){
      for(let i=0;i<bytes.length;i+=2)controller.enqueue(bytes.slice(i,i+2))
      controller.close()
    }
  }))
}
const source=JSON.parse(readFileSync(new URL('robotics.json',directory),'utf8'))
for(const [quote,label,prompt] of source.pins){
  assert.ok(source.text.includes(quote)&&label&&prompt)
}
const final='先问，还是先等？'
const example={output:[{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text:'🧩资料[1]。',annotations:[
  {type:'url_citation',start_index:3,end_index:6,url:'https://example.org/paper',title:'论文'},
  {type:'url_citation',start_index:6,end_index:7,url:'javascript:bad()',title:'脚本'}
]}]}]}
assert.deepEqual(citedOutput(example),{webUsed:true,text:'🧩资料〔1〕。',sources:[['论文','https://example.org/paper']]})
assert.deepEqual(modelInfo({slug:'gpt-6.3-astra'}).efforts,['low','medium','high','xhigh','max'])
assert.deepEqual(modelInfo({slug:'gpt-6.3-astra',supported_reasoning_levels:['low',{effort:'medium'}]}).efforts,['low','medium'])
assert.equal(modelInfo({slug:'gpt-6.3-astra',supported_reasoning_levels:[]}).efforts,undefined)
const requested=new Map()
const parts=['先问，','还是先等？']
const sse=parts.map(delta=>({type:'response.output_text.delta',delta})).concat({type:'response.completed',response:{output:[{content:[{type:'output_text',text:final}]}]}}).map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join('')
try{
  const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
  const enc=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url')
  const redirect='http://127.0.0.1:8743/auth/callback'
  const client='local-test',user='test-browser'
  let auth,delay=false
  async function transport(url,init){
    if(url.endsWith('/oauth/token')){
      assert.equal(init.body.get('redirect_uri'),redirect)
      const raw=enc({alg:'RS256',kid:'test'})+'.'+enc({iss:'https://auth.openai.com',nonce:auth.get('nonce'),sub:'test',aud:client,exp:Date.now()/1000+600})
      return Response.json({access_token:'temporary-test-token',expires_in:3600,scope:'resource.invoke chatgpt.tokens.use.direct',id_token:raw+'.'+sign('RSA-SHA256',Buffer.from(raw),privateKey).toString('base64url')})
    }
    if(url.endsWith('/jwks.json'))return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'test'}]})
    assert.equal(init.headers.Authorization,'Bearer temporary-test-token')
    if(url.endsWith('/models'))return Response.json({models:[{slug:'test-model',visibility:'list',supported_reasoning_levels:[{effort:'low'},{effort:'high'}]},{slug:'not-for-display',visibility:'hide'}]})
    assert.ok(url.endsWith('/responses'))
    const data=JSON.parse(init.body)
    assert.equal(data.stream,true);assert.equal(data.store,false)
    const question=data.input.at(-1).content
    if(Array.isArray(question)){
      assert.deepEqual(data.tools,[{type:'web_search'}])
      assert.equal(data.tool_choice,'required')
      assert.equal(question[0].text,'什么时候问？')
      assert.equal(question[1].type,'input_text')
      assert.ok(question[1].text.includes('研究方法'))
      assert.equal(question[2].type,'input_image')
      return pieces('data: '+JSON.stringify({type:'response.completed',response:example})+'\n\n')
    }
    assert.equal(data.tools,undefined)
    if(question!=='什么时候问？'){
      return new Promise((resolve,reject)=>{
        requested.set(question,{effort:data.reasoning.effort,resolve})
        init.signal.addEventListener('abort',()=>reject(init.signal.reason))
      })
    }
    assert.equal(data.reasoning,undefined)
    if(delay)return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(init.signal.reason)))
    return pieces(sse)
  }
  const api=createConnection(tmp,redirect,transport)
  const start=()=>new URL(api.start(user,-1)).searchParams
  const callback=()=>new URLSearchParams({state:auth.get('state'),client_id:client,code:'local-test'})
  auth=start()
  assert.equal(auth.get('agent_name_hint'),'织否 · Why Knot?')
  api.cancel(user)
  await assert.rejects(api.finish(user,callback()),/登录已过期/)
  auth=start()
  await api.finish(user,callback())
  assert.equal(api.status(user).online,true)
  assert.equal(api.status('other-browser').online,false)
  assert.ok(!readFileSync(join(tmp,'registrations.json'),'utf8').includes('temporary-test-token'))
  const {connection}=api.status(user)
  assert.deepEqual(await api.models(user,connection),[{slug:'test-model',label:'test-model',efforts:['low','high']}])
  const req={connection,model:'test-model',turns:[{role:'user',content:'什么时候问？'}]},deltas=[]
  const answer=await api.ask(user,req,{onText:x=>deltas.push(x)})
  assert.equal(answer,final);assert.deepEqual(deltas,parts)
  let meta
  const enriched=await api.ask(user,{...req,materials:[{name:'文献.md',text:'研究方法'}],images:['data:image/png;base64,iVBORw0KGgo='],search:true},{onInfo:x=>{meta=x}})
  assert.equal(enriched,'🧩资料〔1〕。')
  assert.equal(meta.webUsed,true)
  assert.deepEqual(meta.sources,[['论文','https://example.org/paper']])
  console.log('PASS · web search on/off, image + text attachments, source links and Unicode annotation ranges')
  const lines=[...deltas.map(delta=>({delta})),{answer}].map(x=>JSON.stringify(x)+'\n').join('')
  const received=[]
  assert.equal(await readAnswer(pieces(lines),x=>received.push(x)),final)
  assert.deepEqual(received,parts)
  await assert.rejects(completedText(pieces(sse.split('data: {"type":"response.completed"')[0])),/连接中断/)
  await assert.rejects(readAnswer(pieces('{"error":"订阅授权","status":401}\n'),()=>{}),e=>e.status===401)
  await assert.rejects(readAnswer(pieces('{"delta":"未完成"}\n'),()=>{}),/连接中断/)
  const sibling=(content,effort,signal)=>api.ask(user,{...req,turns:[{role:'user',content}],effort},{signal})
  await assert.rejects(sibling('无此档位','xhigh'),/不支持/)
  const first=new AbortController()
  const a=sibling('求反例','low',first.signal),b=sibling('做实验','high')
  assert.equal(requested.size,2)
  assert.equal(requested.get('求反例').effort,'low')
  assert.equal(requested.get('做实验').effort,'high')
  first.abort();await assert.rejects(a,{name:'AbortError'})
  requested.get('做实验').resolve(pieces(sse))
  assert.equal(await b,final)
  console.log('PASS · concurrent requests, independent efforts, rejecting unavailable levels, stopping only one branch')
  delay=true
  const abort=new AbortController()
  const pending=api.ask(user,req,{signal:abort.signal})
  abort.abort()
  await assert.rejects(pending,{name:'AbortError'})
  await api.logout(user)
  assert.equal(api.status(user).online,false)
  console.log('PASS · simulated sign-in, cancellation, session isolation, models, Chinese streams, interruption, retry errors, logout and topic pins')
}finally{rmSync(tmp,{recursive:true,force:true})}
