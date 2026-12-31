/* suyue-shell-v5.3.0 */
export const mode = document.querySelector('meta[name="suyue-mode"]')?.content || "";
const workspace = mode === "workspace";
export const pagesGateway = document.querySelector('meta[name="suyue-gateway"]')?.content || "";
const edition = location.pathname.split("/")[1];
function apiOrigin(owner) {
  const testOwner = location.hostname === "localhost" && document.querySelector('meta[name="suyue-loopback"]')?.content;
  const url = new URL(owner ? testOwner || owner : pagesGateway);
  if (url.protocol !== "https:" || url.username || url.password || url.origin === location.origin ||
      (owner && !(testOwner && url.hostname==="127.0.0.1") && !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(url.hostname))) {
    throw new Error("执行端配置不正确");
  }
  return url.origin;
}
// Only a browser-created, non-exportable AES wrapping key goes into IndexedDB.
// The device secret and both session capabilities stay in memory. The sealed
// proof seed remains on the gateway, released only after fresh authentication.
const utf8 = text => new TextEncoder().encode(text);
function wrappingKey(slot, handle, operation, key) {
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open("suyue-browser-wrap-v1",1);
    const timeout=setTimeout(()=>reject(new Error("storage_timeout")),2500);
    open.onupgradeneeded=()=>open.result.createObjectStore("wrap");
    open.onerror=open.onblocked=()=>{clearTimeout(timeout);reject(new Error("storage_unavailable"));};
    open.onsuccess=()=>{
      const db=open.result;
      try {
        const tx=db.transaction("wrap",operation==="get"?"readonly":"readwrite");
        const store=tx.objectStore("wrap");
        const req=operation==="put"?store.put(key,[slot,handle]):store[operation]([slot,handle]);
        tx.oncomplete=()=>{clearTimeout(timeout);resolve(req.result);};
        tx.onabort=()=>{clearTimeout(timeout);reject(new Error("storage_failed"));};
      } catch(e) {clearTimeout(timeout);reject(e);}
      finally {db.close();}
    };
  });
}
function savedPair(slot) {
  try {
    const value=JSON.parse(localStorage.getItem(slot));
    if (/^[a-f0-9]{32}$/.test(value?.handle)) return value;
  } catch {}
  return null;
}
function forgetPair(slot, old=savedPair(slot)) {
  if (!old) return;
  try {if (savedPair(slot)?.handle===old.handle) localStorage.removeItem(slot);} catch {}
  void wrappingKey(slot,old.handle,"delete").catch(()=>{});
}
async function sealPair(slot,origin,{handle,seed},current,save) {
  if (!handle || !seed) return false;
  try {
    const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","unwrapKey"]);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const params={name:"AES-GCM",iv,additionalData:utf8(JSON.stringify([origin,slot,handle]))};
    const sealed=await crypto.subtle.encrypt(params,key,utf8(seed));
    await wrappingKey(slot,handle,"put",key);
    // Some browsers accept a structured clone but cannot recover its CryptoKey.
    const restored=await wrappingKey(slot,handle,"get");
    if (restored.extractable || !current()) throw new Error();
    await crypto.subtle.unwrapKey("raw",sealed,restored,params,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
    if (!current()) throw new Error();
    const response=await save({handle,iv:btoa(String.fromCharCode(...iv)),
      sealed:btoa(String.fromCharCode(...new Uint8Array(sealed)))});
    if (!response.ok || (await response.json()).data!==true) throw new Error();
    if (!current()) throw new Error();
    const previous=savedPair(slot);
    localStorage.setItem(slot,JSON.stringify({handle}));
    if (previous) forgetPair(slot,previous);
    return true;
  } catch {
    void wrappingKey(slot,handle,"delete").catch(()=>{});
    return false;
  }
}
async function provePair(slot,origin,{handle},{iv,sealed,nonce}) {
  const key=await wrappingKey(slot,handle,"get");
  if (!key || key.extractable || !/^[a-f0-9]{64}$/.test(nonce)) throw new Error();
  const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const proofKey=await crypto.subtle.unwrapKey("raw",bytes(sealed),key,{name:"AES-GCM",iv:bytes(iv),
    additionalData:utf8(JSON.stringify([origin,slot,handle]))},{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const signature=await crypto.subtle.sign("HMAC",proofKey,utf8(nonce));
  return Array.from(new Uint8Array(signature),b=>b.toString(16).padStart(2,"0")).join("");
}
const messages = {
  login_denied:pagesGateway?"教师身份或工作区权限不匹配":"请输入沙盒教师账号及样例密码",
  write_disabled:"当前执行端未开通写权限",
  session_expired:"会话已过期，请重新登录",
  pair_required:"请先授权当前设备",
  unauthorized:"设备未授权，请检查私网与设备密钥",
  session_stale:"私网会话已更新，请刷新页面后重试",
  device_unregistered:"当前设备未登记写权限（只读看卷无需授权）",
  empty:"暂无待办", stale_selection:"待办已变化，请重新扫描",
  invalid_reply:"请补充具体章节或范围", invalid_text:"请使用 300 字以内的单行备注",
  invalid_request:"未找到对应记录", unavailable:"Mac 暂时无法读取 VA"
};
export function receiptScanIssue(receipt, snapshotAt) {
  if (!receipt || receipt.sandbox) return null;
  if (receipt.scanning) return "scanning";
  if (Date.parse(snapshotAt) > Date.parse(receipt.created)) return null;
  // Older receipts lack a reason. An unknown count is never a verified zero.
  return receipt.scanError || (receipt.remaining == null && /扫描失败/.test(receipt.message) ? "scan_failed" : null);
}

// A receipt only hints at a change. The authenticated snapshot supplies grades.
// Decimal strings avoid rounding nanosecond versions to the same JS Number.
export function newerSnapshot(next, current) {
  if (!/^\d{1,20}$/.test(next || "")) return false;
  return !current || (next.length !== current.length ? next.length > current.length : next > current);
}

export function gradeWatcher({ enabled, version, probe, download, commit, review, status }) {
  let session = 0, timer, running = null, trailing = false, failures = 0;
  const visible = () => enabled() && document.visibilityState !== "hidden" && navigator.onLine;
  function stop() {
    ++session;
    clearTimeout(timer);
    running = null;
    trailing = false;
    failures = 0;
  }
  async function sync(gen) {
    const current = () => gen === session && visible();
    const info = await probe();
    if (!current()) return;
    if (!/^\d{1,20}$/.test(info?.version || "")) throw new Error("invalid_version");
    if (newerSnapshot(info.version, version())) {
      const payload = await download();
      if (!current()) return;
      const next = payload.schedule?.workbench?.syncVersion;
      if (newerSnapshot(info.version, next)) throw new Error("stale_snapshot");
      if (newerSnapshot(next, version())) commit(payload);
    }
    if (!current()) return;
    status(info.issue || null);
    await review();
  }
  function trigger() {
    clearTimeout(timer);
    if (!visible()) return;
    if (running) {
      trailing = true;
      return running;
    }
    const gen = session;
    running = sync(gen).then(() => {
      if (session === gen) failures = 0;
    }).catch(() => {
      if (session === gen) {
        failures = Math.min(failures + 1, 4);
        status("sync_failed");
      }
    }).finally(() => {
      if (gen !== session) return;
      running = null;
      const delay = trailing ? 100 : Math.min(60000, 6000 * 2 ** failures);
      trailing = false;
      if (visible()) timer = setTimeout(trigger, delay);
    });
    return running;
  }
  return { trigger, stop };
}

export function receipts({el, token, onComplete, onNoteComplete, refreshSession, account, onExpired, ownerAccess, directGateway,
  onScan, scanIssue, retryScan}) {
  let timer, target, error="", busy=false, generation=0, receipt=null, pending="", checked=false;
  let lastStart=-Infinity, lost=false, sending=false, noteAction=null, notice="";
  let device="", retry=null, missing=false;
  let storageKey="", ownerSession=null, grant="";
  let pairNotice="";
  const directActive=()=>Boolean(directGateway?.isActive());
  const pairSlot=()=>"suyue-pair-v1:"+edition+":"+account();
  if (pagesGateway) window.addEventListener("storage",e=>{
    if (e.key===null || e.key===pairSlot()) grant="";
  });
  async function endpoint(route, body, key, gen) {
    const leaving=route==="logout" || route==="suspend";
    const slot=pairSlot();
    if (route==="logout") {
      const old=savedPair(slot);
      if (old) {body={handle:old.handle};forgetPair(slot,old);}
    }
    const owner = account()==="owner" && !["login","workspace"].includes(route);
    const access = owner ? ownerAccess() : null;
    if (owner && !access?.url) throw new Error("离线快照尚未配置个人执行端");
    const origin=apiOrigin(access?.url);
    const post=async (action, payload, bearer)=>{
      if (!leaving && gen!==generation) throw new Error("会话已变更");
      const headers={"Content-Type":"application/json","X-Suyue-Edition":edition};
      if (bearer) headers.Authorization="Bearer "+bearer;
      if (action==="pair") headers["X-Suyue-Device"]=device;
      if (grant && ["start","reply"].includes(action)) headers["X-Suyue-Grant"]=grant;
      const res=await fetch(origin+"/pages/v1/"+action,{
        method:"POST",mode:"cors",credentials:"omit",cache:"no-store",redirect:"error",
        referrerPolicy:"no-referrer",keepalive:leaving,headers,body:JSON.stringify(payload),
        signal:AbortSignal.timeout(action==="refresh"?190000:70000)
      });
      if (gen!==generation) throw new Error("会话已变更");
      return res;
    };
    if (owner) {
      if (!ownerSession && leaving) return new Response('{"data":true}');
      ownerSession ??= (async()=>{
        const res=await post("bootstrap",{},null);
        if (!res.ok) throw new Error("个人执行端未授权");
        const snapshot=await access.decrypt((await res.json()).data);
        if (gen!==generation || !snapshot.localBridge?.token) throw new Error("会话已变更");
        return snapshot.localBridge.token;
      })().catch(err=>{if(gen===generation) ownerSession=null; throw err;});
      key=await ownerSession;
      if(gen!==generation && !leaving) throw new Error("会话已变更");
    }
    if (!grant && ["start","reply"].includes(route)) {
      const old=savedPair(slot);
      if (old) {
        const {handle}=old;
        const challenge=await post("challenge",{handle},key);
        if (!challenge.ok) return challenge;
        const envelope=(await challenge.json()).data;
        let proof;
        try { proof=await provePair(slot,origin,old,envelope); }
        catch { forgetPair(slot,old); }
        if (proof && savedPair(slot)?.handle===handle) {
          const res=await post("resume",{handle,proof},key);
          if (!res.ok) return res;
          const data=(await res.json()).data;
          if (gen!==generation || savedPair(slot)?.handle!==handle) throw new Error("会话已变更");
          grant=data.grant;
          pairNotice="已恢复本机配对";
        }
      }
    }
    const response=await post(route,body,key);
    if (route==="pair" && response.ok && body.remember) {
      const data=(await response.clone().json()).data;
      if (gen!==generation) throw new Error("会话已变更");
      const saved=await sealPair(slot,origin,data,()=>gen===generation,value=>post("seal",value,key));
      if (gen===generation) pairNotice=saved?"本机已配对，最长 30 天":"本次授权有效，刷新后需重新配对";
    }
    return response;
  }
  const drafts = new Map();
  const remember = value => {
    pending=value;
    try { if(value) localStorage.setItem(storageKey,value); else localStorage.removeItem(storageKey); } catch {}
  };
  const restore = () => {
    try { pending=localStorage.getItem(storageKey)||""; } catch {}
  };
  function bindAccount() {
    const next="suyue-original-batch:"+location.pathname.replace(/index\.html$/, "")+":"+account();
    if (next===storageKey) return;
    reset();
    storageKey=next;
    restore();
  }
  async function request(route, body={}, retried=false, key=token()) {
    const gen=generation;
    if (directActive()) {
      const data = await directGateway.request(route, body);
      if (gen!==generation) throw new Error("会话已变更");
      return data;
    }
    if(!mode || (!key && route!=="login" && !(pagesGateway && account()==="owner" && ownerAccess()))) throw new Error("请先登录");
    if (!pagesGateway && workspace && account()==="owner" && !["owner","login","workspace","logout"].includes(route)) {
      ownerSession ??= request("owner").catch(error=>{ if(gen===generation) ownerSession=null; throw error; });
      await ownerSession;
      if (gen!==generation) throw new Error("会话已变更");
    }
    let response;
    try {
      response = pagesGateway ? await endpoint(route,body,key,gen) : await fetch("./v4/"+route,{
        method:"POST",cache:"no-store",redirect:"error",credentials:"same-origin",
        headers:{"Content-Type":"application/json",...(key ? {Authorization:"Bearer "+key} : {}),...(route==="pair" && device ? {"X-Suyue-Device":device} : {})},
        signal:AbortSignal.timeout(route==="refresh"?190000:route==="answer-map"?85000:route==="class-paper"?60000:route==="paper"||route==="detail"?45000:12000),
        body:JSON.stringify(body)
      });
    } catch (cause) {
      if (pagesGateway && ["离线快照尚未配置个人执行端","个人执行端未授权","执行端配置不正确","会话已变更"].includes(cause.message)) throw cause;
      if (cause.name === "TimeoutError") throw new Error("请求超时，请核对原批次");
      throw new Error(workspace ? "执行端暂时离线，请稍后重试" : "Mac 离线或私网未连接");
    }
    const obj=await response.json();
    if(gen!==generation) throw new Error("会话已变更");
    if (!response.ok) {
      if (pagesGateway && ["pair_required","write_disabled"].includes(obj.error) && ["start","reply"].includes(route)) {
        grant="";pairNotice="";forgetPair(pairSlot());
      }
      if (pagesGateway && account()==="owner" && obj.error==="session_expired" && !retried && !["logout","workspace"].includes(route)) {
        ownerSession=null;grant="";
        return request(route,body,true);
      }
      if(workspace && route!=="logout" && obj.error==="session_expired") onExpired?.();
      if (response.status===403 && obj.error==="session_stale" && !retried && typeof refreshSession==="function") {
        try {
          await refreshSession();
          if (token() && token() !== key) return await request(route, body, true);
        } catch {}
      }
      const failure=new Error(messages[obj.error]||"Mac 服务不可用");
      failure.code=obj.error;
      failure.definite=response.status===400 || response.status===403;
      throw failure;
    }
    if (pagesGateway && route==="pair") {
      if (!obj.data?.grant) throw new Error("设备授权未完成");
      grant=obj.data.grant;
      return true;
    }
    return obj.data;
  }
  function pair(resume) {
    if (document.querySelector("dialog.pairing[open]")) return;
    const gen=generation;
    const sandboxConfirm=workspace && !pagesGateway;
    const modal=el("dialog",{class:"pairing"});
    const input=el("input",{type:"password",autocomplete:"off",placeholder:"设备密钥","aria-label":"设备密钥"});
    const status=el("p",{role:"status"});
    const rememberInput=el("input",{type:"checkbox",checked:true});
    const rememberLabel=el("label",{},[rememberInput,"在此浏览器记住配对，最长 30 天。锁定后清除。"]);
    const close=()=>{modal.close();modal.remove();};
    modal.addEventListener("cancel",close);
    modal.append(el("h2",{text:pagesGateway?"设备授权 · 仅沙盒":"设备授权"}),sandboxConfirm ?
      el("p",{text:"仅授权本次登录的本地沙盒执行 Run 和回复，不会提交到 VA。"}) : input,...(pagesGateway?[el("p",{},[rememberLabel])]:[]),status,
      el("button",{text:"取消",onClick:close}),el("button",{text:sandboxConfirm?"授权沙盒":"连接",onClick:async(e)=>{
        const button=e.currentTarget;
        button.disabled=true;
        device=sandboxConfirm?"":input.value.trim();
        try {
          await request("pair",sandboxConfirm ? {confirmSandbox:true} : pagesGateway && rememberInput.checked ? {remember:true} : {});
          if(gen!==generation || !modal.open) return;
          close();checked=false;
          if (typeof resume==="function") resume(); else void query();
        } catch(e){status.textContent=e.message;}
        finally {device="";input.value="";button.disabled=false;}
      }}));
    document.getElementById("app").append(modal);
    modal.showModal();
  }
  const active=()=>receipt?.scanning || receipt?.items.some(i=>["queued","checking","running","verifying","uncertain"].includes(i.state));
  const waiting=()=>receipt?.items.some(i=>i.state==="waiting");
  const stage=()=>target?.closest(".workbench-stage");
  function resultLabel() {
    // A request can time out while the server is still working. Only the
    // authenticated batch receipt can report a terminal task outcome.
    const items=receipt?.items || [];
    if (lost || missing || (pending && !receipt && !sending)) return "待同步";
    if (sending) return "提交中";
    if (items.some(i=>i.state==="uncertain")) return "待核对";
    if (active()) return "运行中";
    if (waiting()) return "待确认";
    if (error || items.some(i=>i.state==="failed") || /失败|未执行/.test(receipt?.message)) return "失败";
    if (items.length && items.every(i=>i.state==="done")) return "已完成";
    return receipt?.message==="暂无待办" && !scanIssue?.() ? "无待办" : "Run";
  }
  function syncNote() {
    const root=stage();
    const input=root?.querySelector(".wb-note-input");
    const button=root?.querySelector(".wb-note-submit");
    if (!input || !button) return;
    const unanswered=receipt?.items.filter(i=>i.state==="waiting") || [];
    const reply=unanswered.length===1;
    const tooLong=reply && input.value.trim().length>180;
    const label=resultLabel();
    const unchanged=noteAction?.text===input.value && noteAction.id===receipt?.id;
    button.disabled=Boolean(!input.value.trim() || !checked || sending || lost || missing || (scanIssue?.() && !reply) ||
      active() || (pending && !reply) || unanswered.length>1 || (reply && (tooLong || unchanged)));
    button.textContent=reply ? "提交回复" : "提交";
    button.title=reply ? "回复下方待确认任务并继续" : "提交备注并立即执行 Run";
    const hint=lost || missing ? "状态待同步，正在核对原回执，请勿重发" :
      sending ? "正在提交…" : notice || error ||
      (label==="待核对" ? "接收状态待核对，未重发" :
       active() ? "已受理 · 运行中，完成后将显示回执" :
       unanswered.length>1 ? "有多项待确认，请在下方逐项回复" :
       reply ? (tooLong ? "回复限 180 字" : "待确认 · " + unanswered[0].message) :
       !checked ? "正在查询回执…" :
       scanIssue?.() ? "请先重新扫描，重扫不会执行任务" :
       label==="失败" && receiptScanIssue(receipt) ? "已重新扫描，提交将启动新批次" :
       label==="失败" ? "执行失败，请核对下方回执后重试" :
       label==="已完成" && !input.value ? "已完成，详见下方回执" :
       label==="无待办" ? "暂无待办，未执行" : "提交即执行 Run · Enter 提交，Shift + Enter 换行");
    root.querySelector(".wb-note-status").textContent=hint;
  }
  function offline() {
    if (!target?.isConnected) return;
    lost=true;
    onScan?.(null);
    error="网络已断开，状态待同步";
    paint();
  }
  function paint() {
    clearTimeout(timer);
    if (!target?.isConnected) return;
    const focus=document.activeElement;
    const focused=target.contains(focus) ? focus.dataset.reply : "";
    const offset=focused ? focus.selectionStart : 0;
    const button=stage()?.querySelector(".wb-run-btn");
    const result=resultLabel();
    syncNote();
    if (button) {
      button.disabled=Boolean(busy || pending || lost || active() || waiting() || scanIssue?.()==="scanning");
      const runTitle = directActive()
        ? (directGateway.getInfo()?.siteMode === "private" ? "蟹蟹你 · Run" : "本机工作台 · Run")
        : (mode==="private" ? "蟹蟹你 · Run" : "沙盒演练");
      const retryOnly = scanIssue?.() && !active() && !waiting() && !lost && !pending;
      const action = retryOnly ? "重扫" : result==="失败" && receiptScanIssue(receipt) ? "Run" : result;
      button.title=retryOnly ? "只读扫描，不执行 Run" : lost ? "状态待同步，未自动重发" : error || runTitle;
      button.setAttribute("aria-label",retryOnly ? button.title : "Run · " + action);
      if (button.dataset.result !== action) {
        button.dataset.result = action;
        const label = button.querySelector(".wb-run-text");
        label.textContent = action;
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
          label.animate([{opacity:.25},{opacity:1}], {duration:180,easing:"cubic-bezier(.23,1,.32,1)"});
      }
    }
    target.replaceChildren();
    const refresh=el("button",{type:"button",text:"查询",onClick:()=>query()});
    const headTitle = directActive()
      ? (directGateway.getInfo()?.siteMode === "private" ? "蟹蟹你" : "本机工作台")
      : (mode==="private" ? "蟹蟹你" : "沙盒演练");
    const head=el("div",{class:"receipt-title"},[
      el("b",{text:headTitle}),
      result!=="Run" ? el("span",{class:"receipt-summary",role:"status",
        text:result==="运行中" ? "已受理 · 运行中" : result==="待同步" ? "状态待同步" : result}) : null,
      receipt ? el("span",{text:"回执 · "+receipt.created.slice(11,16)}) : null,
      receipt ? el("span",{text:receipt.scanning?"扫描中":receipt.remaining==null || scanIssue?.()?"VA 剩余未知":"VA 剩余 "+receipt.remaining}) : null,
      refresh
    ]);
    target.append(head);
    if (notice) target.append(el("p",{role:"status",text:notice}));
    if (pairNotice) target.append(el("p",{role:"status",text:pairNotice}));
    if(receipt?.message && !(scanIssue?.() && receipt.message==="暂无待办")) {
      target.append(el("p",{class:"receipt-error",role:"status",text:receipt.message}));
    }
    if(mode==="sample" && receipt && !active() && !waiting()) {
      head.append(el("button",{type:"button",text:"重置样例",disabled:busy,onClick:async()=>{
        try {
          if(await request("reset-example",{id:receipt.id})) location.reload();
          else await query();
        } catch(e){error=e.message;paint();}
      }}));
    }
    if (missing && pending && !busy && retry) {
      const retryOriginal=el("button",{text:"重试原批次",onClick:()=>{
        if (pending && retry?.id===pending && missing) void send("start",retry);
      }});
      head.append(retryOriginal);
    }
    if (error) target.append(el("div",{class:"receipt-error",role:"status"},[
      error,(!directActive() && (mode==="private" || pagesGateway) && error.includes("授权")) ? el("button",{text:"授权",onClick:pair}) : null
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
          if (!busy && !lost && input.value.trim()) void send("reply",{id,item:item.id,revision:item.revision,answer:input.value});
        }},[input,el("button",{type:"submit",text:"回复并继续",disabled:busy || lost})]));
      }
      target.append(row);
    }
    if(focused) {
      const next=target.querySelector('[data-reply="'+focused+'"]');
      next?.focus({preventScroll:true});next?.setSelectionRange(offset,offset);
    }
    if (active() || pending || lost || waiting())
      timer=setTimeout(query,lost?5000:active()?1400:5000);
  }
  async function send(route,body) {
    if (busy) return;
    clearTimeout(timer);
    const recovering=lost || missing || Boolean(error);
    busy=true;error="";
    sending=route!=="receipt";
    if (sending) { missing=false;lost=false;notice=""; }
    const gen=generation, mounted=target;
    // Polling must not interrupt the mobile keyboard or an IME composition.
    if(route!=="receipt") paint();
    try {
      const data=await request(route,body);
      if(gen!==generation)return;
      if (route==="receipt" && pending && receipt?.id===pending && data && data.id!==pending) {
        throw new Error("回执批次不符");
      }
      if(route==="receipt" && target===mounted && !recovering && !lost && checked && data && JSON.stringify(data)===JSON.stringify(receipt)
         && !target.querySelector(".receipt-error, form button:disabled")) {
        busy=false;
        if (active() || waiting()) timer=setTimeout(query,active()?1400:5000);
        return;
      }
      if (data || !pending) {
        lost=false;missing=false;
        if (data && pending && data.id!==pending) {
          notice="已有其他批次在执行，本次未提交";
          noteAction=null;
        }
        const changed=(data?.completedKeys||[]).some(key=>!receipt?.completedKeys?.includes(key));
        const scanChanged=data && !data.sandbox && (data.id!==receipt?.id || data.scanning!==receipt?.scanning ||
          data.scanError!==receipt?.scanError || changed);
        receipt=data;checked=true;
        // Retain just the opaque ID across reloads, including while waiting
        // for an answer. Never switch a live batch to an unrelated latest one.
        const watch=(active() || waiting()) ? data.id : "";
        if (watch!==pending) remember(watch);
        if (data) retry=null;
        if (data && noteAction?.id===data.id && !watch) {
          if (data.items.length && data.items.every(i=>i.state==="done") && !/失败|未执行/.test(data.message)) {
            onNoteComplete?.(noteAction.text);
          }
          noteAction=null;
        }
        if(changed) onComplete(data.completedKeys);
        if(scanChanged || recovering || changed) onScan?.(data);
        if(route==="reply") drafts.delete(body.item);
      } else {
        missing=true;error="尚未查到原批次，正在查询原批次";
      }
    } catch(e) {
      if(gen!==generation)return;
      if(workspace && e.code==="pair_required" && ["start","reply"].includes(route)) {
        if(route==="start") remember("");
        pair(()=>{
          if(route==="start") {retry=body; remember(body.id);}
          void send(route,body);
        });
      }
      const wasLost=lost;
      lost=route==="receipt" || !e.definite;
      if(lost && !wasLost) onScan?.(null);
      if(e.definite && route==="start") {remember("");missing=false;retry=null;noteAction=null;}
      if(e.definite && route==="reply" && noteAction?.item===body.item) noteAction=null;
      error=lost ? (pending ? "状态待同步 · 正在查询原批次，未重发" : "暂时无法读取回执，状态待同步") : e.message;
    } finally {
      if (gen===generation && busy) {busy=false;sending=false;paint();}
    }
  }
  async function query() {
    if (!target?.isConnected || busy) return;
    return send("receipt",pending?{id:pending}:{});
  }
  async function run(preset,note,keys=[],submitNote=false) {
    if (busy || performance.now() - lastStart < 1000) return;
    // The Mac queue validates a single line. Keep line breaks in the draft.
    const text=note.trim().replace(/[\r\n\t]+/g," ");
    if (submitNote && !text) return;
    if (submitNote && waiting() && !active() && !lost && !missing) {
      const rows=receipt.items.filter(i=>i.state==="waiting");
      if (rows.length!==1 || text.length>180 || noteAction?.text===note) return;
      const item=rows[0];
      lastStart=performance.now();
      noteAction={id:receipt.id,item:item.id,text:note};
      return send("reply",{id:receipt.id,item:item.id,revision:item.revision,answer:text});
    }
    if(pending || lost || !checked) {
      await query();
      if(pending || lost || !checked || error) return;
    }
    if(active() || receipt?.items.some(i=>i.state==="waiting")) {paint();return;}
    if (scanIssue?.()) {
      if (!submitNote && scanIssue() !== "scanning") await retryScan?.();
      return;
    }
    if (performance.now() - lastStart < 1000) return;
    lastStart = performance.now();
    const id=crypto.randomUUID();
    receipt=null;
    remember(id);
    noteAction=submitNote ? {id,text:note} : null;
    retry={id,preset,keys,note:text};
    await send("start",retry);
  }
  function mount(root) {
    if (!directActive() && (!mode || (!token() && !(pagesGateway && ownerAccess())))) return;
    bindAccount();
    const mounted=el("section",{class:"receipt","aria-label":"Run 回执"});
    target=mounted;
    root.querySelector(".wb-scroll")?.prepend(target);
    if(receipt?.completedKeys?.length) onComplete(receipt.completedKeys);
    // Applying completed keys may synchronously replace the entire workbench.
    if (target!==mounted) return;
    paint();
    if (!busy) void query();
  }
  function reset() {
    lastStart=-Infinity;lost=false;sending=false;noteAction=null;notice="";
    generation++;pairNotice="";clearTimeout(timer);target=null;receipt=null;busy=false;checked=false;
    error="";device="";retry=null;missing=false;drafts.clear();pending="";storageKey="";ownerSession=null;grant="";
    document.querySelector("dialog.pairing")?.remove();
  }
  return {request,run,mount,reset,pair,query,bindAccount,syncNote,offline,
    issueAt:stamp=>lost ? "offline" : receiptScanIssue(receipt,stamp)};
}
