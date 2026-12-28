/* suyue-shell-v4.0.0 */
const SCENERY = '<div class="art" aria-hidden="true"><i class="tc"></i><i class="tl"></i><i class="tr"></i><i class="sl"></i><i class="sr"></i><i class="tu"></i><svg class="dust" viewBox="0 0 600 240" preserveAspectRatio="none"><g fill="#cdfae9"><circle cx="0" cy="0" r="0.0" opacity="0.13"/><circle cx="484.21" cy="124.21300000000002" r="1.2" opacity="0.32"/><circle cx="371.41999999999996" cy="38.426000000000045" r="1.0" opacity="0.51"/><circle cx="258.6299999999999" cy="162.63900000000012" r="0.8" opacity="0.27"/><circle cx="145.83999999999992" cy="76.85200000000009" r="0.6" opacity="0.46"/><circle cx="33.04999999999973" cy="201.06500000000005" r="0.4" opacity="0.22"/><circle cx="517.2599999999998" cy="115.27800000000025" r="0.1" opacity="0.41"/><circle cx="404.4699999999998" cy="29.490999999999985" r="1.3" opacity="0.17"/><circle cx="291.67999999999984" cy="153.70400000000018" r="1.1" opacity="0.36"/><circle cx="178.88999999999942" cy="67.91700000000037" r="0.9" opacity="0.55"/><circle cx="66.09999999999945" cy="192.1300000000001" r="0.7" opacity="0.31"/><circle cx="550.3099999999995" cy="106.3430000000003" r="0.5" opacity="0.50"/><circle cx="437.5199999999995" cy="20.556000000000495" r="0.3" opacity="0.26"/><circle cx="324.72999999999956" cy="144.76900000000023" r="0.1" opacity="0.45"/><circle cx="211.9399999999996" cy="58.98199999999997" r="1.3" opacity="0.21"/><circle cx="99.14999999999964" cy="183.19500000000062" r="1.1" opacity="0.40"/><circle cx="583.3599999999997" cy="97.40800000000036" r="0.8" opacity="0.16"/><circle cx="470.5699999999997" cy="11.621000000000095" r="0.6" opacity="0.35"/><circle cx="357.77999999999884" cy="135.83400000000074" r="0.4" opacity="0.54"/><circle cx="244.98999999999978" cy="50.04700000000048" r="0.2" opacity="0.30"/><circle cx="132.1999999999989" cy="174.26000000000022" r="0.0" opacity="0.49"/><circle cx="19.409999999999854" cy="88.47300000000087" r="1.2" opacity="0.25"/><circle cx="503.619999999999" cy="2.686000000000604" r="1.0" opacity="0.44"/><circle cx="390.8299999999999" cy="126.89900000000034" r="0.8" opacity="0.20"/><circle cx="278.03999999999905" cy="41.11200000000099" r="0.6" opacity="0.39"/><circle cx="165.25" cy="165.32500000000073" r="0.4" opacity="0.15"/><circle cx="52.45999999999913" cy="79.53800000000047" r="0.1" opacity="0.34"/><circle cx="536.6700000000001" cy="203.7510000000002" r="1.3" opacity="0.53"/><circle cx="423.8799999999992" cy="117.96399999999994" r="1.1" opacity="0.29"/><circle cx="311.09000000000015" cy="32.1770000000015" r="0.9" opacity="0.48"/><circle cx="198.29999999999927" cy="156.39000000000124" r="0.7" opacity="0.24"/><circle cx="85.51000000000022" cy="70.60300000000097" r="0.5" opacity="0.43"/><circle cx="569.7199999999993" cy="194.8160000000007" r="0.3" opacity="0.19"/><circle cx="456.9299999999985" cy="109.02900000000045" r="0.1" opacity="0.38"/><circle cx="344.1399999999994" cy="23.24200000000019" r="1.3" opacity="0.14"/><circle cx="231.34999999999854" cy="147.45499999999993" r="1.1" opacity="0.33"/><circle cx="118.55999999999767" cy="61.668000000001484" r="0.8" opacity="0.52"/><circle cx="5.770000000000437" cy="185.88100000000122" r="0.6" opacity="0.28"/><circle cx="489.97999999999956" cy="100.09400000000096" r="0.4" opacity="0.47"/><circle cx="377.1899999999987" cy="14.307000000000698" r="0.2" opacity="0.23"/><circle cx="264.3999999999978" cy="138.52000000000044" r="0.0" opacity="0.42"/><circle cx="151.61000000000058" cy="52.733000000000175" r="1.2" opacity="0.18"/><circle cx="38.81999999999971" cy="176.94600000000173" r="1.0" opacity="0.37"/><circle cx="523.0299999999988" cy="91.15900000000147" r="0.8" opacity="0.13"/><circle cx="410.23999999999796" cy="5.372000000001208" r="0.6" opacity="0.32"/><circle cx="297.4500000000007" cy="129.58500000000095" r="0.4" opacity="0.51"/><circle cx="184.65999999999985" cy="43.798000000000684" r="0.1" opacity="0.27"/><circle cx="71.86999999999898" cy="168.01100000000042" r="1.3" opacity="0.46"/><circle cx="556.0799999999981" cy="82.22400000000198" r="1.1" opacity="0.22"/><circle cx="443.28999999999724" cy="206.43700000000172" r="0.9" opacity="0.41"/><circle cx="330.5" cy="120.65000000000146" r="0.7" opacity="0.17"/><circle cx="217.70999999999913" cy="34.86300000000119" r="0.5" opacity="0.36"/><circle cx="104.91999999999825" cy="159.07600000000093" r="0.3" opacity="0.55"/><circle cx="589.1299999999974" cy="73.28900000000067" r="0.1" opacity="0.31"/><circle cx="476.34000000000015" cy="197.5020000000004" r="1.3" opacity="0.50"/></g></svg></div><div class="seascape" aria-hidden="true"></div>';

const themeKey = "suyue-theme-v4";
export function setTheme(value) {
  const choice = value === "sea" ? "sea" : "green";
  document.documentElement.dataset.theme = choice;
  document.querySelector("meta[name=theme-color]").content = choice === "sea" ? "#fffdf8" : "#081a17";
  for (const button of document.querySelectorAll("[data-choice]")) {
    button.setAttribute("aria-pressed", String(button.dataset.choice === choice));
  }
  try { localStorage.setItem(themeKey, choice); } catch {}
}
try { setTheme(localStorage.getItem(themeKey)); } catch { setTheme("green"); }
window.addEventListener("storage", e => {
  if (e.key === themeKey && e.newValue !== document.documentElement.dataset.theme) setTheme(e.newValue);
});

export function landscape() {
  const layer = document.createElement("div");
  layer.className = "landscape";
  layer.innerHTML = SCENERY; // Trusted, static artwork from the approved visual reference.
  return layer;
}

function vector(cls, path, viewBox = "0 0 24 24") {
  const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  node.setAttribute("viewBox", viewBox);
  node.setAttribute("class", cls);
  node.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(node.namespaceURI, "path");
  line.setAttribute("d", path);
  node.append(line);
  return node;
}
const arrow = () => vector("arrow", "m9 6 6 6-6 6");
function trend(rows) {
  const points = rows.map(r => r.acc).filter(Number.isFinite).slice(0,12).reverse();
  if (points.length < 2) return document.createElement("span");
  const min = Math.min(...points), range = Math.max(15, Math.max(...points)-min);
  const y = p => 25-(p-min)/range*20;
  const path = points.map((p, i) => (i ? "L" : "M") + (3+83*i/(points.length-1)) + " " + y(p)).join(" ");
  const svg = vector("spark"+(rows[0]?.mockUid ? " gold" : ""), path, "0 0 91 30");
  const dot = document.createElementNS(svg.namespaceURI, "circle");
  for (const [k,v] of Object.entries({cx:86,cy:y(points.at(-1)),r:2,fill:"currentColor"})) dot.setAttribute(k,v);
  svg.append(dot);
  return svg;
}
function scored(row) {
  if (!row || row.submitted === false || row.graded === false || !Number.isFinite(row.score)) return false;
  return true;
}
function status(row) {
  if (!row) return "暂无记录";
  if (row.formal === false) return "资料";
  if (row.submitted === false || row.reportStatus === "未提交") return "未交";
  return "待批改";
}
const dateTag = date => date?.slice(5,10).replace("-", "/") || "—";

export function createStudio({el, request, download, setup, lock, mode}) {
  const btn = (text, onClick, attrs={}) => el("button", {type:"button", text, onClick, ...attrs});
  const label = (cls, text) => el("span", {class:cls,text});
  const header = title => el("header", {class:"v-heading"}, [
    el("small",{text:"苏悦 12F"}),el("h1",{class:"v-title",text:title})
  ]);
  const inputSearch = placeholder => {
    const input = el("input", {type:"search", placeholder, "aria-label":placeholder, autocomplete:"off"});
    const wrap = el("label", {class:"search"}, [vector("mag","M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M16 16l5 5"),input]);
    return {input,wrap};
  };
  const memory = {byPaper:false, query:"", expanded:new Set(), top:0};
  let dialog = null;
  function settings(root) {
    const choices = [["green","绿矾"],["sea","汐光"]].map(([value,title]) => {
      const sample = el("span",{class:"sample "+(value === "green" ? "dark" : "seascape")});
      if (value === "green") sample.append(landscape().firstChild);
      return el("button",{type:"button","data-choice":value,
        "aria-pressed":String(document.documentElement.dataset.theme === value),onClick:()=> setTheme(value)},[
        sample,el("strong",{},[title,vector("tick","m4 13 5 5L20 6")])
      ]);
    });
    const panel = el("section",{class:"studio settings"},[
      header("设置"),el("h2",{text:"外观"}),el("div",{class:"themegrid"},choices),
      el("div",{class:"settings-line"},[
        label("",mode === "private" ? "私网设备" : mode === "local" ? "本机只读 · Run 沙盒" : mode === "sample" ? "样例 · Run 沙盒" : "工作台与数据源"),
        btn(mode === "private" ? "设备授权" : "数据源",setup)
      ]),
      el("div",{class:"settings-line"},[label("","苏悦 12F · v4.0.0"),btn("锁定",lock)])
    ]);
    root.replaceChildren(landscape(), panel);
  }
  function library(root, dataset, schedule, today, tabs) {
    const seg = el("div",{class:"seg"});
    const list = el("div",{class:"people"});
    const {input,wrap} = inputSearch("搜索学生或试卷");
    input.placeholder = "搜索";
    input.value = memory.query;
    const roster = [...(dataset?.roster || [])];
    const times = new Map();
    for (const lesson of schedule.lessons) {
      if (lesson.date !== today) continue;
      for (const id of lesson.studentIds) {
        const name = schedule.students.find(s=>s.id===id)?.name;
        if (!times.has(id) || times.get(id)>lesson.startTime) times.set(id, lesson.startTime);
        if (name && (!times.has(name) || times.get(name)>lesson.startTime)) times.set(name, lesson.startTime);
        if (name && !roster.some(s=>s.studentUid===id || s.name===name)) roster.push({studentUid:id, name});
      }
    }
    const rows = [...(dataset?.homeworks||[]),...(dataset?.mocks||[])]
      .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
    function render() {
      const paper = memory.byPaper;
      const query = memory.query.toLowerCase().trim();
      const groups = new Map();
      for (const row of rows) {
        if (query && ![row.student,row.name].some(x=>String(x).toLowerCase().includes(query))) continue;
        const key = paper ? (row.mockUid ? "m:" : "h:") + row.name : "s:" + (row.studentUid || row.student);
        if (!groups.has(key)) groups.set(key, {key,rows:[]});
        groups.get(key).rows.push(row);
      }
      if (!paper) {
        for (const s of roster) {
          if (query && !s.name.toLowerCase().includes(query)) continue;
          if (!rows.some(r=>r.student===s.name)) {
            const key="s:"+(s.studentUid || s.name);
            groups.set(key,{key,rows:[],student:s});
          }
        }
      }
      const ordered = [...groups.values()].map(g=>{
        const row = g.rows[0] || {};
        const student = g.student || roster.find(s=>s.studentUid && s.studentUid===row.studentUid) || roster.find(s=>s.name===row.student);
        const time = !paper && (times.get(row.studentUid || student?.studentUid) || times.get(row.student || student?.name));
        return {...g,row,student,time};
      });
      ordered.sort((a,b)=>(a.time||"99").localeCompare(b.time||"99") ||
        String(b.row.date || b.student?.lastLesson || "").localeCompare(a.row.date || a.student?.lastLesson || ""));
      list.className = paper ? "exams" : "people";
      list.replaceChildren();
      for (const [i,g] of ordered.entries()) {
        const {row:r,student:s,time,key} = g;
        const sub = paper ? [s?.system,r.mockUid ? "模考" : "作业"] : [s?.system,r.name];
        const score = paper ? el("span",{class:"score"},[
          String(g.rows.filter(t=>t.submitted ?? scored(t)).length),el("small",{text:" / "+g.rows.length+" 已交"})]) :
          scored(r) ? el("span",{class:"score"},[String(r.score),el("small",{text:" / "+(r.total ?? "—")})]) :
          label("score warm",status(g.rows[0]));
        const summary = el("summary",{},[
          el("time",{class:time ? "today" : "",text:time||dateTag(r.date||s?.lastLesson)}),
          el("span",{class:"name"},[el("b",{text:paper ? r.name||"未命名" : r.student||s?.name}),
            el("small",{text:sub.filter(Boolean).join(" · ")})]),
          paper ? null : trend(g.rows),score,arrow()
        ]);
        const details = el("details",{class:!time && ordered[i-1]?.time ? "split" : "",
          open:memory.expanded.has(key)},[summary]);
        function addRows() {
          if (details.children.length>1) return;
          for (const item of g.rows) {
            details.append(el("button",{class:"record",type:"button",onClick:()=>review(item)},[
              el("time",{text:dateTag(item.date)}),
              label("",paper ? item.student : (item.mockUid ? "模考" : "作业")+" · "+(item.name||"未命名")),
              label("",scored(item) ? item.score+" / "+(item.total??"—") : status(item))
            ]));
          }
          if (!g.rows.length) details.append(label("no-record","暂无记录"));
        }
        if (details.open) addRows();
        details.addEventListener("toggle",()=>{
          if (!details.isConnected) return;
          if (details.open) { memory.expanded.add(key); addRows(); } else memory.expanded.delete(key);
        });
        list.append(details);
      }
      if (!ordered.length) list.append(el("div",{class:"empty",text:query ? "没有匹配的记录" : "暂无作业"}));
      seg.replaceChildren(...["学生","试卷"].map((title,i)=>btn(title,()=>{
        memory.byPaper=Boolean(i);render();
      },{"aria-pressed":String(paper===Boolean(i))})));
    }
    input.addEventListener("input",()=>{memory.query=input.value;render();});
    root.replaceChildren(landscape(),tabs,el("section",{class:"studio library"},[
      el("div",{class:"tools"},[seg,wrap]),list
    ]));
    render();
    root.scrollTop=memory.top;
    root.onscroll=()=>{if(!root.hidden)memory.top=root.scrollTop;};
  }

  function close() {
    if (dialog) { dialog.close(); dialog.remove(); dialog=null; }
  }
  async function review(row) {
    close();
    const kind = row.mockUid ? "mock" : "homework";
    const modal = el("dialog",{class:"lecture studio","aria-label":"讲评"});
    dialog=modal;
    const canvas = el("div",{class:"v-canvas"});
    const heading = el("div",{class:"lecture-top"},[
      btn("‹  返回",close,{class:"back"}),
      el("div",{class:"name"},[el("b",{text:row.name||"讲评"}),el("small",{text:[row.student,row.date].filter(Boolean).join(" · ")})]),
      btn("投屏",e=>{
        const active = modal.classList.toggle("projecting");
        e.currentTarget.textContent = active ? "退出投屏" : "投屏";
        e.currentTarget.setAttribute("aria-pressed",String(active));
      },{class:"project","aria-pressed":"false"})
    ]);
    const score = label("result",scored(row) ? row.score+" / "+(row.total??"—") : status(row));
    const num = label("quantity","读取中…");
    const intro = el("div",{class:"distribution"},[score,num]);
    canvas.append(heading,intro);
    modal.append(landscape(),canvas);
    document.getElementById("app").append(modal);
    modal.addEventListener("cancel",e=>{e.preventDefault();close();});
    modal.showModal();
    const fallback = message => {
      num.textContent="";
      canvas.append(el("div",{class:"no-questions"},[
        label("",message),row.remark ? el("p",{text:row.remark}) : null,
        row.isOfflinePrivate ? null : btn("重试",()=>review(row)),
        row.isOfflinePrivate || !download ? null : btn("下载原卷",()=>download({source:kind,kind:"qp",item:row}).catch(()=>{}))
      ]));
    };
    if (row.isOfflinePrivate || String(row.mockUid || row.homeworkUid).startsWith("offline_")) {
      fallback("本地记录");return;
    }
    let data;
    try {
      data = await request("paper",{kind,student:row.studentUid,paper:row.mockUid||row.homeworkUid});
    } catch (error) {
      if (dialog===modal) fallback(error.message);
      return;
    }
    if (dialog!==modal) return;
    if (!data.questions.length) { fallback("暂无逐题数据");return; }
    const {questions,pages} = data;
    score.textContent = !data.submitted ? "未交" : !data.graded ? "待批改" :
      (data.score??row.score??"—")+" / "+(data.total??row.total??"—");
    num.textContent = data.count+" 道大题 · "+questions.length+" 个小问";
    let current = questions[0], lost=false, page=current.page??0, zoom=1, side=0;
    const strip = el("div",{class:"question-strip"});
    const bodies = el("div",{class:"lecture-bodies"});
    const chooser = el("div",{class:"seg mobile-sides"});
    const {input,wrap} = inputSearch("题号、来源卷、知识点");
    const filter = btn("失分题",()=>{lost=!lost; drawStrip();},{"aria-pressed":"false",class:"lost"});
    const controls = el("div",{class:"question-tools"},[filter,wrap]);
    const source = el("div",{class:"question-meta"});
    const answer = el("details",{class:"answer-key"});
    canvas.append(controls,strip,source,chooser,bodies,answer);
    input.addEventListener("input",drawStrip);
    function content(list, empty="") {
      if (!list.length) return empty ? [label("no-record",empty)] : [];
      return list.map(block => block.image ? el("img",{src:block.image,referrerpolicy:"no-referrer",
        alt:"试题图片",onError:e=>{e.target.alt="图片加载失败";}}) : el("p",{text:block.text}));
    }
    function showSide(i) {
      side=i;
      bodies.dataset.side=String(i);
      chooser.replaceChildren(...["原题","学生作答"].map((t,n)=>btn(t,()=>showSide(n),{"aria-pressed":String(i===n)})));
    }
    function drawBodies() {
      const q = current;
      source.replaceChildren(label("number",q.label),label("",[q.source,...q.tags].filter(Boolean).join(" · ")));
      const original = el("section",{class:"pane original"},[el("h3",{text:"原题"}),
        el("div",{class:"paper-sheet"},content(q.stem,"暂无题干"))]);
      const response = el("section",{class:"pane response"},[el("h3",{text:"学生作答"})]);
      const note = label("page-note",q.page==null ? "手动翻页" : "已定位");
      if (q.student.length || !pages.length) {
        response.append(el("div",{class:"paper-sheet"},content(q.student,data.submitted ? "暂无作答内容" : "未交")));
      }
      if (pages.length) {
        const viewer = el("div",{class:"page-window"});
        const image = el("img",{alt:"手写答卷",referrerpolicy:"no-referrer"});
        const index = label("",""),scale=label("","");
        const prev=btn("‹",()=>flip(page-1),{"aria-label":"上一页"});
        const next=btn("›",()=>flip(page+1),{"aria-label":"下一页"});
        function resize(n) {
          zoom=Math.min(4,Math.max(0.5,n));
          image.style.width=zoom*100+"%";scale.textContent=Math.round(zoom*100)+"%";
        }
        function flip(n) {
          page=Math.max(0,Math.min(n,pages.length-1));
          image.src=pages[page];
          viewer.scrollTo(0,0);
          prev.disabled=page===0;next.disabled=page===pages.length-1;
          index.textContent=(page+1)+" / "+pages.length;
          note.textContent=q.page===page ? "已定位" : "手动翻页";
        }
        viewer.append(image);
        response.append(el("div",{class:"page-tools"},[note,prev,index,next,
          btn("−",()=>resize(zoom-.25),{"aria-label":"缩小"}),scale,btn("+",()=>resize(zoom+.25),{"aria-label":"放大"})]),viewer);
        flip(page);resize(zoom);
      }
      if (q.remark) response.append(el("p",{class:"remark",text:q.remark}));
      bodies.replaceChildren(original,response);
      answer.open=false;
      answer.replaceChildren(el("summary",{text:"标答"}),el("div",{class:"paper-sheet"},content(q.solution,"暂无标答")));
      showSide(side);
    }
    function drawStrip() {
      const term=input.value.trim().toLowerCase();
      const miss=q=>q.earned!=null && q.max!=null && q.earned<q.max;
      const visible=questions.filter(q=>(!lost || miss(q)) &&
        [q.label,q.label.replace(/[()]/g,""),q.source,...q.tags].some(v=>String(v).toLowerCase().includes(term)));
      filter.setAttribute("aria-pressed",String(lost));
      strip.replaceChildren();
      for (const node of [source,chooser,bodies,answer]) node.hidden=!visible.length;
      if (!visible.length) {strip.append(label("no-record","没有匹配的小问"));return;}
      if (!visible.includes(current)) current=visible[0];
      for (const q of visible) {
        strip.append(el("button",{class:miss(q)?"miss":"",type:"button","aria-pressed":String(q===current),
          onClick:()=>{current=q;drawStrip();}},[
          el("b",{text:q.label}),el("small",{text:(q.earned??"—")+"/"+(q.max??"—")})
        ]));
      }
      if (current.page!=null) page=current.page;
      drawBodies();
    }
    drawStrip();
  }
  return {settings,library,review,clear:()=>{
    close();memory.expanded.clear();memory.query="";memory.top=0;memory.byPaper=false;
  }};
}
