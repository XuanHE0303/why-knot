import {Problem} from './common.mjs'

const clean=value=>typeof value==='string'?value.replace(/<[^>]{1,200}>/g,'').replace(/\s+/g,' ').trim().slice(0,450):''
export async function findPapers(query,{signal,transport=fetch}={}){
  if(typeof query!=='string'||!query.trim()||query.length>300)throw new Problem('检索词需在 1 到 300 个字符内。')
  const params=new URLSearchParams({'query.bibliographic':query.trim(),rows:'8',select:'title,DOI,issued,author,container-title'})
  try{
    const timeout=AbortSignal.timeout(18000)
    const res=await transport('https://api.crossref.org/works?'+params,{redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout})
    if(!res.ok)throw new Problem(res.status===429?'Crossref 正忙，稍后再试。':'暂时无法访问 Crossref，请稍后重试。',502)
    const records=(await res.json()).message.items,items=[]
    for(const r of records){
      const title=clean(r.title?.[0])
      if(!title||typeof r.DOI!=='string'||!/^10\.\d{4,9}\/\S+$/i.test(r.DOI))continue
      const url='https://doi.org/'+r.DOI.split('/').map(encodeURIComponent).join('/')
      const authors=(r.author||[]).slice(0,4).map(a=>clean(a.name||[a.given,a.family].filter(Boolean).join(' '))).filter(Boolean)
      if(r.author?.length>4)authors.push('等')
      const year=String(r.issued?.['date-parts']?.[0]?.[0]||'')
      const publication=[year,clean(r['container-title']?.[0])].filter(Boolean).join(' · ')
      const summary=[publication,authors.join(', ')].filter(Boolean).join('\n')
      if(!items.some(x=>x.url===url))items.push({title,summary,url,text:[title,summary,'DOI '+r.DOI,url,'这是 Crossref 的书目信息，未包含论文全文。'].join('\n')})
    }
    return items
  }catch(e){
    if(e instanceof Problem)throw e
    throw new Problem('论文检索暂时不可用，请检查网络或稍后重试。',502)
  }
}
