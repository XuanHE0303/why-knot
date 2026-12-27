import { BlockList, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import { execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { gunzip, inflate, brotliDecompress } from 'node:zlib'

export class WebpageError extends Error {
  constructor(message, status=400) { super(message); this.status=status }
}
const fail=(message,status)=>{throw new WebpageError(message,status)}
const publicOnly='只支持公开网页，不能访问本机、内网或保留地址。'
const tooLarge='网页超过 3 MB，请改用正文摘录。'
const maxBytes=3*1024*1024
const redirects=new Set([301,302,303,307,308])
const decompress=new Map([['gzip',promisify(gunzip)], ['deflate',promisify(inflate)], ['br',promisify(brotliDecompress)]])
// Conservative subset of public unicast. Exclude special-use ranges, including
// IPv4-mapped IPv6, translation/tunnel prefixes, documentation and benchmarks.
const blocked=new BlockList(),unicast=new BlockList()
unicast.addSubnet('2000::',3,'ipv6')
for(const cidr of [
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.31.196.0/24','192.52.193.0/24',
  '192.88.99.0/24','192.168.0.0/16','192.175.48.0/24','198.18.0.0/15','198.51.100.0/24',
  '203.0.113.0/24','224.0.0.0/3','2001::/23','2001:db8::/32','2002::/16','2620:4f:8000::/48','3fff::/20'
]){
  const [ip,bits]=cidr.split('/')
  blocked.addSubnet(ip,Number(bits),isIP(ip)===6?'ipv6':'ipv4')
}
function publicAddress(ip){
  const family=isIP(ip)
  if(family===4)return !blocked.check(ip,'ipv4')
  return family===6&&!ip.includes('%')&&unicast.check(ip,'ipv6')&&!blocked.check(ip,'ipv6')
}
function localAddresses(){
  const local=new BlockList()
  for(const row of Object.values(networkInterfaces()).flat()){
    if(row?.address&&isIP(row.address))local.addAddress(row.address,row.family.toLowerCase())
  }
  return local
}
const hostOf=url=>url.hostname.replace(/^\[|\]$/g,'')
function validate(input,base){
  if(typeof input!=='string'||!input.trim()||input.length>8192||/[\x00-\x1f\x7f\\]/.test(input))fail('请输入有效的网页地址。')
  input=input.trim()
  if(!base&&!/^https?:\/\//i.test(input))fail('请输入以 https:// 或 http:// 开头的网页地址。')
  let url
  try{url=new URL(input,base)}catch{fail('网页地址格式有误。')}
  if(!['http:','https:'].includes(url.protocol)||url.port)fail('只支持使用标准端口的 HTTP 或 HTTPS 网页。')
  if(url.username||url.password||/^(?:https?:)?\/\/[^/?#]*@/i.test(input))fail('网址不能包含账号或密码。')
  if(base?.protocol==='https:'&&url.protocol!=='https:')fail('网页跳转到了不安全的 HTTP 地址。')
  url.hash=''
  if(url.href.length>8192)fail('网页地址过长。')
  const name=hostOf(url).replace(/\.$/,'')
  if(!isIP(name)&&(!name.includes('.')||name.length>253||
    /(?:^|\.)(?:localhost|local|localdomain|lan|home|internal|intranet|onion|invalid|test|arpa)$/.test(name)||
    !name.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))))fail(publicOnly)
  return url
}
async function resolve(url,signal){
  const name=hostOf(url)
  const local=localAddresses()
  const allowed=ip=>publicAddress(ip)&&!local.check(ip,isIP(ip)===6?'ipv6':'ipv4')
  if(isIP(name)){
    if(!allowed(name))fail(publicOnly)
    return name
  }
  // Abort the wait even when getaddrinfo itself cannot be cancelled.
  let cancel
  const stopped=new Promise((_,reject)=>{
    cancel=()=>reject(signal.reason)
    signal.addEventListener('abort',cancel,{once:true})
  })
  try{
    const list=await Promise.race([dns.lookup(name,{all:true}),stopped])
    if(!list.length||list.some(x=>!allowed(x.address)))fail(publicOnly)
    return (list.find(x=>x.family===4)||list[0]).address
  }finally{signal.removeEventListener('abort',cancel)}
}

// Only a preconfigured loopback proxy may tunnel HTTPS. CONNECT receives the
// approved IP, never the URL hostname. TLS still verifies the original name.
function proxyPort(){
  const explicit=process.env.https_proxy||process.env.HTTPS_PROXY
  if(explicit){
    try{
      const p=new URL(explicit)
      if(p.protocol==='http:'&&['localhost','127.0.0.1'].includes(p.hostname)&&!p.username&&!p.password)return Number(p.port||80)
    }catch{}
    return
  }
  if(process.platform!=='darwin')return
  try{
    const config=execFileSync('/usr/sbin/scutil',['--proxy'],{encoding:'utf8',timeout:1500})
    const port=Number(config.match(/^\s*HTTPSPort\s*:\s*(\d+)\s*$/m)?.[1])
    if(/^\s*HTTPSEnable\s*:\s*1\s*$/m.test(config)&&/^\s*HTTPSProxy\s*:\s*(?:127\.0\.0\.1|localhost)\s*$/m.test(config)&&port>0&&port<=65535)return port
  }catch{}
}
const configuredPort=proxyPort()
function tunnel(ip,signal){
  return new Promise((resolve,reject)=>{
    const target=(isIP(ip)===6?'['+ip+']':ip)+':443'
    const req=http.request({hostname:'127.0.0.1',port:configuredPort,method:'CONNECT',path:target,signal,
      agent:new http.Agent({keepAlive:false}),headers:{Host:target},maxHeaderSize:16384})
    req.on('error',reject)
    req.once('connect',(res,socket,head)=>{
      if(res.statusCode!==200||head.length||signal.aborted){
        socket.destroy()
        return reject(new WebpageError('系统代理无法连接此网页。',502))
      }
      resolve(socket)
    })
    req.end()
  })
}
async function request(url,ip,signal){
  const secure=url.protocol==='https:',client=secure?https:http,name=hostOf(url)
  // Never use the global agent, proxy resolver or a shared pooled socket.
  const agent=new client.Agent({keepAlive:false})
  const socket=secure&&configuredPort?await tunnel(ip,signal):null
  if(socket){
    if(signal.aborted){socket.destroy();signal.throwIfAborted()}
    agent.createConnection=()=>tls.connect({socket,host:name,servername:isIP(name)?undefined:name,
      rejectUnauthorized:true,checkServerIdentity:(_,cert)=>tls.checkServerIdentity(name,cert),signal})
  }
  try{
    return await new Promise((resolve,reject)=>{
      const req=client.request({
        hostname:ip,port:secure?443:80,agent,method:'GET',signal,
        path:url.pathname+url.search,maxHeaderSize:32768,
        ...(secure?{servername:isIP(name)?'':name,rejectUnauthorized:true,checkServerIdentity:(_,cert)=>tls.checkServerIdentity(name,cert)}:{}),
        headers:{Host:url.host,'User-Agent':'WhyKnot/1.0 (local reading workspace)',
          Accept:'text/html, application/xhtml+xml, text/plain, text/markdown','Accept-Encoding':'identity',Connection:'close'}
      },resolve)
      req.on('error',reject)
      req.once('upgrade',(_res,upgraded)=>{upgraded.destroy();reject(new WebpageError('此网址不支持静态阅读。'))})
      req.end()
    })
  }catch(e){socket?.destroy();agent.destroy();throw e}
}
async function readBytes(res){
  if(Number(res.headers['content-length'])>maxBytes)fail(tooLarge,413)
  const chunks=[]
  let size=0
  for await(const chunk of res){
    size+=chunk.length
    if(size>maxBytes)fail(tooLarge,413)
    chunks.push(chunk)
  }
  let bytes=Buffer.concat(chunks)
  const encoding=(res.headers['content-encoding']||'identity').trim().toLowerCase()
  if(encoding!=='identity'){
    if(!decompress.has(encoding))fail('此网页使用了不支持的压缩格式。')
    try{bytes=await decompress.get(encoding)(bytes,{maxOutputLength:maxBytes})}
    catch(e){if(e.code==='ERR_BUFFER_TOO_LARGE')fail(tooLarge,413);fail('网页压缩内容不完整，请稍后重试。',502)}
  }
  return bytes
}
const entities=new Map(Object.entries({
  amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ensp:' ',emsp:' ',thinsp:' ',ndash:'–',mdash:'—',
  hellip:'…',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',copy:'©',middot:'·',bull:'•',times:'×',minus:'−',laquo:'«',raquo:'»'
}))
function decode(value){
  return value.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,16});/gi,(all,key)=>{
    if(key[0]!=='#')return entities.get(key.toLowerCase())??all
    const n=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1))
    return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):''
  })
}
const ignore=new Set('script style svg canvas noscript nav aside footer form iframe template dialog object select button'.split(' '))
const breaks=new Set('p br section div address main article hr li ul ol pre blockquote h1 h2 h3 h4 h5 h6 th td tr figure figcaption dd dt dl table'.split(' '))
const voids=new Set('br hr img input meta link base source area wbr track col embed param'.split(' '))
const clean=text=>text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b\u202a-\u202e\u2066-\u2069]/g,'')
  .replace(/\r\n?/g,'\n').replace(/[^\S\n]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim()
function pageText(html){
  // Read text nodes only. No DOM, JavaScript, CSS, subresources or page links
  // are executed or requested. The resulting text is untrusted source material.
  const out=[],article=[],main=[],title=[],h1=[]
  const open={article:0,main:0,title:0,h1:0,head:0}
  let skip='',depth=0,index=0
  function append(text){
    if(skip)return
    if(open.title){title.push(text);return}
    if(open.head)return
    out.push(text)
    if(open.article)article.push(text)
    if(open.main)main.push(text)
    if(open.h1)h1.push(text)
  }
  while(index<html.length){
    const next=html.indexOf('<',index)
    if(next<0){append(html.slice(index));break}
    append(html.slice(index,next))
    if(html.startsWith('<!--',next)){
      const end=html.indexOf('-->',next+4)
      if(end<0)break
      index=end+3;continue
    }
    index=next+1
    if(!/[!a-z/?]/i.test(html[index]||'')){append('<');continue}
    let end=index,quote
    for(;end<html.length;end++){
      const c=html[end]
      if(quote){if(c===quote)quote=null}
      else if(c==='"'||c==="'")quote=c
      else if(c==='>')break
    }
    if(end>=html.length)break
    const tag=html.slice(index,end)
    index=end+1
    const hit=/^(\/?)([a-z][\w:-]*)/i.exec(tag)
    if(!hit)continue
    const key=hit[2].toLowerCase(),closing=!!hit[1]
    if(skip){
      if(key===skip){
        depth+=closing?-1:1
        if(depth<=0){skip='';append(' ')}
      }
      continue
    }
    if(!closing&&['script','style','iframe','textarea'].includes(key)){
      const endTag=new RegExp('</'+key+'\\s*>','ig')
      endTag.lastIndex=index
      if(!endTag.exec(html))break
      index=endTag.lastIndex
      continue
    }
    if(!closing&&!voids.has(key)&&(ignore.has(key)||/\s(?:hidden(?:\s|=|$)|aria-hidden\s*=\s*["']?true\b)/i.test(tag))){
      if(!/\/\s*$/.test(tag)){skip=key;depth=1}
      continue
    }
    if(key==='body')open.head=0
    if(Object.hasOwn(open,key))open[key]=Math.max(0,open[key]+(closing?-1:1))
    if(breaks.has(key))append(key==='td'||key==='th'?' ':'\n')
  }
  const join=list=>clean(decode(list.join('')))
  const heading=join(title)||join(h1),primary=join(main),excerpt=join(article)
  const text=excerpt.length>160&&excerpt.length>=primary.length*.55?excerpt:primary||excerpt||join(out)
  return {title:heading,text}
}
async function parse(res,url){
  const contentType=res.headers['content-type']||''
  const mime=contentType.split(';')[0].trim().toLowerCase()
  if(!['text/html','application/xhtml+xml','text/plain','text/markdown'].includes(mime))
    fail('网址未返回可读网页。PDF 等文件请先下载，再从本地添加。',415)
  const bytes=await readBytes(res)
  const charset=/charset\s*=\s*["']?([a-z0-9_-]+)/i
  const encoding=contentType.match(charset)?.[1]||bytes.subarray(0,2048).toString('latin1').match(/<meta\b[^>]*?charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1]||'utf-8'
  let source
  try{source=new TextDecoder(encoding).decode(bytes)}catch{source=bytes.toString('utf8')}
  const {title,text}=mime.endsWith('html')||mime==='application/xhtml+xml'?pageText(source):{title:'',text:clean(source)}
  if(!text)fail('网页没有可提取的静态正文，可能需要登录或运行脚本。可以粘贴正文。',422)
  return {url:url.href,title:(title||url.hostname).replace(/\s+/g,' ').slice(0,180),text:text.slice(0,60000)}
}
export async function readPage(input,{signal}={}){
  const timeout=AbortSignal.timeout(18000)
  const deadline=signal?AbortSignal.any([timeout,signal]):timeout
  let url=validate(input)
  try{
    for(let i=0;i<=5;i++){
      deadline.throwIfAborted()
      const ip=await resolve(url,deadline)
      deadline.throwIfAborted()
      const res=await request(url,ip,deadline)
      try{
        if(redirects.has(res.statusCode)){
          url=validate(res.headers.location,url)
          continue
        }
        if(res.statusCode!==200)fail('网页返回 HTTP '+res.statusCode+'，请确认网址可公开访问。',502)
        const result=await parse(res,url)
        deadline.throwIfAborted()
        return result
      }finally{res.destroy()}
    }
    fail('网页重定向次数过多，请输入最终网址。')
  }catch(e){
    if(signal?.aborted)throw signal.reason
    if(timeout.aborted)fail('读取网页超时，请稍后重试。',504)
    if(e instanceof WebpageError)throw e
    fail('无法连接此网页，请确认网址和网络，或直接粘贴正文。',502)
  }
}
