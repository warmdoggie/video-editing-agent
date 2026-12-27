// This worker is only mounted on the single-user loopback server.
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const root = path.resolve(__dirname, "../../..");
const editor = path.join(root, "眉胶自动剪辑");
const jobs = path.join(editor, "运行记录");
const media = path.join(root, "悠觅素材库-分级标签版", "实测");
const validId = /^brain-[a-f0-9-]{36}$/;
const read = file => fs.readFileSync(file, "utf8");
let running = "";
const validModel = /^gemini-[\w.-]{1,80}$/;
const validKey = /^[!-~]{8,512}$/;
const settingsFile = process.platform==="win32" && process.env.LOCALAPPDATA &&
  path.join(process.env.LOCALAPPDATA,"ContentBrain","local-edit.json");

function settings() {
  if (!settingsFile || !fs.existsSync(settingsFile)) return {};
  try { return JSON.parse(read(settingsFile)) || {}; } catch { return {}; }
}
function publicSettings() {
  const {model,protectedKey}=settings();
  return {savedModel:model||"",hasKey:!!(protectedKey||process.env.AIGEGE_API_KEY)};
}

// DPAPI is scoped to the current Windows user. Only the pipes carry key material.
function dpapi(value, decrypt=false) {
  const exe=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const command="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; "+
    "$s=[Console]::In.ReadToEnd(); $user=[Security.Cryptography.DataProtectionScope]::CurrentUser; "+
    (decrypt
      ? "[Console]::Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($s),$null,$user)))"
      : "[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($s),$null,$user)))");
  return new Promise((resolve,reject)=>{
    const child=execFile(exe,["-NoProfile","-NonInteractive","-Command",command],
      {windowsHide:true,timeout:10000},(err,out)=>err||!out?reject(new Error("DPAPI failed")):resolve(out.trim()));
    child.stdin.on("error",reject);
    child.stdin.end(value);
  });
}

async function availableModels(key) {
  const response=await fetch("https://api.aigege.one/v1/models",{
    headers:{Authorization:"Bearer "+key},redirect:"error",signal:AbortSignal.timeout(12000)
  });
  if(!response.ok){
    const reason={401:"密钥未通过验证",403:"当前密钥无权查看模型",429:"查询过于频繁",503:"模型列表服务暂不可用"};
    return {error:"游龙 HTTP "+response.status+"，"+(reason[response.status]||"模型查询失败")+"。没有提交剪辑。"};
  }
  const {data}=await response.json();
  if(!Array.isArray(data))return {error:"游龙没有返回可识别的模型列表。"};
  const models=data.map(m=>String(m?.id||"").replace(/^models\//,""))
    .filter(id=>validModel.test(id)&&!/(image|banana|tts|embedding|audio|live|omni|video)/i.test(id)&&!id.includes(key));
  return {models:[...new Set(models)].sort()};
}

function start(id, input, key, mode) {
  running = id;
  const log = path.join(jobs, id, "progress.txt");
  const p = spawn("python", ["-X", "utf8", "engine.py", id, input.model, String(input.count), mode],
    { cwd: editor, windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
  p.stdin.on("error", () => {});
  p.stdin.end(key + "\n");
  p.on("error", () => fs.appendFileSync(log, "无法启动本机 Python。\n"));
  p.on("close", code => {
    running = "";
    fs.writeFileSync(path.join(jobs, id, "status.txt"), code === 0 ? "done" : "failed");
  });
}

function describe(id) {
  const dir = path.join(jobs,id);
  const input = JSON.parse(read(path.join(dir,"来源.json")));
  const files = fs.readdirSync(dir);
  const status = running === id ? "running" : files.includes("status.txt") ? read(path.join(dir,"status.txt")) : "interrupted";
  const log=files.includes("progress.txt") ? read(path.join(dir,"progress.txt")) : "";
  const canContinue=status==="failed" && log.trim().split("\n").at(-1).includes("ReadTimeout") &&
    ["01-脚本拆解.json","02-检索.json","脚本.txt"].every(f=>files.includes(f)) &&
    !files.some(f=>f==="时间线.json" || f==="05-模型修正.json" || f.endsWith(".mp4"));
  return {id, ...input, status, canContinue, files:files.filter(name => /\.(json|mp4|csv|txt)$/.test(name)),
    log};
}

module.exports = async (req,res,url,sendJson) => {
  res.setHeader("Cache-Control","no-store");
  const fail = (status,error) => sendJson(res,status,{error});
  if (!fs.existsSync(path.join(editor,"engine.py"))) return fail(404,"未安装本地剪辑组件");
  const id = url.searchParams.get("id") || "";
  if (id && (!validId.test(id) || !fs.existsSync(path.join(jobs,id,"来源.json")))) return fail(404,"未找到该任务");
  if (req.method === "GET") {
    const file = url.searchParams.get("file");
    if (file) {
      if (!id || !/^(脚本\.txt|[\w\u4e00-\u9fff-]+\.json|版本[1-3]\.mp4|剪辑单[1-3]\.csv)$/.test(file)) return fail(404,"文件不存在");
      const target = path.join(jobs,id,file);
      if (!fs.existsSync(target)) return fail(404,"暂无该文件");
      const type = {".mp4":"video/mp4",".csv":"text/csv",".json":"application/json",".txt":"text/plain"}[path.extname(file)];
      res.writeHead(200,{"Content-Type":type,"Content-Length":fs.statSync(target).size,"X-Content-Type-Options":"nosniff"});
      return fs.createReadStream(target).pipe(res);
    }
    if (url.searchParams.has("catalog")) {
      const index=JSON.parse(read(path.join(media,"index.json")));
      const pilot=process.env.YOUMI_BROW_PILOT==="1";
      if(pilot){
        try{
          const rsp=await fetch("http://127.0.0.1:18086/api/brain-index",{redirect:"error",signal:AbortSignal.timeout(7000)});
          if(!rsp.ok)throw new Error();
          const matched=await rsp.json();
          for(const [key,entry] of Object.entries(matched)){
            if(/^l[a-f0-9]{16}$/.test(key) && entry.sha256?.startsWith(key.slice(1)))index[key]=entry;
          }
          for(const [id,f] of Object.entries(index)){
            if(matched[id]?.sha256!==f.sha256||matched[id]?.path!==f.path)delete index[id];
          }
        }catch{return fail(503,"请先启动本机眉胶试点素材库。");}
      }
      const files=Object.values(index);
      const frames=files.map(item=>{
        const name=item.clips[0].frames[2].file;
        const dir=/^p[a-f0-9]{20}-\d+\.jpg$/.test(name)?path.join(process.env.LOCALAPPDATA,"ContentBrain","frames"):media;
        if(dir===media&&!/^\d+-\d+\.jpg$/.test(name))throw new Error("无效缩略图");
        return fs.readFileSync(path.join(dir,name)).toString("base64");
      });
      return sendJson(res,200,{frames,pilot,segments:files.reduce((n,item)=>n+item.clips.length,0)});
    }
    const list = fs.readdirSync(jobs).filter(name=>validId.test(name)).map(describe)
      .sort((a,b)=>b.created.localeCompare(a.created));
    const current=id?list.find(x=>x.id===id):list[0];
    const thread=[];
    for(let prev=current;prev && thread.length<40;prev=list.find(j=>j.id===prev.parent)) thread.unshift(prev);
    return sendJson(res,200,{running,...publicSettings(),thread,job:current,
      jobs:list.map(({id,title,created,status,message})=>({id,title,created,status,message}))});
  }
  if (req.method !== "POST" || req.headers.origin !== "http://"+req.headers.host ||
      req.headers["content-type"] !== "application/json") return fail(403,"仅限本机页面提交");
  if (!(Number(req.headers["content-length"])<=96000)) return fail(413,"请缩短脚本");
  req.setEncoding("utf8");
  let data="",body;
  for await (const chunk of req) data+=chunk;
  try {body=JSON.parse(data);} catch {return fail(400,"请求格式有误");}
  if (body?.action==="clearSettings") {
    try { if(settingsFile)fs.rmSync(settingsFile,{force:true}); }
    catch { return fail(500,"未能清除本机剪辑配置。"); }
    return sendJson(res,200,publicSettings());
  }
  const saved=settings();
  let key=body?.key || process.env.AIGEGE_API_KEY;
  if(!body?.key && saved.protectedKey && (!id || body?.action==="continue" || body?.action==="models" || body?.action==="saveSettings")){
    try { key=await dpapi(saved.protectedKey,true); }
    catch { return fail(400,"本机密钥无法解密，请在剪辑设置中重新导入。"); }
  }
  if (body?.action==="saveSettings") {
    if (!settingsFile) return fail(400,"请在 Windows 本机服务中保存设置。");
    const {model}=body;
    if(typeof key!=="string" || !validKey.test(key) || typeof model!=="string" || !validModel.test(model) || model.includes(key))
      return fail(400,"请检查游龙密钥和模型。");
    const temp=settingsFile+"."+randomUUID()+".tmp";
    try {
      const protectedKey=body.key?await dpapi(key):saved.protectedKey;
      fs.mkdirSync(path.dirname(settingsFile),{recursive:true});
      fs.writeFileSync(temp,JSON.stringify({model,protectedKey}));
      fs.renameSync(temp,settingsFile);
    } catch {
      fs.rmSync(temp,{force:true});
      return fail(500,"未能加密保存到当前 Windows 账户，请重试。");
    }
    return sendJson(res,200,publicSettings());
  }
  if (body?.action==="models") {
    if(typeof key!=="string" || !validKey.test(key))return fail(400,"请先填写游龙密钥。");
    try {
      const result=await availableModels(key);
      return sendJson(res,result.error?502:200,result);
    }catch{return fail(502,"无法连接游龙模型列表服务，未提交剪辑。");}
  }
  if (running) return fail(409,"已有剪辑任务运行中");
  if (id) {
    const job=describe(id);
    if (body?.action==="continue") {
      if(!job.canContinue)return fail(409,"此任务没有可继续的超时步骤。");
      const model=body.model || saved.model || job.model;
      if(typeof key!=="string" || !validKey.test(key) || typeof model!=="string" || !validModel.test(model) || model.includes(key))
        return fail(400,"请先在剪辑设置中保存模型和密钥。");
      start(id,{...job,model},key,"continue");
      return sendJson(res,202,{id});
    }
    if (body?.action!=="render" || !job.files.includes("时间线.json") || job.files.some(f=>f.endsWith(".mp4")))
      return fail(409,"需要已校验且尚未出片的方案");
    start(id,job,"","resume");
    return sendJson(res,202,{id});
  }
  const {source,title,text,count,mode,model,sourceId,message="",parent=""}=body || {};
  if (typeof message!=="string" || message.length>4000 || typeof parent!=="string" ||
      (parent && (!validId.test(parent) || !fs.existsSync(path.join(jobs,parent,"来源.json")))))
    return fail(400,"请检查对话来源，单条消息最多 4000 字");
  if (key && [message,text,sourceId,title,model].some(value=>typeof value==="string" && value.includes(key))) return fail(400,"密钥只能填在设置中，请从消息或脚本中移除。");
  if (!["眉胶2.docx","爆款脚本","爆款改写","历史脚本","自填脚本"].includes(source) ||
      typeof text!=="string" || text.length>20000 || (source==="眉胶2.docx" ? text!=="" : !text.trim()) ||
      typeof title!=="string" || !title.trim() || title.length>200 || typeof sourceId!=="string" || sourceId.length>200 ||
      ![1,2,3].includes(count) || !["plan","video"].includes(mode) ||
      typeof model!=="string" || !validModel.test(model) ||
      typeof key!=="string" || !validKey.test(key)) return fail(400,"请检查脚本、Gemini 模型 ID 和游龙密钥");
  // Earlier tabs can still submit the obsolete default without opening the new picker.
  if (model==="gemini-3.5-flash") {
    let lookup;
    try {lookup=await availableModels(key);}catch{return fail(502,"游龙模型查询失败，未提交剪辑。");}
    if(lookup.error)return fail(502,lookup.error);
    if(!lookup.models.includes(model))return fail(409,lookup.models.length ?
      "此密钥未列出 "+model+"。请在剪辑设置中改选 "+lookup.models.join("、")+"。尚未提交生成请求。" :
      "密钥所在分组未列出 Gemini 对话模型。请检查游龙令牌分组。");
    if(running)return fail(409,"已有剪辑任务运行中");
  }
  const jobId="brain-"+randomUUID();
  const input={source,sourceId,title,text,count,mode,model,message,parent,created:new Date().toISOString()};
  fs.mkdirSync(path.join(jobs,jobId),{recursive:true});
  fs.writeFileSync(path.join(jobs,jobId,"来源.json"),JSON.stringify(input,null,2));
  start(jobId,input,key,mode);
  sendJson(res,202,{id:jobId});
};
