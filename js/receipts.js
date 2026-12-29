/* suyue-shell-v5.0.0 */
export const mode = document.querySelector('meta[name="suyue-mode"]')?.content || "";
const storageKey = "suyue-original-batch";
const messages = {
  unauthorized:"设备未授权，请检查私网与设备密钥",
  session_stale:"私网会话已更新，请刷新页面后重试",
  device_unregistered:"当前设备未登记写权限（只读看卷无需授权）",
  empty:"暂无待办", stale_selection:"待办已变化，请重新扫描",
  invalid_reply:"请补充具体章节或范围", invalid_text:"请使用 300 字以内的单行备注",
  invalid_request:"未找到对应记录", unavailable:"Mac 暂时无法读取 VA"
};
export function receipts({el, token, onComplete, refreshSession}) {
  let timer, target, error="", busy=false, generation=0, receipt=null, pending="", checked=false;
  let lastStart=-Infinity, runningSince=0;
  let device="", retry=null, missing=false;
  const drafts = new Map();
  const remember = value => {
    pending=value;
    try { if(value) localStorage.setItem(storageKey,value); else localStorage.removeItem(storageKey); } catch {}
  };
  const restore = () => {
    try { pending=localStorage.getItem(storageKey)||""; } catch {}
  };
  restore();
  async function request(route, body={}, retried=false) {
    const key=token();
    if(!mode || !key) throw new Error("请连接个人版 Mac 私网");
    let response;
    try {
      response = await fetch("./v4/"+route,{
        method:"POST",cache:"no-store",redirect:"error",credentials:"same-origin",
        headers:{"Content-Type":"application/json",Authorization:"Bearer "+key,"X-Suyue-Device":device},
        signal:AbortSignal.timeout(route==="refresh"?190000:route==="class-paper"?60000:route==="paper"||route==="detail"?45000:12000),
        body:JSON.stringify(body)
      });
    } catch (cause) {
      throw new Error(cause.name === "TimeoutError" ? "请求超时，请核对原批次" : "Mac 离线或私网未连接");
    }
    const obj=await response.json();
    if (!response.ok) {
      if (response.status===403 && obj.error==="session_stale" && !retried && typeof refreshSession==="function") {
        try {
          await refreshSession();
          if (token() && token() !== key) return await request(route, body, true);
        } catch {}
      }
      const failure=new Error(messages[obj.error]||"Mac 服务不可用");
      failure.definite=response.status===400 || response.status===403;
      throw failure;
    }
    return obj.data;
  }
  function pair() {
    const modal=el("dialog",{class:"pairing"});
    const input=el("input",{type:"password",autocomplete:"off",placeholder:"设备密钥","aria-label":"设备密钥"});
    const status=el("p",{role:"status"});
    const close=()=>{modal.close();modal.remove();};
    modal.append(el("h2",{text:"设备授权"}),input,status,
      el("button",{text:"取消",onClick:close}),el("button",{text:"连接",onClick:async()=>{
        device=input.value.trim();
        try {
          await request("pair");
          device="";
          close();checked=false;void query();
        } catch(e){device="";status.textContent=e.message;}
      }}));
    document.getElementById("app").append(modal);
    modal.showModal();
  }
  const active=()=>receipt?.scanning || receipt?.items.some(i=>["queued","checking","running","verifying","uncertain"].includes(i.state));
  const waiting=()=>receipt?.items.some(i=>i.state==="waiting");
  function paint() {
    clearTimeout(timer);
    if (!target?.isConnected) return;
    const focus=document.activeElement;
    const focused=target.contains(focus) ? focus.dataset.reply : "";
    const offset=focused ? focus.selectionStart : 0;
    const button=target.closest(".workbench-stage")?.querySelector(".wb-run-btn");
    if (button) {
      const items = receipt?.items || [];
      const uncertain = items.some(i => i.state === "uncertain");
      const working = pending || active();
      if (!working) runningSince = 0;
      else runningSince ||= Date.now();
      const timeout = error.includes("超时") || (working && Date.now() - runningSince > 120000);
      const result = timeout ? "已超时" : error ? "失败" : uncertain ? "待核对" :
        working ? "运行中" : waiting() ? "待确认" :
        items.length && items.every(i => i.state === "done") ? "已完成" :
        items.some(i => i.state === "failed") || /失败|未执行/.test(receipt?.message) ? "失败" :
        receipt?.message === "暂无待办" ? "无待办" : "Run";
      button.disabled=Boolean(busy || working || waiting());
      button.title=timeout ? "查询原批次，未自动重发" : error || (mode==="private" ? "蟹蟹你 · Run" : "沙盒演练");
      button.setAttribute("aria-label","Run · " + result);
      if (button.dataset.result !== result) {
        button.dataset.result = result;
        const label = button.querySelector(".wb-run-text");
        label.textContent = result;
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
          label.animate([{opacity:.25},{opacity:1}], {duration:180,easing:"cubic-bezier(.23,1,.32,1)"});
      }
    }
    target.replaceChildren();
    const refresh=el("button",{type:"button",text:"查询",onClick:()=>query()});
    const head=el("div",{class:"receipt-title"},[
      el("b",{text:mode==="private" ? "蟹蟹你" : "沙盒演练"}),
      receipt ? el("span",{text:"回执 · "+receipt.created.slice(11,16)}) : null,
      receipt ? el("span",{text:receipt.scanning?"扫描中":"VA 剩余 "+(receipt.remaining??"—")}) : null,
      refresh
    ]);
    target.append(head);
    if(receipt?.message) target.append(el("p",{class:"receipt-error",role:"status",text:receipt.message}));
    if(mode==="sample" && receipt && !active() && !waiting()) {
      head.append(el("button",{type:"button",text:"重置样例",disabled:busy,onClick:async()=>{
        try {
          if(await request("reset-example",{id:receipt.id})) location.reload();
          else await query();
        } catch(e){error=e.message;paint();}
      }}));
    }
    if (missing && pending && !busy) {
      const retryOriginal=el("button",{text:"重试原批次",onClick:()=>{
        const body=retry||{id:pending,preset:"daily_all",keys:[],note:""};
        if(!retry) { remember("");missing=false;error="请核对备注后点击 Run";checked=false;paint();return; }
        void send("start",body);
      }});
      if(!retry) retryOriginal.textContent="返回核对";
      head.append(retryOriginal);
    }
    if (error) target.append(el("div",{class:"receipt-error",role:"status"},[
      error,mode==="private" && error.includes("授权") ? el("button",{text:"授权",onClick:pair}) : null
    ]));
    for (const item of receipt?.items||[]) {
      const state={queued:"待执行",checking:"预检中",running:"处理中",waiting:"待确认",failed:"失败",done:"已完成",
        verifying:"回读中",uncertain:"待核对"}[item.state];
      const row=el("div",{class:"receipt-item","data-status":item.state},[
        el("div",{class:"receipt-line"},[el("b",{text:item.student}),el("span",{text:item.title}),el("strong",{text:state})]),
        el("p",{text:item.message})
      ]);
      if (item.state==="waiting") {
        const input=el("input",{type:"text","data-reply":item.id,"aria-label":"回复 "+item.student,
          autocomplete:"off",placeholder:item.field==="chapters"?"章节范围":"输入回复",required:true,
          maxlength:180,value:drafts.get(item.id)||"",onInput:e=>drafts.set(item.id,e.target.value)});
        const id=receipt.id;
        row.append(el("form",{onSubmit:e=>{
          e.preventDefault();
          if (!busy) void send("reply",{id,item:item.id,revision:item.revision,answer:input.value});
        }},[input,el("button",{type:"submit",text:"回复并继续",disabled:busy})]));
      }
      target.append(row);
    }
    if(focused) {
      const next=target.querySelector('[data-reply="'+focused+'"]');
      next?.focus({preventScroll:true});next?.setSelectionRange(offset,offset);
    }
    if (active() || pending || (error && !error.includes("授权")) || waiting())
      timer=setTimeout(query,active()?1400:5000);
  }
  async function send(route,body) {
    if (busy) return;
    clearTimeout(timer);
    busy=true;error="";
    const gen=generation, mounted=target;
    // Polling must not interrupt the mobile keyboard or an IME composition.
    if(route!=="receipt") paint();
    try {
      const data=await request(route,body);
      if(gen!==generation)return;
      if(route==="receipt" && target===mounted && !pending && !error && checked && JSON.stringify(data)===JSON.stringify(receipt)
         && !target.querySelector(".receipt-error")) {
        busy=false;
        if (active() && Date.now()-runningSince > 120000) paint();
        else if (active() || waiting()) timer=setTimeout(query,active()?1400:5000);
        return;
      }
      if (data || !pending) {
        const changed=(data?.completedKeys||[]).some(key=>!receipt?.completedKeys?.includes(key));
        receipt=data;checked=true;
        if(changed) onComplete(data.completedKeys);
        if (data) {remember("");missing=false;retry=null;}
        if(route==="reply") drafts.delete(body.item);
      } else {
        missing=true;error="尚未查到原批次";
      }
    } catch(e) {
      if(gen!==generation)return;
      if(e.definite && route==="start") {remember("");missing=false;retry=null;}
      error=e.message+(pending ? " · 正在查询原批次" : "");
    } finally {
      if (gen===generation && busy) {busy=false;paint();}
    }
  }
  async function query() {
    if (!target?.isConnected || busy) return;
    return send("receipt",pending?{id:pending}:{});
  }
  async function run(preset,note,keys=[]) {
    if (busy || performance.now() - lastStart < 1000) return;
    if(pending || !checked) {
      await query();
      if(pending || !checked || error) return;
    }
    if(active() || receipt?.items.some(i=>i.state==="waiting")) {paint();return;}
    if (performance.now() - lastStart < 1000) return;
    lastStart = performance.now();
    const id=crypto.randomUUID();
    remember(id);
    retry={id,preset,keys,note};
    await send("start",retry);
  }
  function mount(root) {
    if (!mode || !token()) return;
    target=el("section",{class:"receipt","aria-label":"Run 回执"});
    root.querySelector(".wb-scroll")?.prepend(target);
    if(receipt?.completedKeys?.length) onComplete(receipt.completedKeys);
    paint();
    if (!busy) void query();
  }
  function reset() {
    lastStart=-Infinity;runningSince=0;
    generation++;clearTimeout(timer);target=null;receipt=null;busy=false;checked=false;
    error="";device="";retry=null;missing=false;drafts.clear();
  }
  return {request,run,mount,reset,pair};
}
