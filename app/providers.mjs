// A browser has exactly one active provider. Never retry with a different account.
import {Problem} from './common.mjs'

export function createProviders(chatgpt,deepseek){
  const changing=new Set()
  const busy=()=>new Problem('连接正在变更，请稍后再试。',409)
  const conflict=()=>new Problem('请先断开当前连接，再选择其他服务。',409)
  function status(browser){
    const ds=deepseek.status(browser)
    if(ds)return {...ds,capabilities:{images:false,search:false}}
    return {...chatgpt.status(browser),provider:'chatgpt',capabilities:{images:true,search:true}}
  }
  function active(browser,connection){
    const current=status(browser)
    if(!connection||current.connection!==connection)
      throw new Problem('当前连接已变更，请重新检查模型设置。',401)
    return current.provider==='deepseek'?deepseek:chatgpt
  }
  async function change(browser,fn){
    if(changing.has(browser))throw busy()
    changing.add(browser)
    try{return await fn()}finally{changing.delete(browser)}
  }
  function allowChatGPT(browser){
    if(changing.has(browser))throw busy()
    if(deepseek.status(browser))throw conflict()
  }
  return {
    status,
    start(browser,...args){
      allowChatGPT(browser)
      return chatgpt.start(browser,...args)
    },
    cancel:browser=>chatgpt.cancel(browser),
    finish(browser,params){
      allowChatGPT(browser)
      return change(browser,()=>chatgpt.finish(browser,params))
    },
    connectDeepSeek(browser,key){
      return change(browser,async()=>{
        if(status(browser).connection)throw conflict()
        chatgpt.cancel(browser)
        await deepseek.connect(browser,key)
        return {connected:true}
      })
    },
    async models(browser,connection){return active(browser,connection).models(browser,connection)},
    async ask(browser,body,options){return active(browser,body.connection).ask(browser,body,options)},
    logout(browser,connection){return change(browser,()=>active(browser,connection).logout(browser))}
  }
}
