import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { gzipSync } from 'node:zlib'
import { mock } from 'node:test'

// Exercise the URL policy, HTTP options and decoder without a live DNS
// server, live website, app process, browser session or AI account.
const saved=process.env.https_proxy
process.env.https_proxy='disabled'
const {readPage,WebpageError}=await import('./webpages.mjs')
if(saved===undefined)delete process.env.https_proxy
else process.env.https_proxy=saved
const publicIp='151.101.131.42'
const fixtures=[]
const lookups=[],requests=[]
mock.method(dns,'lookup',async name=>{
  lookups.push(name)
  const values=[{address:publicIp,family:4}]
  if(name==='mixed.example')values.push({address:'10.0.0.1',family:4})
  return values
})
function request(options,done){
  requests.push(options)
  const req=new EventEmitter()
  req.end=()=>{
    const {status=200,headers={},body=''}=fixtures.shift()||{}
    const res=Readable.from([Buffer.from(body)])
    res.statusCode=status
    res.headers={'content-type':'text/html; charset=utf-8',...headers}
    queueMicrotask(()=>done(res))
  }
  return req
}
mock.method(http,'request',request)
mock.method(https,'request',request)
const page='https://paper.example/a?b=1#c'
try{
  for(const input of [
    'file:///tmp/dummy','javascript:0','data:,123','ftp://paper.example/',
    'http://mybox','http://host.local','http://localhost.','http://service.localhost','http://internal.lan',
    'http://example.com:8742','https://test:password@paper.example','https://@paper.example',
    ...['127.0.0.1','0x7f000001','127.1','2130706433','0.0.0.0','10.10.10.10','169.254.169.254',
      '100.127.255.254','172.16.0.1','192.168.0.1','192.0.0.128','192.0.2.10','198.18.0.1','198.51.100.1',
      '203.0.113.1','224.0.0.1','255.255.255.255','[::1]','[::ffff:127.0.0.1]','[64:ff9b::a00:1]',
      '[fc00::1]','[fe80::1]','[ff00::1]','[2001::1]','[2002:7f00:1::1]','[2001:db8::1]','[3fff::1]'].map(host=>'http://'+host)
  ])await assert.rejects(readPage(input),WebpageError)
  assert.equal(lookups.length,0)
  await assert.rejects(readPage('https://mixed.example/'),/公网|内网/)
  assert.equal(requests.length,0)
  fixtures.push({status:301,headers:{location:'https://127.0.0.1/'}})
  await assert.rejects(readPage(page),/内网/)
  assert.equal(requests.length,1)
  assert.equal(requests[0].hostname,publicIp)
  assert.equal(requests[0].servername,'paper.example')
  assert.equal(requests[0].headers.Host,'paper.example')
  assert.equal(requests[0].path,'/a?b=1')
  assert.equal(requests[0].rejectUnauthorized,true)
  fixtures.push({status:302,headers:{location:'http://paper.example/redirect'}})
  await assert.rejects(readPage(page),/不安全/)
  fixtures.push({status:302,headers:{location:'//mixed.example'}})
  await assert.rejects(readPage(page),/内网/)
  for(let i=0;i<6;i++)fixtures.push({status:307,headers:{location:'/next'}})
  await assert.rejects(readPage(page),/重定向/)
  const body='<html><head><title>测试 &amp; 测试</title></head><body><nav>菜单</nav><main><h1>标题</h1><p>正文 <em>保留</em> &#x4e2d; &#25991;</p><script>window.x="<script>"</script><!-- 隐藏 --><div hidden>隐藏</div><p>结束</p></main><aside>边栏</aside></body></html>'
  fixtures.push({status:308,headers:{location:'https://final.example/document#x','set-cookie':'test=unused'}},
    {headers:{'content-encoding':'gzip'},body:gzipSync(body)})
  const result=await readPage(page)
  assert.equal(result.title,'测试 & 测试')
  assert.equal(result.url,'https://final.example/document')
  assert.match(result.text,/标题[\s\S]*正文 保留 中 文[\s\S]*结束/)
  assert.doesNotMatch(result.text,/菜单|隐藏|script|边栏|window|测试/)
  assert.equal(requests.at(-1).headers.Host,'final.example')
  assert.ok(requests.every(o=>Object.keys(o.headers).every(k=>!/cookie|authorization|referer/i.test(k))))
  fixtures.push({headers:{'content-type':'text/plain'},body:'a<b && c>d'})
  assert.equal((await readPage('http://paper.example/')).text,'a<b && c>d')
  fixtures.push({headers:{'content-type':'application/pdf'}})
  await assert.rejects(readPage(page),e=>e.status===415)
  fixtures.push({status:403})
  await assert.rejects(readPage(page),/403/)
  fixtures.push({headers:{'content-length':'4000000'}})
  await assert.rejects(readPage(page),e=>e.status===413)
  fixtures.push({headers:{'content-encoding':'gzip'},body:gzipSync(Buffer.alloc(4*1024*1024))})
  await assert.rejects(readPage(page),e=>e.status===413)
  fixtures.push({body:'<body><script>ignore()</script></body>'})
  await assert.rejects(readPage(page),e=>e.status===422)
  await assert.rejects(readPage(page,{signal:AbortSignal.abort()}),{name:'AbortError'})
  assert.equal(fixtures.length,0)
  console.log('PASS · public URL policy, DNS pinning, redirects, TLS, static text, gzip limits and cancellation')
}finally{mock.restoreAll()}
