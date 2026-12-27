import {createProviders} from './providers.mjs'
import {createDeepSeek} from './deepseek.mjs'
import http, {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {execFile,execFileSync} from 'node:child_process'
import {createConnection} from './chatgpt.mjs'
import {random,Problem} from './common.mjs'
import {extractFile,MAX_FILE_BYTES} from './files.mjs'
import {readPage,WebpageError} from './webpages.mjs'
import {findPapers} from './research.mjs'

const address='127.0.0.1',port=8743,host=address+':'+port,origin='http://'+host
// Node fetch doesn't automatically inherit the local macOS HTTPS proxy.
// Use only a loopback proxy already configured by the user. Keep TLS verification on.
function configureNetwork(){
  if(!http.setGlobalProxyFromEnv)return
  const env={...process.env}
  if(!env.HTTPS_PROXY&&!env.https_proxy&&process.platform==='darwin'){
    try{
      const config=execFileSync('/usr/sbin/scutil',['--proxy'],{encoding:'utf8',timeout:2000})
      const read=key=>config.match(new RegExp('^\\s*'+key+'\\s*:\\s*(\\S+)','m'))?.[1]
      const proxy=read('HTTPSProxy'),port=Number(read('HTTPSPort'))
      if(read('HTTPSEnable')==='1'&&['127.0.0.1','localhost'].includes(proxy)&&Number.isInteger(port)&&port>0&&port<65536)
        env.HTTPS_PROXY='http://'+proxy+':'+port
    }catch{}
  }
  if(env.HTTPS_PROXY||env.https_proxy){
    env.no_proxy=env.NO_PROXY=[env.no_proxy||env.NO_PROXY,'localhost','127.0.0.1'].filter(Boolean).join(',')
    http.setGlobalProxyFromEnv(env)
    console.log('已沿用现有 HTTPS 代理。')
  }
}
configureNetwork()
const chatgpt=createConnection(join(homedir(),'.config','whyknot-study'),origin+'/auth/callback')
const api=createProviders(chatgpt,createDeepSeek())
const files=new Map([['/',['index.html','text/html']],['/weave.css',['weave.css','text/css']],['/weave.js',['weave.js','text/javascript']]])
files.set('/graph.js',['graph.js','text/javascript'])
files.set('/markdown.js',['markdown.js','text/javascript'])
files.set('/brand.js',['brand.js','text/javascript'])
for(const asset of ['wordmark.svg','favicon.svg'])files.set('/'+asset,[asset,'image/svg+xml'])
const sessions=new Set()
let externalLogin
const openLogin=url=>new Promise((resolve,reject)=>execFile('/usr/bin/open',[url],err=>err?reject(err):resolve()))
function networkError(e){
  if(e instanceof Problem)return e.message
  if(e.name==='TimeoutError'||e.cause?.code==='UND_ERR_CONNECT_TIMEOUT')return '连接模型服务 超时，请检查网络后重试。'
  return '暂时无法连接模型服务，请检查网络后重试。'
}
const home=()=>execFile('/usr/bin/open',[origin])
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'")
  const reply=(data,status=200)=>{
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
    res.end(JSON.stringify(data))
  }
  const redirect=path=>{res.writeHead(303,{location:path});res.end()}
  try{
    if(req.headers.host!==host)return reply({},403)
    const {pathname,searchParams}=new URL(req.url,origin)
    let user=(req.headers.cookie||'').match(/(?:^|; *)whyknotLocal=([\w-]+)/)?.[1]
    if(req.method==='GET'&&files.has(pathname)){
      if(pathname==='/'&&!sessions.has(user)){
        user=random();sessions.add(user)
        res.setHeader('Set-Cookie','whyknotLocal='+user+'; HttpOnly; SameSite=Lax; Path=/')
      }
      const [name,mime]=files.get(pathname)
      res.setHeader('Content-Type',mime+'; charset=utf-8')
      return res.end(readFileSync(new URL(name,import.meta.url)))
    }
    if(req.method==='GET'&&pathname==='/auth/callback'){
      // The system browser can differ from the webview. Only grant access to
      // the initiating session, after the one-time state and PKCE checks.
      if(externalLogin?.state&&externalLogin.state===searchParams.get('state')){
        const attempt=externalLogin
        attempt.state=null
        try{await api.finish(attempt.user,searchParams);attempt.done=true}
        catch(e){attempt.error=networkError(e)}
        res.setHeader('Content-Type','text/html; charset=utf-8')
        return res.end('<meta charset="utf-8"><title>织否 · Why Knot?</title><main style="margin:15vh auto;padding:2rem;max-width:31rem;font:18px/1.8 system-ui;color:#18565d"><h1>织否 · Why Knot?</h1>'+(attempt.done?'已完成登录。':'本次登录未完成。')+'请回到刚才的工作台，可以关闭这一页。</main>')
      }
      if(!sessions.has(user))return reply({error:'登录已过期，请从工作台重新登录。'},403)
      try{
        await api.finish(user,searchParams)
        return redirect('/#connected')
      }catch(e){return redirect('/#error='+encodeURIComponent(networkError(e)))}
    }
    if(!sessions.has(user))return reply({error:'请刷新本机工作台后重试。'},403)
    if(req.method!=='POST'||req.headers.origin!==origin)return reply({},403)
    if(pathname==='/file'&&req.headers['content-type']==='application/octet-stream'){
      let name
      try{name=decodeURIComponent(req.headers['x-file-name']||'')}catch{throw new Problem('文件名无效。')}
      const chunks=[]
      let size=0
      for await(const part of req){
        size+=part.length
        if(size>MAX_FILE_BYTES)throw new Problem('文件大小不能超过 12 MB。',413)
        chunks.push(part)
      }
      return reply(await extractFile(name,Buffer.concat(chunks)))
    }
    if(req.headers['content-type']!=='application/json')return reply({},403)
    let raw=''
    const limit=pathname==='/stream'?19000000:pathname==='/providers/deepseek'?1024:250000
    req.setEncoding('utf8')
    for await (const part of req){raw+=part;if(raw.length>limit)return reply({error:'内容过长，请减少附件或缩短问题。'},413)}
    const body=JSON.parse(raw)
    if(pathname==='/page'||pathname==='/papers'){
      const controller=new AbortController()
      res.on('close',()=>{if(!res.writableEnded)controller.abort()})
      const options={signal:controller.signal}
      return reply(pathname==='/page'?await readPage(body.url,options):{items:await findPapers(body.query,options)})
    }
    switch(pathname){
      case '/status':return reply({...api.status(user),version:3})
      case '/providers/deepseek':return reply(await api.connectDeepSeek(user,body.key))
      case '/signin':{
        const url=api.start(user,body.index,body.consent)
        externalLogin=null
        if(!body.system||process.platform!=='darwin')return reply({url})
        externalLogin={user,state:new URL(url).searchParams.get('state')}
        try{await openLogin(url);return reply({opened:true})}
        catch{externalLogin=null;return reply({url})}
      }
      case '/signin-status':{
        const a=externalLogin
        if(!a||a.user!==user)throw new Problem('登录已取消，请重新登录。')
        if(a.error)throw new Problem(a.error)
        return reply({done:!!a.done})
      }
      case '/signin-cancel':
        if(externalLogin?.user===user){externalLogin=null;api.cancel(user)}
        return reply({})
      case '/topic':return reply(JSON.parse(readFileSync(new URL('robotics.json',import.meta.url),'utf8')))
      case '/signout':return reply({revoked:await api.logout(user,body.connection)})
      case '/models':return reply({models:await api.models(user,body.connection)})
      case '/ask':return reply({answer:await api.ask(user,body)})
      case '/stream':{
        const controller=new AbortController()
        res.on('close',()=>{if(!res.writableEnded)controller.abort()})
        res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'})
        const emit=data=>{if(!res.destroyed)res.write(JSON.stringify(data)+'\n')}
        emit({start:true})
        try{
          const answer=await api.ask(user,body,{signal:controller.signal,onText:delta=>emit({delta}),onInfo:emit})
          emit({answer})
        }catch(e){emit({error:networkError(e),status:e.status})}
        return res.end()
      }
      default:return reply({},404)
    }
  }catch(e){
    if(res.destroyed)return
    if(e instanceof Problem||e instanceof WebpageError)return reply({error:e.message},e.status)
    reply({error:networkError(e)},502)
  }
})
server.on('error',e=>{
  if(e.code==='EADDRINUSE'&&process.argv.includes('--open')){
    fetch(origin,{redirect:'error'}).then(r=>r.text()).then(t=>{
      if(t.includes('<title>织否 · Why Knot?</title>'))home()
      else console.error('端口 8743 已被占用。')
    }).catch(()=>console.error('端口 8743 已被占用。'))
  }else{console.error(e.code);process.exitCode=1}
})
server.listen(port,address,()=>{
  console.log('织否 · Why Knot?',origin,'按 Control+C 停止。')
  if(process.argv.includes('--open'))home()
})
