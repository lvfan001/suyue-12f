/* suyue-shell-v5.6.2 */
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

const RECEIPT_STATE_LABELS = {
  queued: "待执行",
  checking: "预检中",
  running: "处理中",
  waiting: "待确认",
  failed: "失败",
  done: "已完成",
  submitted: "已提交",
  verifying: "回读中",
  uncertain: "待核对",
};

function snapshotPendingCount(work) {
  if (!work || typeof work !== "object") return null;
  const hw = work.homeworks || {};
  const mk = work.mocks || {};
  const lists = [
    work.pendingFeedbacks,
    hw.toAssign,
    hw.toGrade,
    mk.toAssign,
    mk.toGrade,
    mk.toReport,
  ];
  if (!lists.every(Array.isArray)) return null;
  return lists.reduce((sum, rows) => sum + rows.length, 0);
}

function rawReceiptItem(item) {
  if (!item || typeof item !== "object") return item;
  if (!item.reconciled) return { ...item };
  const base = {
    ...item,
    state: item.originalState || item.state,
    message: item.originalMessage ?? item.message ?? "",
  };
  delete base.reconciled;
  delete base.reconciledEvidence;
  delete base.statusLabel;
  delete base.historyNote;
  delete base.currentNote;
  delete base.replacedHomeworkUid;
  delete base.originalState;
  delete base.originalMessage;
  return base;
}

// Strip technical IDs, readback flags, and internal tokens from expanded receipt copy
// while preserving the full original record separately in a collapsed raw disclosure.
export function sanitizeReceiptText(rawText) {
  let s = String(rawText || "").trim();
  if (!s) return "";
  // Remove parenthetical technical blocks containing UIDs, bizType, volUid, feedbackId, readback, etc.
  s = s.replace(/[（(][^）)]*(?:homeworkUid|volUid|feedbackId|lessonUid|mockUid|reportUid|bizType|readback|readOnlyIntact|stillInPre|correctStatus|feedbackType|error_log|\b\d{12,}\b)[^）)]*[）)]/gi, "");
  // Remove inline key=value technical markers
  s = s.replace(/\b(?:homeworkUid|volUid|feedbackId|lessonUid|mockUid|reportUid|bizType|readback(?:\.ok)?|readOnlyIntact|stillInPre|correctStatus|feedbackType|verify-hw)\s*[=:]?\s*[^\s，,。；;、）)]*/gi, "");
  // Remove internal phrases like "从 myVol 直选" or "服务端回读 ... 且" or "独立标签页已关闭"
  s = s.replace(/从\s*myVol\s*直选/gi, "选用");
  s = s.replace(/服务端回读\s*且/g, "已核验");
  s = s.replace(/服务端回读(?=\s*[，,。；;]|$)/g, "已核验");
  s = s.replace(/[，,、]\s*独立标签页已关闭/g, "");
  // Remove any remaining standalone 12+ digit IDs
  s = s.replace(/(?:反馈|作业|模考)?\s*\b\d{12,}\b/g, "");
  // Clean leftover punctuation artifacts
  s = s.replace(/[（(]\s*[）)]/g, "");
  s = s.replace(/[:：]\s*(?=[，,。；;]|$)/g, "");
  s = s.replace(/[，,、]{2,}/g, "，");
  s = s.replace(/([：:])\s*[，,、]/g, "$1");
  s = s.replace(/\s{2,}/g, " ");
  s = s.replace(/[，,、；;·\s]+$/g, "");
  return s.trim();
}

export function formatReceiptCopy(item) {
  const rawMsg = String(item?.message || "").trim();
  const cleanMsg = sanitizeReceiptText(rawMsg) || (item?.state === "done" ? "已完成并核验" : item?.state === "submitted" ? "已按 VA 同课次实查确证提交" : rawMsg);
  const rawCurrent = String(item?.currentNote || "").trim();
  const cleanCurrent = rawCurrent ? sanitizeReceiptText(rawCurrent) : "";
  const rawHistory = String(item?.historyNote || "").trim();
  const cleanHistory = rawHistory ? sanitizeReceiptText(rawHistory) : "";
  const rawLines = [];
  if (rawMsg && rawMsg !== cleanMsg) rawLines.push(`原回执：${rawMsg}`);
  if (item?.originalMessage && item.originalMessage !== rawMsg) {
    rawLines.push(`批次原始状态：${RECEIPT_STATE_LABELS[item.originalState] || item.originalState || ""} · ${item.originalMessage}`);
  }
  if (item?.reconciledEvidence?.feedbackIds?.length) {
    const ev = item.reconciledEvidence;
    const exText = (ev.examineStatuses || []).some(e => e === 0) ? "examineStatus=0（审核中）" : "已审核";
    rawLines.push(`VA 核验凭证：feedbackId=${ev.feedbackIds.join("、")}${ev.submittedAt ? ` · ${ev.submittedAt}` : ""} · ${exText}`);
  }
  if (item?.replacedHomeworkUid) {
    rawLines.push(`当前有效 homeworkUid=${item.replacedHomeworkUid}`);
  } else if (rawCurrent && rawCurrent !== cleanCurrent) {
    rawLines.push(rawCurrent);
  }
  return {
    message: cleanMsg,
    currentNote: cleanCurrent,
    historyNote: cleanHistory,
    rawLines,
  };
}

// Pure read-only reconciliation of a historical batch receipt against a verified live snapshot.
// Never mutates the receipt or queue, never guesses from same-day or remaining===0,
// and fails closed whenever scanIssue/offline/scanning/unknown state is present.
export function reconcileReceipt(rawReceipt, snapshot, scanIssue = null) {
  if (!rawReceipt || typeof rawReceipt !== "object") return rawReceipt;
  if (rawReceipt.sandbox || rawReceipt.scanning) return rawReceipt;
  const rawItems = Array.isArray(rawReceipt.items) ? rawReceipt.items.map(rawReceiptItem) : [];
  const rawFallback = rawItems.some((item, idx) => item.state !== rawReceipt.items?.[idx]?.state)
    ? { ...rawReceipt, items: rawItems }
    : rawReceipt;
  if (scanIssue || !snapshot || typeof snapshot !== "object") return rawFallback;
  const work = snapshot.workbench;
  const analytics = snapshot.analytics;
  if (!work || !analytics || work.scanError || !Array.isArray(work.pendingFeedbacks)) return rawFallback;
  const snapMs = Date.parse(snapshot.generatedAt);
  const createdMs = Date.parse(rawReceipt.created);
  if (!Number.isFinite(snapMs) || (Number.isFinite(createdMs) && snapMs < createdMs)) return rawFallback;
  if (rawReceipt.scanError && (!Number.isFinite(createdMs) || snapMs <= createdMs)) return rawFallback;

  const confirmedFb = new Map();
  for (const src of [analytics.feedbacks, work.completedFeedbacks]) {
    if (!Array.isArray(src)) continue;
    for (const row of src) {
      if (!row || row.status !== "已提交") continue;
      const suid = String(row.studentUid || "").trim();
      const luid = String(row.lessonUid || "").trim();
      const fid = String(row.feedbackId || "").trim();
      if (!suid || !luid || !fid) continue;
      const key = `${suid}\0${luid}`;
      const prev = confirmedFb.get(key);
      if (!prev || (!prev.submittedAt && row.submittedAt)) confirmedFb.set(key, row);
    }
  }

  const activeHwUids = new Set();
  const activeHwByPair = new Map();
  for (const h of analytics.homeworks || []) {
    if (!h || h.isOfflinePrivate) continue;
    const hwUid = String(h.homeworkUid || "").trim();
    if (!hwUid) continue;
    activeHwUids.add(hwUid);
    const suid = String(h.studentUid || "").trim();
    const luid = String(h.lessonUid || "").trim();
    if (suid && luid) {
      const key = `${suid}\0${luid}`;
      if (!activeHwByPair.has(key)) activeHwByPair.set(key, []);
      activeHwByPair.get(key).push(h);
    }
  }
  for (const h of work.homeworks?.published || []) {
    if (!h || h.isOfflinePrivate) continue;
    const hwUid = String(h.homeworkUid || "").trim();
    if (hwUid) activeHwUids.add(hwUid);
  }

  const fbStillPending = (luid, sids) => {
    const sidSet = new Set(sids);
    for (const p of work.pendingFeedbacks) {
      if (!p || String(p.lessonUid || "").trim() !== luid) continue;
      if (!Array.isArray(p.studentIds) || !p.studentIds.length) return true;
      if (p.studentIds.some(s => sidSet.has(String(s || "").trim()))) return true;
    }
    return false;
  };

  const createdHhmm = String(rawReceipt.created || "").slice(11, 16) || "原批次";
  const completedKeys = [...(rawReceipt.completedKeys || [])];
  const items = rawItems.map(item => {
    const cur = { ...item };
    const rawState = cur.state;
    const rawMsg = cur.message || "";
    const target = cur.target && typeof cur.target === "object" ? cur.target : null;
    const kind = target?.kind || "";
    const luid = String(target?.lessonUid || "").trim();
    const sids = Array.isArray(target?.studentIds)
      ? target.studentIds.map(s => String(s || "").trim()).filter(Boolean)
      : [];

    if ((typeof rawReceipt.batchLocked !== "boolean" || rawState === "failed" || cur.reconciled) &&
        kind === "fb" && ["uncertain", "waiting", "failed"].includes(rawState) && luid && sids.length) {
      if (!fbStillPending(luid, sids)) {
        const matched = sids.map(sid => confirmedFb.get(`${sid}\0${luid}`));
        if (matched.every(Boolean)) {
          const fids = [];
          const exStatuses = [];
          const subTimes = [];
          for (const m of matched) {
            const fid = String(m.feedbackId).trim();
            if (!fids.includes(fid)) fids.push(fid);
            exStatuses.push(m.examineStatus ?? null);
            const st = String(m.submittedAt || "").trim();
            if (st && !subTimes.includes(st)) subTimes.push(st);
          }
          const parts = [];
          if (subTimes.length) parts.push(subTimes[0].length >= 16 ? subTimes[0].slice(11, 16) : subTimes[0]);
          const inReview = exStatuses.some(ex => ex === 0);
          if (inReview) parts.push("审核中");
          const rawLabel = RECEIPT_STATE_LABELS[rawState] || rawState;
          delete cur.field;
          cur.state = "submitted";
          cur.statusLabel = inReview ? "已提交（审核中）" : "已提交";
          cur.reconciled = true;
          cur.originalState = rawState;
          cur.originalMessage = rawMsg;
          const summaryMeta = parts.length ? `（${parts.join(" · ")}）` : "";
          cur.message = `已按 VA 同课次实查确证提交${summaryMeta}`;
          cur.historyNote = `${createdHhmm} 原批次记录：${rawLabel} · ${rawMsg}（批次外提交，未重发）`;
          cur.reconciledEvidence = {
            feedbackIds: fids,
            examineStatuses: exStatuses,
            submittedAt: subTimes[0] || "",
          };
          if (target.key && !completedKeys.includes(target.key)) completedKeys.push(target.key);
        }
      }
    } else if (kind === "hwa" && rawState === "done" && luid && sids.length) {
      const mOld = /homeworkUid=(\d+)/.exec(String(rawMsg));
      const oldUid = mOld ? mOld[1] : "";
      if (oldUid && !activeHwUids.has(oldUid)) {
        const replSets = sids.map(sid =>
          (activeHwByPair.get(`${sid}\0${luid}`) || []).filter(r => String(r.homeworkUid || "") !== oldUid)
        );
        if (replSets.length && replSets.every(rs => rs.length > 0)) {
          let common = new Set(replSets[0].map(r => String(r.homeworkUid)));
          for (const rs of replSets.slice(1)) {
            const set = new Set(rs.map(r => String(r.homeworkUid)));
            common = new Set([...common].filter(u => set.has(u)));
          }
          const chosenUid = [...common].sort().at(-1) || "";
          if (chosenUid) {
            const chosenRow = replSets[0].find(r => String(r.homeworkUid) === chosenUid);
            const chosenName = String(chosenRow?.name || "").trim();
            cur.currentNote = chosenName
              ? `当前课次有效作业已更新为《${chosenName}》，作业入口已指向最新有效卷`
              : "当前课次有效作业已更新，作业入口已指向最新有效卷";
            cur.replacedHomeworkUid = chosenUid;
          }
        }
      }
    }
    return cur;
  });

  const liveRemaining = snapshotPendingCount(work);
  return {
    ...rawReceipt,
    items,
    completedKeys,
    ...(liveRemaining !== null ? { remaining: liveRemaining } : {}),
  };
}

// A receipt only hints at a change. The authenticated snapshot supplies grades.
// Decimal strings avoid rounding nanosecond versions to the same JS Number.
export function newerSnapshot(next, current) {
  if (!/^\d{1,20}$/.test(next || "")) return false;
  return !current || (next.length !== current.length ? next.length > current.length : next > current);
}

export function gradeWatcher({ enabled, version, probe, download, commit, review, status }) {
  let session = 0, timer, running = null, trailing = false, failures = 0;
  const reported = new Set();
  const lastNotice = new Map();
  const visible = () => enabled() && document.visibilityState !== "hidden" && navigator.onLine;
  function stop({ reset = false } = {}) {
    ++session;
    clearTimeout(timer);
    running = null;
    trailing = false;
    if (reset) {
      failures = 0;
      reported.clear();
      lastNotice.clear();
    }
  }
  async function sync(gen, probeResult) {
    const current = () => gen === session && visible();
    const info = probeResult ?? await probe();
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
    return info.issue || null;
  }
  function report(issue) {
    if (issue) {
      failures++;
      const category = issue === "not_logged_in" ? issue : "delayed";
      if (reported.has(category)) return;
      reported.add(category);
      const now = Date.now();
      if (now - (lastNotice.get(category) ?? -Infinity) < 300000) return;
      lastNotice.set(category, now);
    } else {
      failures = 0;
      reported.clear();
    }
    status(issue);
  }
  function trigger(probeResult) {
    if (!visible()) return;
    if (running) {
      trailing = true;
      return running;
    }
    clearTimeout(timer);
    const gen = session;
    running = sync(gen, probeResult).then(async issue => {
      if (session !== gen || !visible() || issue === undefined) return;
      report(issue);
      // Paper detail has its own readback and can lag the validated grade list.
      try { await review(); } catch { /* Retain the open paper and retry on the next read. */ }
    }).catch(() => {
      if (session === gen && visible()) report("sync_failed");
    }).finally(() => {
      if (gen !== session) return;
      running = null;
      const delay = trailing && !failures ? 100 : Math.min(60000, 3000 * 2 ** Math.min(failures, 5));
      trailing = false;
      if (visible()) timer = setTimeout(trigger, delay);
    });
    return running;
  }
  return { trigger, stop };
}

export function receiptRunState(view) {
  const waiting = Boolean(view?.items?.some(item => item.state === "waiting"));
  const active = Boolean(view?.scanning || view?.items?.some(item =>
    ["queued", "checking", "running", "verifying", "uncertain"].includes(item.state)));
  return { active, waiting, locked: view?.batchLocked ?? (active || waiting) };
}

export function receiptConflict(receipt, pending, route, requestedId) {
  if (!receipt || !pending || receipt.id === pending || requestedId !== pending ||
      (route !== "start" && route !== "receipt")) return "";
  return receiptRunState(receipt).locked
    ? "已有其他批次在执行，本次未提交"
    : "本次未提交，其他批次已结束";
}

export function receipts({el, token, onComplete, onNoteComplete, refreshSession, account, onExpired, ownerAccess, directGateway,
  onScan, scanIssue, retryScan, snapshot}) {
  let timer, target, error="", busy=false, generation=0, receipt=null, pending="", checked=false;
  let lastStart=-Infinity, lost=false, sending=false, noteAction=null, notice="";
  let device="", retry=null, missing=false;
  let storageKey="", ownerSession=null, grant="";
  let pairNotice="", lastRenderedView="", sessionBatchId="", wasWorking=false, doneResetTimer=null;
  const expandedBatches = new Set();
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
  const currentView=(src=receipt)=>reconcileReceipt(src, snapshot?.(), lost ? "offline" : scanIssue?.());
  const active=(v=currentView())=>receiptRunState(v).active;
  const waiting=(v=currentView())=>receiptRunState(v).waiting;
  const locked=(v=currentView())=>receiptRunState(v).locked;
  const stage=()=>target?.closest(".workbench-stage");
  function resultLabel(v=currentView()) {
    // A request can time out while the server is still working. Only the
    // authenticated batch receipt (or strict same-student/same-lesson VA confirmation)
    // can report a terminal task outcome.
    const items=v?.items || [];
    if (lost || missing || (pending && !v && !sending)) return "待同步";
    if (sending) return "提交中";
    if (items.some(i=>i.state==="uncertain")) return "待核对";
    if (active(v)) return "运行中";
    if (waiting(v)) return "待确认";
    if (error || items.some(i=>i.state==="failed") || /失败|未执行/.test(v?.message)) return "失败";
    if (items.length && items.every(i=>i.state==="done" || i.state==="submitted")) return "已完成";
    return v?.message==="暂无待办" && !scanIssue?.() ? "无待办" : "Run";
  }
  const isAttentionView=(v=currentView())=>Boolean(
    lost || missing || sending || error || notice || pairNotice ||
    active(v) || waiting(v) ||
    v?.items?.some(i=>i.state==="failed" || i.state==="uncertain") ||
    /失败|未执行/.test(v?.message || "") ||
    (sessionBatchId && v?.id===sessionBatchId)
  );
  function syncLiveStatus(v=currentView(), result=resultLabel(v)) {
    const pill=stage()?.querySelector(".wb-live-status");
    if (!pill) return;
    let text="", tone="ok";
    if (lost || missing) { text="状态待同步"; tone="warn"; }
    else if (sending) { text="正在提交"; tone="active"; }
    else if (result==="待核对") { text="本批待核对"; tone="warn"; }
    else if (result==="运行中") { text="本批运行中"; tone="active"; }
    else if (result==="待确认") { text="本批待确认"; tone="warn"; }
    else if (result==="失败") { text="本批失败"; tone="error"; }
    else if (scanIssue?.()) { text=scanIssue()==="scanning" ? "扫描中" : "扫描异常"; tone="warn"; }
    else if (v?.remaining!=null) {
      text="实时待办 "+v.remaining;
      tone=v.remaining>0 ? "warn" : "ok";
    } else return;
    pill.textContent=text;
    pill.dataset.tone=tone;
  }
  function syncNote(v=currentView()) {
    const root=stage();
    const input=root?.querySelector(".wb-note-input");
    const button=root?.querySelector(".wb-note-submit");
    if (!input || !button) return;
    const unanswered=v?.items.filter(i=>i.state==="waiting") || [];
    const reply=unanswered.length===1;
    const tooLong=reply && input.value.trim().length>180;
    const label=resultLabel(v);
    const unchanged=noteAction?.text===input.value && noteAction.id===v?.id;
    button.disabled=Boolean(!input.value.trim() || !checked || sending || lost || missing || (scanIssue?.() && !reply) ||
      (locked(v) && !reply) || active(v) || (pending && !reply) || unanswered.length>1 || (reply && (tooLong || unchanged)));
    button.textContent=reply ? "发送回复" : "附备注执行";
    button.title=reply ? "回复下方待确认任务并继续" : "附带备注并立即执行 Run";
    // Keep note status quiet when the action bar or receipt already surfaces the state.
    const hint=lost || missing ? "状态待同步，请勿重发" :
      sending ? "正在提交…" : notice || error ||
      (unanswered.length>1 ? "有多项待确认，请在下方逐项回复" :
       reply ? (tooLong ? "回复限 180 字" : "待确认 · " + unanswered[0].message) :
       !checked ? "正在查询回执…" :
       scanIssue?.() ? "请先重新扫描，重扫不会执行任务" :
       label==="失败" && receiptScanIssue(v) ? "已重新扫描，提交将启动新批次" : "");
    const statusEl=root.querySelector(".wb-note-status");
    if (statusEl) statusEl.textContent=hint;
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
    const view=currentView();
    if (checked && view && !lost && !missing) {
      const watch=locked(view) ? view.id : "";
      if (watch!==pending) remember(watch);
    }
    const attention=isAttentionView(view);
    const scroll=stage()?.querySelector(".wb-scroll");
    if (scroll && target.parentElement===scroll) {
      if (attention && scroll.firstElementChild!==target && typeof scroll.prepend==="function") scroll.prepend(target);
      else if (!attention && scroll.lastElementChild!==target && typeof scroll.append==="function") scroll.append(target);
    }
    target.className="receipt" + (attention ? " is-live-batch" : " is-history");
    lastRenderedView=JSON.stringify(view||null);
    const focus=document.activeElement;
    const focused=target.contains(focus) ? focus.dataset.reply : "";
    const offset=focused ? focus.selectionStart : 0;
    const button=stage()?.querySelector(".wb-run-btn");
    const result=resultLabel(view);
    syncLiveStatus(view, result);
    syncNote(view);
    const cmdBtn = stage()?.querySelector(".wb-cmd-btn");
    if (cmdBtn) cmdBtn.classList?.toggle?.("is-pulsing", Boolean(active(view) || sending));
    if (button) {
      const isWorkingNow = Boolean(active(view) || sending || scanIssue?.()==="scanning");
      button.disabled=Boolean(busy || pending || lost || locked(view) || scanIssue?.()==="scanning");
      const runTitle = directActive()
        ? (directGateway.getInfo()?.siteMode === "private" ? "蟹蟹你 · 运行" : "本机工作台 · 运行")
        : (mode==="private" ? "蟹蟹你 · 运行" : "沙盒演练");
      const retryOnly = scanIssue?.() && !active(view) && !waiting(view) && !lost && !pending;
      const action = retryOnly ? "重扫" : result==="失败" && receiptScanIssue(view) ? "Run" : result;
      const settled = action==="已完成" || action==="无待办" || action==="Run";
      const justFinished = wasWorking && !isWorkingNow && action==="已完成";
      wasWorking = isWorkingNow;

      const phase = isWorkingNow ? "working"
        : justFinished ? "done"
        : ["待同步","待核对","待确认"].includes(action) ? "warn"
        : (action==="失败" || Boolean(error)) ? "error"
        : "idle";
      const displayLabel = retryOnly ? "重扫"
        : phase==="working" ? ""
        : phase==="done" ? ""
        : phase==="error" ? "重试"
        : settled ? "运行"
        : action;

      button.title=retryOnly ? "只读扫描，不执行 Run" : lost ? "状态待同步，未自动重发" : error || runTitle;
      button.setAttribute("aria-label", retryOnly ? button.title : "运行 · " + (settled ? "就绪" : action));
      button.dataset.result = action;
      if (button.dataset.phase !== phase) {
        button.dataset.phase = phase;
        button.classList?.toggle?.("is-working", phase==="working");
        button.classList?.toggle?.("is-done", phase==="done");
        button.classList?.toggle?.("is-error", phase==="error");
        const label = button.querySelector(".wb-run-text");
        if (label) {
          label.textContent = displayLabel;
          if (!matchMedia?.("(prefers-reduced-motion: reduce)")?.matches && typeof label.animate === "function")
            label.animate([{opacity:.25},{opacity:1}], {duration:180,easing:"cubic-bezier(.23,1,.32,1)"});
        }
        if (phase === "done") {
          clearTimeout(doneResetTimer);
          doneResetTimer = setTimeout(() => {
            if (button.dataset.phase === "done") {
              button.dataset.phase = "idle";
              button.classList?.remove?.("is-done");
              const lbl = button.querySelector(".wb-run-text");
              if (lbl) lbl.textContent = "运行";
            }
          }, 1800);
        }
      } else {
        const label = button.querySelector(".wb-run-text");
        if (label && label.textContent !== displayLabel) label.textContent = displayLabel;
      }
    }
    target.replaceChildren();
    const refresh=el("button",{type:"button",class:"receipt-query-btn",text:"查询",onClick:e=>{
      e.preventDefault();
      e.stopPropagation();
      void query();
    }});
    const headTitle = !attention && view
      ? "上次"
      : directActive()
        ? (directGateway.getInfo()?.siteMode === "private" ? "本批 · 蟹蟹你" : "本批 · 工作台")
        : (mode==="private" ? "本批 · 蟹蟹你" : "沙盒演练");
    const summaryTone = result==="失败" ? "error"
      : ["待核对","待确认","待同步"].includes(result) ? "warn"
      : result==="运行中" || result==="提交中" ? "active" : "ok";
    const batchStamp = view ? (attention ? "回执 · " : "") + view.created.slice(11,16) : "";
    const itemCount = view?.items?.length || 0;
    const hasDetails = Boolean(notice || pairNotice || error || (view?.message && !(scanIssue?.() && view.message==="暂无待办")) || itemCount);
    const shouldOpen = attention || Boolean(view?.id && expandedBatches.has(view.id));

    const historyBtn = stage()?.querySelector(".wb-history-btn");
    if (historyBtn) {
      historyBtn.setAttribute("aria-expanded", String(shouldOpen));
      historyBtn.classList?.toggle?.("is-active", shouldOpen);
    }

    const headChildren = !attention && view
      ? [
          el("span", { class: "receipt-foot-left tabular", text: [
            batchStamp ? `上次 ${batchStamp}` : "上次批次",
            itemCount ? `${itemCount}项` : "",
          ].filter(Boolean).join(" · ") }),
          el("span", { class: "receipt-foot-right" }, [
            refresh,
            hasDetails ? el("span", { class: "receipt-foot-sep", text: "·", "aria-hidden": "true" }) : null,
            hasDetails ? el("span", { class: "receipt-foot-hist", text: "历史" }) : null,
            hasDetails ? el("span", { class: "receipt-chevron", "aria-hidden": "true" }) : null,
          ]),
        ]
      : [
          el("b",{text:headTitle}),
          result!=="Run" ? el("span",{class:"receipt-summary",role:"status","data-tone":summaryTone,
            text:result==="运行中" ? "已受理 · 运行中" : result==="待同步" ? "状态待同步" : result}) : null,
          batchStamp ? el("span",{class:"receipt-stamp tabular",text:batchStamp}) : null,
          refresh,
          hasDetails ? el("span",{class:"receipt-chevron","aria-hidden":"true"}) : null,
        ];
    if(mode==="sample" && view && !active(view) && !waiting(view)) {
      headChildren.push(el("button",{type:"button",text:"重置样例",disabled:busy,onClick:async e=>{
        e.preventDefault();e.stopPropagation();
        try {
          if(await request("reset-example",{id:view.id})) location.reload();
          else await query();
        } catch(err){error=err.message;paint();}
      }}));
    }
    if (missing && pending && !busy && retry) {
      headChildren.push(el("button",{type:"button",text:"重试原批次",onClick:e=>{
        e.preventDefault();e.stopPropagation();
        if (pending && retry?.id===pending && missing) void send("start",retry);
      }}));
    }

    const bodyNodes = [];
    if (notice) bodyNodes.push(el("p",{role:"status",text:notice}));
    if (pairNotice) bodyNodes.push(el("p",{role:"status",text:pairNotice}));
    if(view?.message && !(scanIssue?.() && view.message==="暂无待办")) {
      bodyNodes.push(el("p",{class:"receipt-error",role:"status",text:view.message}));
    }
    if (error) bodyNodes.push(el("div",{class:"receipt-error",role:"status"},[
      error,(!directActive() && (mode==="private" || pagesGateway) && error.includes("授权")) ? el("button",{text:"授权",onClick:pair}) : null
    ]));
    for (const item of view?.items||[]) {
      const state=item.statusLabel || RECEIPT_STATE_LABELS[item.state];
      const copy=formatReceiptCopy(item);
      const rawDisclosure = copy.rawLines.length ? el("details",{class:"receipt-raw"},[
        el("summary",{text:"原始记录"}),
        el("div",{class:"receipt-raw-body"}, copy.rawLines.map(line => el("p",{text:line}))),
      ]) : null;
      const row=el("div",{class:"receipt-item","data-status":item.state},[
        el("div",{class:"receipt-line"},[el("b",{text:item.student}),el("span",{text:item.title}),el("strong",{text:state})]),
        el("p",{text:copy.message}),
        copy.currentNote ? el("p",{class:"receipt-current",text:copy.currentNote}) : null,
        copy.historyNote ? el("p",{class:"receipt-history",text:copy.historyNote}) : null,
        rawDisclosure,
      ]);
      if (item.state==="waiting") {
        const input=el("input",{type:"text","data-reply":item.id,"aria-label":"回复 "+item.student,
          autocomplete:"off",placeholder:item.field==="chapters"?"章节范围":"输入回复",required:true,
          maxlength:180,value:drafts.get(item.id)||"",onInput:e=>drafts.set(item.id,e.target.value)});
        const id=view.id;
        row.append(el("form",{onSubmit:e=>{
          e.preventDefault();
          if (!busy && !lost && input.value.trim()) void send("reply",{id,item:item.id,revision:item.revision,answer:input.value});
        }},[input,el("button",{type:"submit",text:"回复并继续",disabled:busy || lost})]));
      }
      bodyNodes.push(row);
    }

    if (hasDetails) {
      const details=el("details",{
        class:"receipt-box",
        open:shouldOpen,
        onToggle:e=>{
          const hBtn = stage()?.querySelector(".wb-history-btn");
          if (hBtn) {
            hBtn.setAttribute("aria-expanded", String(e.currentTarget.open));
            hBtn.classList?.toggle?.("is-active", e.currentTarget.open);
          }
          if (!view?.id) return;
          if (e.currentTarget.open) expandedBatches.add(view.id);
          else expandedBatches.delete(view.id);
        },
      },[
        el("summary",{class:"receipt-title"}, headChildren),
        el("div",{class:"receipt-body"}, bodyNodes),
      ]);
      target.append(details);
    } else {
      target.append(el("div",{class:"receipt-title"}, headChildren));
    }
    if(focused) {
      const next=target.querySelector('[data-reply="'+focused+'"]');
      next?.focus({preventScroll:true});next?.setSelectionRange(offset,offset);
    }
    if (locked(view) || pending || lost)
      timer=setTimeout(query,lost?5000:active(view)?1400:5000);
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
      const nextView=currentView(data);
      if(route==="receipt" && target===mounted && !recovering && !lost && checked && data && JSON.stringify(data)===JSON.stringify(receipt)
         && JSON.stringify(nextView||null)===lastRenderedView
         && !target.querySelector(".receipt-error, form button:disabled")) {
        busy=false;
        if (locked(nextView)) timer=setTimeout(query,active(nextView)?1400:5000);
        return;
      }
      if (data || !pending) {
        lost=false;missing=false;
        const conflict=receiptConflict(data, pending, route, body.id);
        if (conflict) {
          notice=conflict;
          noteAction=null;
        }
        const prevView=currentView();
        const changed=(nextView?.completedKeys||[]).some(key=>!prevView?.completedKeys?.includes(key));
        const scanChanged=data && !data.sandbox && (data.id!==receipt?.id || data.scanning!==receipt?.scanning ||
          data.scanError!==receipt?.scanError || changed);
        if (notice === "已有其他批次在执行，本次未提交" && data && !locked(nextView))
          notice="本次未提交，其他批次已结束";
        receipt=data;checked=true;
        if (sending && data?.id) sessionBatchId=data.id;
        // Retain just the opaque ID across reloads, including while waiting
        // for an answer. Never switch a live batch to an unrelated latest one.
        const viewNow=currentView();
        const watch=locked(viewNow) ? viewNow.id : "";
        if (watch!==pending) remember(watch);
        if (data) retry=null;
        if (viewNow && noteAction?.id===viewNow.id && !watch) {
          if (viewNow.items.length && viewNow.items.every(i=>i.state==="done" || i.state==="submitted") && !/失败|未执行/.test(viewNow.message)) {
            onNoteComplete?.(noteAction.text);
          }
          noteAction=null;
        }
        if(changed) onComplete(nextView.completedKeys);
        if(scanChanged || recovering || changed) onScan?.(viewNow);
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
    const viewNow=currentView();
    if (submitNote && waiting(viewNow) && !active(viewNow) && !lost && !missing) {
      const rows=viewNow.items.filter(i=>i.state==="waiting");
      if (rows.length!==1 || text.length>180 || noteAction?.text===note) return;
      const item=rows[0];
      lastStart=performance.now();
      noteAction={id:viewNow.id,item:item.id,text:note};
      return send("reply",{id:viewNow.id,item:item.id,revision:item.revision,answer:text});
    }
    if(pending || lost || !checked) {
      await query();
      if(pending || lost || !checked || error) return;
    }
    const latestView=currentView();
    if(locked(latestView)) {paint();return;}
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
    const mountedView=currentView();
    const scrollBox=root.querySelector(".wb-scroll");
    if (scrollBox) {
      if (isAttentionView(mountedView) || typeof scrollBox.append !== "function") scrollBox.prepend(target);
      else scrollBox.append(target);
    }
    if(mountedView?.completedKeys?.length) onComplete(mountedView.completedKeys);
    // Applying completed keys may synchronously replace the entire workbench.
    if (target!==mounted) return;
    paint();
    if (!busy) void query();
  }
  function reset() {
    lastStart=-Infinity;lost=false;sending=false;noteAction=null;notice="";lastRenderedView="";sessionBatchId="";expandedBatches.clear();
    generation++;pairNotice="";clearTimeout(timer);target=null;receipt=null;busy=false;checked=false;
    error="";device="";retry=null;missing=false;drafts.clear();pending="";storageKey="";ownerSession=null;grant="";
    document.querySelector("dialog.pairing")?.remove();
  }
  return {request,run,mount,reset,pair,query,bindAccount,syncNote,offline,
    issueAt:stamp=>lost ? "offline" : receiptScanIssue(receipt,stamp)};
}
