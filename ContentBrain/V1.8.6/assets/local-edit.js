(() => {
  if(location.hostname!=="127.0.0.1")return;
  const $=id=>document.getElementById("cut"+id);
  const api="/api/local-edit", sample="眉胶2.docx";
  const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
  const button=(text,click,cls="choice")=>{const b=node("button",text,cls);b.type="button";b.onclick=click;return b;};
  const initial=()=>({source:sample,title:sample,text:"",sourceId:""});
  let draft=initial(),model="",hasKey=false;
  const hint=$("Message").placeholder;
  let active="",busy=false,latestPlan="",timer,epoch=0;
  const file=(id,name)=>"?id="+encodeURIComponent(id)+"&file="+encodeURIComponent(name);
  async function request(query="",body){
    const r=await fetch(api+query,body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{});
    const data=await r.json();
    if(!r.ok)throw new Error(data.error||"请检查本地剪辑服务。");
    return data;
  }
  function error(text=""){$("Error").hidden=!text;$("Error").textContent=text;}
  function sync(){
    const field=$("Message");field.placeholder=active?"继续说说想改哪里…":hint;field.style.height="auto";field.style.height=field.scrollHeight+"px";
    $("Go").disabled=busy||!field.value.trim();
    $("Go").title=busy?"正在处理上一条消息":"发送";
    $("Attachment").querySelector("span").textContent=draft.title;
  }
  function panel(title,...children){
    $("Heading").textContent=title;$("Panel").replaceChildren(...children);
    if(!$("Dialog").open)$("Dialog").showModal();
  }
  function close(){$("Dialog").close();}
  function input(label,field){const wrap=node("label",label);wrap.append(field);return wrap;}
  function applySettings(data){
    model=data.savedModel||"";hasKey=data.hasKey;
  }
  function settings(pending=false){
    const secret=node("input"),picker=node("select"),note=node("small");
    secret.type="password";secret.autocomplete="off";secret.placeholder=hasKey?"已配置，留空继续使用":"填入游龙 API 密钥";
    const check=button("查询可用模型",async()=>{
      const value=secret.value.trim();
      if(!value&&!hasKey){note.textContent="请先填写游龙密钥。";secret.focus();return;}
      check.disabled=true;secret.disabled=true;save.hidden=true;choice.hidden=true;
      note.textContent="正在查询游龙令牌分组…";
      try{
        const {models}=await request("",{action:"models",key:value});
        if(!Array.isArray(models))throw new Error("请重新启动内容大脑本地服务。");
        if(!models.length){note.textContent="此令牌未列出可用于对话的 Gemini 模型。请在游龙检查令牌分组。未发送剪辑任务。";return;}
        const preferred=models.includes(model)?model:models.includes("gemini-3.8-flash")?"gemini-3.8-flash":models[0];
        picker.replaceChildren(...models.map(name=>new Option(name,name)));
        picker.value=preferred;
        note.textContent=(model&&!models.includes(model)?model+" 不在此令牌的列表中。":"")+"请确认选用的模型。查询成功不代表渠道一定在线。";
        choice.hidden=false;save.hidden=false;check.className="choice";check.textContent="重新查询";
      }catch(e){note.textContent=e.message;}
      finally{check.disabled=false;secret.disabled=false;}
    },"confirm");
    const choice=input("游龙 Gemini 模型",picker);
    async function update(action){
      const saving=action==="saveSettings";
      if(saving&&(!picker.value||choice.hidden))return;
      const controls=[secret,picker,check,save,clear];
      controls.forEach(el=>el.disabled=true);
      try{
        const data=await request("",saving?{action,model:picker.value,key:secret.value.trim()}:{action});
        applySettings(data);secret.value="";
        if(!secret.isConnected || !$("Dialog").open)return;
        close();if(saving&&pending)send();
      }catch(e){note.textContent=e.message;}
      finally{controls.forEach(el=>el.disabled=false);}
    }
    const save=button(pending?"保存并发送":"保存到本机",()=>update("saveSettings"),"confirm");
    const clear=button("清除本机配置",()=>update("clearSettings"));
    secret.oninput=()=>{save.hidden=true;choice.hidden=true;note.textContent="密钥已更改，请重新查询。";check.className="confirm";};
    secret.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();check.click();}};
    note.setAttribute("role","status");note.textContent=model?"当前模型为 "+model+"，下次剪辑自动使用。":"首次选择并保存模型后，下次剪辑自动使用。查询不会提交脚本或图片。";
    choice.hidden=true;save.hidden=true;
    panel(pending?"连接剪辑助手":"剪辑设置",input("游龙 API 密钥",secret),note,choice,check,save,
      node("small","密钥由当前 Windows 账户加密保存在本机。发送消息后，游龙会收到对话、脚本和必要的缩略图，每条消息最多 3 次计费请求。"));
    if(model)$("Panel").append(clear);
    secret.focus();
  }
  function reset(source=initial()){
    ++epoch;clearTimeout(timer);active="";latestPlan="";draft=source;
    $("Messages").replaceChildren();$("Chat").classList.remove("started");
    $("Message").value="";error();sync();close();refresh();$("Message").focus();
  }
  function scripts(){
    const text=node("textarea");text.rows=7;text.maxLength=20000;
    text.placeholder="粘贴一条要剪的眉胶脚本";text.value=draft.text;
    panel("选择脚本",button("眉胶2.docx　使用原文和 4 张评价图",()=>reset()),
      input("也可以粘贴脚本",text),node("small","更换脚本会开始新对话。之前的任务可以在历史记录中找回。"),
      button("使用这条脚本",()=>{if(!text.value.trim()){text.focus();return;}
        if(text.value===draft.text){close();return;}
        reset({source:"自填脚本",text:text.value.trim(),title:text.value.trim().slice(0,24),sourceId:""});
      },"confirm"));
  }
  async function catalog(){
    panel("眉胶素材库",node("small","正在读取本机素材…"));
    try{
      const {frames,segments,pilot}=await request("?catalog");
      if($("Heading").textContent!=="眉胶素材库"||!$("Dialog").open)return;
      const gallery=node("div","","gallery");
      frames.forEach((frame,i)=>{const img=node("img");img.src="data:image/jpeg;base64,"+frame;img.alt="素材 "+(i+1);gallery.append(img);});
      if(pilot){
        const link=node("a","按标签、造型和时长检索片段 ↗");
        link.href="http://127.0.0.1:18086/?clips=1";link.target="_blank";link.rel="noopener";
        panel("眉胶素材库",node("small","真实库试点 · "+frames.length+" 条原片，"+segments+" 个候选段。含待复核标签，已排除不可用素材。"),link,gallery);
        return;
      }
      panel("眉胶素材库",node("small",frames.length+" 条原片，"+segments+" 个候选段。剪辑时由 VideoSeek 检索，Gemini 看图选片。"),gallery);
    }catch(e){close();error(e.message);}
  }
  function addButton(parent,source,title,text,sourceId,disabled=false,label="智能剪辑"){
    const b=button(label,()=>{
      if(source==="历史脚本")closeHistoryDetail();
      setActiveModule("local-edit");reset({source,title,text,sourceId});
    },"secondary-action");b.disabled=disabled;parent.append(b);
  }
  function version(box,v,i,job){
    const movie="版本"+(i+1)+".mp4",part=node("details");
    if(job.files.includes(movie)){
      const video=node("video");video.controls=true;video.preload="metadata";video.src=api+file(job.id,movie);box.append(video);
    }
    part.append(node("summary",v.title+" · "+v.seconds+" 秒 · "+v.shots.length+" 镜"));
    if(v.missing.length)box.append(node("p","缺少的画面　"+v.missing.join("、")));
    for(const s of v.shots){
      const row=node("div","","still"),desc=node("div"),img=node("img");
      img.src="data:image/jpeg;base64,"+s.frame;img.alt="采样帧 "+s.sample+" 秒";
      desc.append(node("strong",s.start+"–"+s.end+" 秒　"+s.caption),node("small",s.name+" · "+s.id+" · 入点 "+s.in+" 秒"),node("div",s.why));
      row.append(img,desc);part.append(row);
    }
    box.append(part);
  }
  function progressText(log){
    const line=log.trim().split("\n").pop().slice(9);
    return line.startsWith("检索")?"正在找匹配的镜头…":(line||"正在读取脚本和素材…");
  }
  async function renderTurn(job){
    const item=node("article"),box=node("div","","answer");
    item.append(node("p",job.message||job.title,"me"),box);
    const files=job.files, movies=files.filter(f=>f.endsWith(".mp4"));
    if(files.includes("回复.json")){
      const reply=await request(file(job.id,"回复.json"));
      box.append(node("p",reply.text));
    }
    if(files.includes("预览.json")){
      const plans=await request(file(job.id,"预览.json"));
      plans.forEach((v,i)=>version(box,v,i,job));
    }
    if(job.status==="running"){
      box.append(node("p",progressText(job.log),"cut-progress"));
    }else if(job.status!=="done"){
      const reason=job.log.trim().split("\n").pop().slice(9);
      box.append(node("p",reason==="游龙 HTTP 503，请检查游龙渠道状态和用量。"
        ?"游龙暂时无法处理 "+job.model+" 的请求（503）。请核对密钥分组可用的模型，或稍后再试。"
        :reason||"任务已中断，请检查本机服务。"));
      if(job.canContinue){
        const repair=files.includes("03-模型选片.json");
        box.append(node("small",(repair?"选片已保存。":"脚本拆解和素材检索已保存。")+"继续会使用已配置的模型，最多再发 "+(repair?1:2)+" 次计费请求。"),
          button(repair?"继续修正方案":"从选片继续",()=>submit(job.id,"continue"),"confirm"));
      }else if(job.message&&/游龙|HTTP/.test(reason))box.append(button("核对模型并重试",()=>{
        draft={title:job.title,source:job.source,text:job.text,sourceId:job.sourceId};
        $("Message").value=job.message;sync();settings(true);
      },"confirm"));
    }else if(movies.length){
      box.append(node("p","成片已就绪。还想调整哪里？"));
    }else if(files.includes("时间线.json")){
      const render=button("按这个方案出片",()=>submit(job.id),"confirm");
      render.disabled=busy;render.title="仅本地渲染，不再次调用模型";box.append(render);
    }
    const more=node("details","","cut-log");more.append(node("summary","运行详情"),node("pre",job.log));
    for(const f of files.filter(f=>!["预览.json","回复.json","来源.json","progress.txt","status.txt"].includes(f))){
      const a=node("a",f);a.href=api+file(job.id,f);a.download=f;
      (f.endsWith(".mp4")?box:more).append(a);
    }
    box.append(more);return item;
  }
  async function refresh(){
    const token=++epoch;clearTimeout(timer);
    try{
      const data=await request(active?"?id="+encodeURIComponent(active):"");
      if(token!==epoch)return;
      applySettings(data);busy=!!data.running;sync();
      if(busy)timer=setTimeout(refresh,2200);
      if(!active)return;
      const thread=data.thread||[data.job];
      const plan=thread.slice().reverse().find(j=>j.files.includes("时间线.json"));
      latestPlan=plan&&!plan.files.some(f=>f.endsWith(".mp4"))?plan.id:"";
      const feed=$("Messages");
      const items=await Promise.all(thread.map(async job=>{
        const id="turn-"+job.id, cached=document.getElementById(id);
        const layout=JSON.stringify([job.status,job.files]);
        if(cached?.dataset.layout===layout)return cached;
        const item=await renderTurn(job);
        item.id=id;item.dataset.layout=layout;
        return item;
      }));
      if(token!==epoch)return;
      const nearEnd=feed.scrollHeight-feed.clientHeight-feed.scrollTop<90;
      // Ordinary progress polls must leave open panels, selections and video players mounted.
      for(const old of [...feed.children])if(!items.some(item=>item.id===old.id))old.remove();
      items.forEach((item,i)=>{
        const old=document.getElementById(item.id),job=thread[i];
        if(!old){feed.append(item);return;}
        const log=old.querySelector(".cut-log pre");
        const offset=log.scrollTop;
        if(old===item){
          if(log.textContent!==job.log){
            log.textContent=job.log;
            log.scrollTop=offset;
            const line=old.querySelector(".cut-progress");
            if(line)line.textContent=progressText(job.log);
          }
          return;
        }
        // A newly available plan or a finished job changes the surrounding controls.
        item.querySelector(".cut-log").open=old.querySelector(".cut-log").open;
        const versions=old.querySelectorAll("details:not(.cut-log)");
        item.querySelectorAll("details:not(.cut-log)").forEach((part,n)=>part.open=!!versions[n]?.open);
        old.replaceWith(item);
        item.querySelector(".cut-log pre").scrollTop=offset;
      });
      feed.querySelectorAll(".confirm").forEach(b=>b.disabled=busy);
      $("Chat").classList.add("started");
      if(nearEnd&&!feed.querySelector("details[open]"))feed.scrollTop=feed.scrollHeight;
    }catch(e){if(token===epoch)error(e.message);}
  }
  async function submit(renderId="",action="render"){
    if(busy)return;
    clearTimeout(timer);++epoch;busy=true;sync();error();
    const message=$("Message").value.trim();
    try{
      const data=renderId?await request("?id="+renderId,{action}):
        await request("",{...draft,message,parent:active,model,count:1,mode:"plan"});
      if(action==="continue")active=data.id;
      if(!renderId){
        active=data.id;
        saveHistoryRecord({type:"local-edit",taskId:active,title:"智能剪辑 · "+message.slice(0,50),content:draft.text||sample,
          summary:draft.title+" · "+model,meta:{source:draft.source,sourceId:draft.sourceId}});
      }
      if(action!=="continue")$("Message").value="";
      $("Messages").scrollTop=$("Messages").scrollHeight;
    }catch(e){error(e.message);}
    finally{busy=false;sync();await refresh();}
  }
  function send(){
    const text=$("Message").value.trim();
    if(!text||busy)return;
    if(/(?:sk-|AIza)[\w-]{16,}/.test(text)){
      error("请从消息中移除密钥，点输入框右下方的调节图标填写。");return;
    }
    if(latestPlan&&/^(好[的，, ]*)?(按(这[个版]?|原|上[一版]?)(方案)?)?(直接|确认|开始)?(出片|渲染|生成成片)[吧。！!]*$/.test(text))return submit(latestPlan);
    if(!model||!hasKey)return settings(true);
    submit();
  }
  async function openJob(id){
    close();setActiveModule("local-edit");error();
    try{
      const {job}=await request("?id="+encodeURIComponent(id));
      const {title,source,text,sourceId}=job;
      draft={title,source,text,sourceId};active=id;
      $("Messages").replaceChildren();$("Message").value="";
      await refresh();
    }catch(e){error(e.message);}
  }
  $("Message").oninput=sync;
  $("Message").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();send();}};
  $("Form").onsubmit=e=>{e.preventDefault();send();};
  $("Settings").onclick=()=>settings();
  $("Attachment").onclick=scripts;
  $("Close").onclick=close;
  $("Dialog").onclose=()=>{$("Panel").replaceChildren();$("Message").focus();};
  $("Plus").onclick=()=>panel("剪辑对话",button("新对话",()=>reset()),button("更换脚本",scripts),button("查看眉胶素材",catalog),
    button("历史剪辑",()=>{close();setActiveModule("history");const filter=document.querySelector(".platform-history-filter");if(filter){filter.value="local-edit";filter.dispatchEvent(new Event("change"));}}));
  document.querySelectorAll('[data-module-target="local-edit"],[data-history-filter="local-edit"]').forEach(el=>el.hidden=false);
  window.addEventListener("focus",()=>{
    if(!busy&&$("Chat").getClientRects().length&&!$("Dialog").open)refresh();
  });
  window.LocalEdit={refresh,addButton,openJob};
  const jobId=new URLSearchParams(location.search).get("editJob");
  if(/^brain-[a-f0-9-]{36}$/.test(jobId||""))window.addEventListener("DOMContentLoaded",()=>openJob(jobId),{once:true});
})();