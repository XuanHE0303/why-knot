import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {existsSync} from 'node:fs'
import {extname} from 'node:path'
import {promisify} from 'node:util'
import * as zlib from 'node:zlib'
import {Problem} from './common.mjs'

export const MAX_FILE_BYTES=12*1024*1024
export const MAX_FILE_CHARS=60000
export const FILE_EXTENSIONS='pdf docx pptx xlsx txt md markdown mdx csv tsv json jsonl xml html htm yaml yml toml log tex bib rst srt vtt py js jsx ts tsx mjs cjs css scss sql java c h cpp cc hpp cs go rb rs swift kt php sh r vue svelte ipynb'.split(' ')
const officeEntries={
  docx:/^word\/document\.xml$/,
  pptx:/^ppt\/slides\/slide([1-9]\d{0,5})\.xml$/,
  xlsx:/^xl\/(?:sharedStrings|worksheets\/sheet([1-9]\d{0,5}))\.xml$/
}
const invalid=()=>new Problem('文件结构不完整、已加密或格式不匹配，请检查后重新导出。')
const locked=()=>new Problem('文件受密码保护，请先用原应用打开并另存为未加密的副本。')
const inflateRaw=promisify(zlib.inflateRaw)

// Read only the data-bearing XML members of a standard, single-volume OOXML
// ZIP. No paths are extracted on disk. Ignore images, macros and relationships.
async function officePayload(type,zip){
  if(zip.length<22||zip.readUInt32LE(0)!==0x04034b50)throw invalid()
  const end=zip.lastIndexOf(Buffer.from([0x50,0x4b,5,6]))
  if(end<0||end+22>zip.length||end+22+zip.readUInt16LE(end+20)!==zip.length||zip.readUInt32LE(end+4)!==0)throw invalid()
  const count=zip.readUInt16LE(end+10)
  let pos=zip.readUInt32LE(end+16),total=0
  const start=pos,entries=new Map()
  if(count>20000||zip.readUInt16LE(end+8)!==count||start+zip.readUInt32LE(end+12)!==end)throw invalid()
  for(let i=0;i<count;i++){
    if(pos+46>end||zip.readUInt32LE(pos)!==0x02014b50)throw invalid()
    const p=pos,nameSize=zip.readUInt16LE(p+28)
    pos+=46+nameSize+zip.readUInt16LE(p+30)+zip.readUInt16LE(p+32)
    if(pos>end)throw invalid()
    const name=zip.toString('utf8',p+46,p+46+nameSize)
    const match=officeEntries[type].exec(name)
    if(!match)continue
    const part=Number(match[1]||0)
    const method=zip.readUInt16LE(p+10),size=zip.readUInt32LE(p+24),packed=zip.readUInt32LE(p+20)
    const local=zip.readUInt32LE(p+42)
    if(zip.readUInt16LE(p+8)&1)throw locked()
    if(entries.has(part)||![0,8].includes(method)||local+30>start||zip.readUInt32LE(local)!==0x04034b50)throw invalid()
    const offset=local+30+zip.readUInt16LE(local+26)+zip.readUInt16LE(local+28)
    if(offset+packed>start||zip.readUInt16LE(local+8)!==method||zip.readUInt16LE(local+26)!==nameSize||
       zip.toString('utf8',local+30,local+30+nameSize)!==name)throw invalid()
    total+=size
    if(total>24*1024*1024||entries.size>=1200)throw new Problem('文档解压后过大，请拆分文档，或另存为纯文本、CSV。',413)
    entries.set(part,{offset,packed,size,method,crc:zip.readUInt32LE(p+16)})
  }
  if(pos!==end||!entries.size)throw invalid()
  const chunks=[]
  for(const part of [...entries.keys()].sort((a,b)=>a-b)){
    const {offset,packed,size,method,crc}=entries.get(part)
    const src=zip.subarray(offset,offset+packed)
    let xml
    try{xml=method===8?await inflateRaw(src,{maxOutputLength:Math.max(1,size)}):src}
    catch{throw invalid()}
    if(xml.length!==size||(zlib.crc32&&zlib.crc32(xml)!==crc)||xml.includes(0)||xml.includes('<!DOCTYPE')||xml.includes('<!ENTITY'))throw invalid()
    // Big-endian part number and byte length, followed by UTF-8 XML.
    const header=Buffer.alloc(8)
    header.writeUInt32BE(part);header.writeUInt32BE(size,4)
    chunks.push(header,xml)
  }
  return Buffer.concat(chunks)
}

const localTool=fileURLToPath(new URL('document-text',import.meta.url))
const packagedTool=fileURLToPath(new URL('../../MacOS/document-text',import.meta.url))
function nativeText(type,payload){
  const tool=existsSync(localTool)?localTool:packagedTool
  return new Promise((resolve,reject)=>{
    const child=execFile(tool,[type,String(MAX_FILE_CHARS)],{
      timeout:18000,killSignal:'SIGKILL',maxBuffer:1024*1024,encoding:'utf8'
    },(error,output)=>{
      if(error){
        if(error.code==='ENOENT'||error.code==='EACCES')return reject(new Problem('本机文档解析工具不可用，请重新构建桌面版或上传纯文本。',500))
        if(error.killed)return reject(new Problem('文档解析超时，请尝试拆成较小的文件。'))
        if(error.code===3)return reject(locked())
        return reject(invalid())
      }
      try{resolve(JSON.parse(output))}catch{reject(invalid())}
    })
    // The helper may reject malformed input and exit before all bytes arrive.
    child.stdin.on('error',()=>{})
    child.stdin.end(payload)
  })
}

function decodeText(bytes){
  const bom=bytes.length>=2?bytes.readUInt16BE(0):0
  const encoding=bom===0xfffe?'utf-16le':bom===0xfeff?'utf-16be':'utf-8'
  if(encoding==='utf-8'&&bytes.includes(0))throw invalid()
  let text
  try{text=new TextDecoder(encoding,{fatal:true}).decode(bytes)}
  catch{
    try{text=new TextDecoder('gb18030',{fatal:true}).decode(bytes)}
    catch{throw new Problem('未能识别文字编码，请将文件另存为 UTF-8 后再试。')}
  }
  if(/[\u0000-\u0008\u000b\u000e-\u001a\u001c-\u001f]/.test(text))throw invalid()
  return text
}

export async function extractFile(filename,buffer){
  if(typeof filename!=='string'||!(buffer instanceof Uint8Array))throw invalid()
  if(!buffer.length)throw new Problem('文件为空。')
  if(buffer.length>MAX_FILE_BYTES)throw new Problem('单个文件不能超过 12 MB。',413)
  const name=filename.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim()
  const type=extname(name).slice(1).toLowerCase()
  if(!name||name.length>255||!FILE_EXTENSIONS.includes(type))throw new Problem('不支持这种文件。可使用 PDF、DOCX、PPTX、XLSX、Markdown、CSV、文本或代码文件。',415)
  const bytes=Buffer.isBuffer(buffer)?buffer:Buffer.from(buffer)
  let result
  if(type==='pdf'){
    if(bytes.indexOf('%PDF-')!==0)throw invalid()
    result=await nativeText(type,bytes)
  }else if(Object.hasOwn(officeEntries,type)){
    result=await nativeText(type,await officePayload(type,bytes))
  }else result={text:decodeText(bytes)}
  const raw=result.text.replace(/\r\n?/g,'\n').trim()
  if(!raw)throw new Problem(type==='pdf'?'PDF 没有可提取的文字。扫描件请先做 OCR，再上传带文字层的 PDF。':'文档没有可提取的正文，图片中的文字请先做 OCR。')
  const text=raw.slice(0,MAX_FILE_CHARS).replace(/[\uD800-\uDBFF]$/,'')
  return {...result,name,size:buffer.length,text,truncated:Boolean(result.truncated)||raw.length>text.length}
}
