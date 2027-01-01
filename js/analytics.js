/* suyue-shell-v5.3.2 */
// Student learning analytics view: unified Quiet-Luxury Warm-Paper / Pine / Slate
// editorial format compatible with encrypted snapshots, local 127.0.0.1 bridge,
// raw full_student_data.json, existing dashboard HTML exports, and built-in AI prompt import.

export const ANALYTICS_JSON_EXAMPLE = {
  updatedAt: "2026-12-25 18:00",
  sourceLabel: "AI 整理导入",
  roster: [
    {
      name: "张明",
      classType: "1v1",
      system: "CAIE A-Level",
      school: "示例国际高中",
      lessons: 12,
      hwAssigned: 10,
      hwSubmitted: 9,
      subRate: 90.0,
      avgAcc: 84.5,
      lastAcc: 88.0,
      mockCount: 2,
      mockAvg: 82.0,
      pendingFb: 0,
      lastLesson: "2026-12-24",
    },
  ],
  homeworks: [
    {
      date: "2026-12-24",
      student: "张明",
      classType: "1v1",
      name: "Ch15 卤代烃机理专项",
      formal: true,
      score: 44,
      total: 50,
      acc: 88.0,
      submitted: true,
      graded: true,
      remark: "亲核取代步骤规范，注意标注反应条件。",
    },
  ],
  mocks: [
    {
      date: "2026-12-20",
      student: "张明",
      name: "AS 有机阶段模考",
      examHour: 75,
      score: 41,
      total: 50,
      acc: 82.0,
      reportStatus: "已提交",
    },
  ],
  feedbacks: [
    {
      date: "2026-12-24",
      student: "张明",
      classType: "1v1",
      course: "CAIE A-Level",
      status: "已提交",
      assistant: "教务助教",
    },
  ],
  waitAlerts: [
    {
      student: "张明",
      due: "2026-12-30 20:00",
      className: "AS 阶段综合模考",
    },
  ],
};

export const ANALYTICS_GENERATION_PROMPT = `请把我提供的教学记录（作业批改记录、模考成绩表或课堂反馈记录）整理为严格合法的纯 JSON 文件，用于直接导入「课表与教学工作台」的学情统计面板。

【严格格式要求】
1. 只输出一个纯 JSON 对象（不要包含 Markdown 说明段落或注释），确保 JSON.parse 可直接解析；
2. 顶层必须包含字段：updatedAt（"YYYY-MM-DD HH:mm"）、sourceLabel（如 "AI 整理导入"）、roster（数组）、homeworks（数组）、mocks（数组）、feedbacks（数组）、waitAlerts（数组，无则 []）；
3. 姓名对齐：homeworks[].student、mocks[].student、feedbacks[].student、waitAlerts[].student 必须与 roster[].name 完全一致；
4. 数值规范：所有百分比（subRate、avgAcc、lastAcc、mockAvg、acc）一律填 0–100 的纯数字（例如 88.0，不要带 "%" 符号），未知项填 null；
5. 日期规范：所有 date / lastLesson 字段一律用 "YYYY-MM-DD"，并按日期降序排列（最新记录在前）；
6. 字段说明：
   - roster[]: { name, classType("1v1"或"小班"), system(课程体系), school, lessons, hwAssigned, hwSubmitted, subRate, avgAcc, lastAcc, mockCount, mockAvg, pendingFb, lastLesson }
   - homeworks[]: { date, student, classType, name, formal(true/false), score, total, acc, submitted(true/false), graded(true/false), remark }
   - mocks[]: { date, student, name, examHour(分钟数或null), score, total, acc, reportStatus("已提交"或"待填写") }
   - feedbacks[]: { date, student, classType, course, status("已提交"或"待提交"), assistant }
   - waitAlerts[]: { student, due("YYYY-MM-DD HH:mm"), className }

【极简 1 条标准示例】
${JSON.stringify(ANALYTICS_JSON_EXAMPLE, null, 2)}

下面是我要整理的学生作业 / 模考 / 课堂反馈原始记录：
（请在此粘贴或上传你的表格 / 截图 / 文字记录）`;

function stripHtml(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function parseNum(val) {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const s = String(val).trim();
  if (!s || s.endsWith("%")) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function classTypeLabel(ct, className = "") {
  const cname = String(className || "");
  if (cname.toLowerCase().includes("1v1") || Number(ct) === 1) return "1v1";
  if (cname.toLowerCase().includes("1v3") || Number(ct) === 3) return "小班(1v3)";
  if (Number(ct) === 4 || cname.includes("精讲") || cname.includes("同步")) return "班课";
  return "其他";
}

function examSystemLabel(courseName = "", className = "", examCode = null) {
  const txt = `${courseName || ""} ${className || ""}`.toUpperCase();
  if (txt.includes("ESAT")) return "ESAT";
  if (txt.includes("EDX") || txt.includes("IAL")) return "Edexcel IAL";
  if (txt.includes("GCSE") || txt.includes("IG") || Number(examCode) === 2) return "CAIE IGCSE";
  if (txt.includes("A2")) return "CAIE A2";
  if (txt.includes("AS") || txt.includes("ALEVEL") || Number(examCode) === 1) return "CAIE A-Level";
  return "学科课程";
}

export function extractDashboardJsonFromHtml(htmlText) {
  const text = String(htmlText || "");
  const marker = "const DATA =";
  const idx = text.indexOf(marker);
  if (idx < 0) throw new Error("missing_dashboard_data");
  let start = text.indexOf("{", idx + marker.length);
  if (start < 0) throw new Error("missing_json_brace");
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return JSON.parse(text.slice(start, i + 1));
      }
    }
  }
  throw new Error("unterminated_dashboard_json");
}

function matchesFolderTokens(studentName, className, folderTokens, includeJingjiang) {
  if (!folderTokens || !folderTokens.length) return true;
  const low = String(studentName || "").toLowerCase().trim();
  if (!low) return false;
  if (includeJingjiang && String(className || "").includes("AL精讲")) return true;
  return folderTokens.some(tok => low.includes(tok) || tok.includes(low));
}

export function parseStudentFolderTokens(folderNames) {
  const tokens = [];
  let includeJingjiang = false;
  for (const raw of folderNames || []) {
    const name = String(raw || "").trim();
    if (!name || name.startsWith(".") || name === "-" || name === "Files") continue;
    const head = name.split("-")[0].trim();
    if (!head) continue;
    if (head.includes("AL精讲")) {
      includeJingjiang = true;
      continue;
    }
    for (const part of head.split("&")) {
      const clean = part.trim().toLowerCase();
      if (clean) tokens.push(clean);
    }
  }
  return { tokens, includeJingjiang };
}

function aggregateMonthly(hwList) {
  const monthAgg = new Map();
  for (const h of hwList) {
    if (!h.formal) continue;
    const ym = h.date.slice(0, 7);
    if (!monthAgg.has(ym)) monthAgg.set(ym, { assigned: 0, submitted: 0, accs: [] });
    const cur = monthAgg.get(ym);
    cur.assigned++;
    if (h.submitted) cur.submitted++;
    if (h.acc !== null) cur.accs.push(h.acc);
  }
  return [...monthAgg.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .filter(([, m]) => m.assigned >= 1 && m.accs.length > 0)
    .map(([month, m]) => ({
      month,
      assigned: m.assigned,
      subRate: Math.round((m.submitted / m.assigned) * 1000) / 10,
      avgAcc: Math.round((m.accs.reduce((a, b) => a + b, 0) / m.accs.length) * 10) / 10,
    }));
}

export function normalizeAnalyticsDataset(input, folderNames = null) {
  if (!input || typeof input !== "object") return null;

  // Already normalized shape (from encrypted schedule.analytics, bridge, or dashboard HTML)
  if (Array.isArray(input.roster) && Array.isArray(input.homeworks)) {
    const folderFilter = folderNames?.length ? parseStudentFolderTokens(folderNames) : null;
    if (!folderFilter || (!folderFilter.tokens.length && !folderFilter.includeJingjiang)) {
      return {
        updatedAt: String(input.updatedAt || ""),
        sourceLabel: String(input.sourceLabel || ""),
        roster: input.roster,
        homeworks: input.homeworks,
        mocks: Array.isArray(input.mocks) ? input.mocks : [],
        feedbacks: Array.isArray(input.feedbacks) ? input.feedbacks : [],
        waitAlerts: Array.isArray(input.waitAlerts) ? input.waitAlerts : [],
        monthly: Array.isArray(input.monthly) ? input.monthly : [],
      };
    }
    const keep = new Set(
      input.roster
        .filter(r => matchesFolderTokens(r.name, r.classType, folderFilter.tokens, folderFilter.includeJingjiang))
        .map(r => r.name)
    );
    return {
      updatedAt: String(input.updatedAt || ""),
      sourceLabel: String(input.sourceLabel || "本地学生目录过滤"),
      roster: input.roster.filter(r => keep.has(r.name)),
      homeworks: input.homeworks.filter(h => keep.has(h.student)),
      mocks: (input.mocks || []).filter(m => keep.has(m.student)),
      feedbacks: (input.feedbacks || []).filter(f => keep.has(f.student)),
      waitAlerts: (input.waitAlerts || []).filter(w => keep.has(w.student)),
      monthly: aggregateMonthly(input.homeworks.filter(h => keep.has(h.student))),
    };
  }

  // Raw full_student_data.json 7-key dataset
  if (input.students && typeof input.students === "object" && input.homework_by_student) {
    const folderFilter = folderNames?.length ? parseStudentFolderTokens(folderNames) : null;
    const students = {};
    const keptNames = new Set();
    for (const [suid, stu] of Object.entries(input.students)) {
      if (!stu || typeof stu !== "object") continue;
      const nm = String(stu.studentName || "").trim();
      if (!nm) continue;
      if (folderFilter && (folderFilter.tokens.length || folderFilter.includeJingjiang)) {
        if (!matchesFolderTokens(nm, stu.className, folderFilter.tokens, folderFilter.includeJingjiang)) continue;
      }
      students[suid] = stu;
      keptNames.add(nm);
    }

    const hwList = [];
    for (const [suid, stu] of Object.entries(students)) {
      const rows = input.homework_by_student[suid] || [];
      for (const h of rows) {
        if (!h || typeof h !== "object") continue;
        const dt = String(h.lessonStartTimeStr || h.createTimeStr || "").slice(0, 10);
        if (!dt) continue;
        const qc = Number(h.quizCount || 0);
        const formal = qc > 0 && Number(h.bizType) !== 3;
        const tot = parseNum(h.totalScore);
        const corr = Number(h.correctStatus || 0) === 1;
        const sub = corr || Number(h.submitStatus || 0) === 1;
        const rawSc = parseNum(h.score);
        const sc = sub && corr && tot && tot > 0 ? rawSc : null;
        const acc = sc !== null && tot && tot > 0 ? Math.round((sc / tot) * 1000) / 10 : null;
        hwList.push({
          date: dt,
          assignedAt: String(h.createTimeStr || ""),
          submittedAt: String(h.submitTime || ""),
          gradedAt: String(h.correctTime || ""),
          quizCount: qc,
          student: stu.studentName,
          studentUid: String(suid),
          homeworkUid: String(h.homeworkUid || ""),
          bizType: Number(h.bizType || 1),
          examPaperFile: h.examPaperFile || null,
          examPaperFileList: Array.isArray(h.examPaperFileList) ? h.examPaperFileList : null,
          fileDTOS: Array.isArray(h.fileDTOS) ? h.fileDTOS : null,
          classType: classTypeLabel(stu.classType, stu.className),
          name: String(h.volName || h.homeworkName || ""),
          formal,
          score: sc,
          total: tot,
          acc,
          submitted: sub,
          graded: corr,
          remark: stripHtml(h.correctRemark || "").slice(0, 140),
        });
      }
    }
    hwList.sort((a, b) => b.date.localeCompare(a.date));

    const mockExamMap = new Map((input.mock_exams || []).map(m => [m.uid, m]));
    const mockMap = new Map();
    for (const mr of input.mock_reports || []) {
      const studentName = String(mr.studentName || students[mr.studentUid]?.studentName || "");
      if (!keptNames.has(studentName)) continue;
      const dt = String(mr.studentSubmitTime || mr.submitTime || "").slice(0, 10);
      if (dt && dt < "2026-01-01") continue;
      const muid = String(mr.mockUid || "");
      const suid = String(mr.studentUid || "");
      const tot = parseNum(mr.totalScore);
      const sc = parseNum(mr.score);
      const acc = sc !== null && tot && tot > 0 && sc <= tot ? Math.round((sc / tot) * 1000) / 10 : null;
      const meta = mockExamMap.get(muid) || {};
      mockMap.set(`${muid}::${suid}`, {
        date: dt || String(meta.publishTime || "").slice(0, 10),
        student: studentName,
        studentUid: suid,
        mockUid: muid,
        reportUid: String(mr.uid || ""),
        bizType: Number(mr.bizType || meta.bizType || 1),
        examPaperFile: meta.examPaperFile || null,
        examPaperFileList: Array.isArray(meta.examPaperFileList) ? meta.examPaperFileList : null,
        fileDTOS: Array.isArray(meta.fileDTOS) ? meta.fileDTOS : null,
        name: String(mr.name || mr.volName || ""),
        examHour: mr.examHour || meta.examHour || "",
        score: sc !== null && (!tot || sc <= tot) ? sc : null,
        total: tot,
        acc,
        reportStatus: String(mr.reportSubmitStatusTitle || (Number(mr.reportSubmitStatus) === 1 ? "已提交" : "待填写")),
      });
    }
    for (const [muid, comps] of Object.entries(input.mock_completions || {})) {
      const meta = mockExamMap.get(muid) || {};
      const pubDt = String(meta.publishTime || "").slice(0, 10);
      for (const c of comps || []) {
        const suid = String(c.studentUid || "");
        const studentName = String(c.studentName || students[suid]?.studentName || "");
        if (!keptNames.has(studentName) || mockMap.has(`${muid}::${suid}`)) continue;
        const tot = parseNum(c.totalScore ?? meta.totalScore);
        const sub = Number(c.submitStatus || 0) === 1;
        const corr = Number(c.correctStatus || 0) === 1;
        const sc = sub && corr ? parseNum(c.score) : null;
        const acc = sc !== null && tot && tot > 0 && sc <= tot ? Math.round((sc / tot) * 1000) / 10 : null;
        mockMap.set(`${muid}::${suid}`, {
          date: String(c.submitTime || pubDt).slice(0, 10),
          student: studentName,
          studentUid: suid,
          mockUid: muid,
          reportUid: "",
          bizType: Number(meta.bizType || 1),
          examPaperFile: meta.examPaperFile || null,
          examPaperFileList: Array.isArray(meta.examPaperFileList) ? meta.examPaperFileList : null,
          fileDTOS: Array.isArray(meta.fileDTOS) ? meta.fileDTOS : null,
          name: String(c.volName || meta.name || ""),
          examHour: meta.examHour || "",
          score: sc,
          total: tot,
          acc,
          reportStatus: corr ? "待填写" : sub ? "待批改" : "未提交",
        });
      }
    }
    const mocks = [...mockMap.values()].sort((a, b) => (b.date || "").localeCompare(a.date || ""));

    const waitAlerts = [];
    for (const wm of input.wait_mocks || []) {
      for (const st of wm.studentList || []) {
        const nm = String(st.studentName || "");
        if (!keptNames.has(nm)) continue;
        waitAlerts.push({
          student: nm,
          due: String(wm.pubEndTime || "").slice(0, 16),
          className: String(wm.className || ""),
        });
      }
    }

    const fbList = [];
    for (const fb of input.feedbacks || []) {
      if (String(fb.className || "").includes("勿进班")) continue;
      const nm = String(fb.studentName || "");
      if (!keptNames.has(nm)) continue;
      const dt = String(fb.startTime || "").slice(0, 10);
      const del = fb.delFeedback !== undefined && fb.delFeedback !== null ? Number(fb.delFeedback) : 1;
      fbList.push({
        date: dt,
        student: nm,
        studentUid: String(fb.studentUid || ""),
        feedbackId: String(fb.feedbackId || ""),
        classTypeCode: Number(fb.classType || 1),
        classType: classTypeLabel(fb.classType, fb.className),
        course: String(fb.courseName || ""),
        status: del === 0 ? "已删除" : Number(fb.feedbackType) === 1 ? "已提交" : "待提交",
        assistant: String(fb.majorAssistant || ""),
      });
    }
    fbList.sort((a, b) => b.date.localeCompare(a.date));

    const roster = [];
    for (const stu of Object.values(students)) {
      const nm = stu.studentName;
      const sHw = hwList.filter(h => h.student === nm && h.formal);
      const sSub = sHw.filter(h => h.submitted);
      const sGrd = sHw.filter(h => h.acc !== null);
      const sMk = mocks.filter(m => m.student === nm && m.acc !== null);
      const sFb = fbList.filter(f => f.student === nm);
      roster.push({
        name: nm,
        classType: classTypeLabel(stu.classType, stu.className),
        system: examSystemLabel(stu.courseName, stu.className),
        school: String(stu.schoolName || ""),
        lessons: sFb.length,
        hwAssigned: sHw.length,
        hwSubmitted: sSub.length,
        subRate: sHw.length ? Math.round((sSub.length / sHw.length) * 1000) / 10 : null,
        avgAcc: sGrd.length ? Math.round((sGrd.reduce((a, b) => a + b.acc, 0) / sGrd.length) * 10) / 10 : null,
        lastAcc: sGrd.length ? sGrd[0].acc : null,
        mockCount: sMk.length,
        mockAvg: sMk.length ? Math.round((sMk.reduce((a, b) => a + b.acc, 0) / sMk.length) * 10) / 10 : null,
        pendingFb: sFb.filter(f => f.status === "待提交").length,
        lastLesson: String(stu.lastLesson || sFb[0]?.date || ""),
      });
    }
    roster.sort((a, b) => b.lessons - a.lessons || b.hwAssigned - a.hwAssigned || a.name.localeCompare(b.name));

    const monthly = aggregateMonthly(hwList);

    return {
      updatedAt: String(input.fetchedAt || new Date().toISOString().slice(0, 16).replace("T", " ")),
      sourceLabel: "本地学情数据集",
      roster,
      homeworks: hwList,
      mocks,
      feedbacks: fbList,
      waitAlerts,
      monthly,
    };
  }

  return null;
}

export function buildScheduleFallbackAnalytics(schedule, nowYmd) {
  if (!schedule?.students?.length) return null;
  const studentsById = new Map(schedule.students.map(s => [s.id, s]));
  const feedbacks = [];
  const homeworks = [];
  const waitAlerts = [];
  const pastLessons = (schedule.lessons || []).filter(l => l.date <= nowYmd && l.endMs <= Date.now());

  for (const l of pastLessons) {
    const classType = l.isGroup ? "班课" : "1v1";
    for (const sid of l.studentIds) {
      const st = studentsById.get(sid);
      if (!st) continue;
      feedbacks.push({
        date: l.date,
        student: st.name,
        classType,
        course: l.courseShort,
        status: l.signals?.pendingFeedback ? "待提交" : "未核实",
        assistant: "",
      });
      if (l.signals?.submitted !== null || l.signals?.pendingMark) {
        homeworks.push({
          date: l.date,
          student: st.name,
          classType,
          name: `${l.date} ${l.courseShort}课后作业`,
          formal: true,
          score: null,
          total: null,
          acc: null,
          submitted: Boolean(l.signals?.submitted || l.signals?.pendingMark),
          graded: Boolean(l.signals?.submitted && !l.signals?.pendingMark),
          remark: l.signals?.pendingMark ? "待教师批改" : "",
        });
      }
      if (l.signals?.pendingMock) {
        waitAlerts.push({ student: st.name, due: l.date, className: l.courseShort });
      }
    }
  }
  feedbacks.sort((a, b) => b.date.localeCompare(a.date));
  homeworks.sort((a, b) => b.date.localeCompare(a.date));

  const roster = schedule.students.map(st => {
    const sFb = feedbacks.filter(f => f.student === st.name);
    const sHw = homeworks.filter(h => h.student === st.name);
    const sSub = sHw.filter(h => h.submitted);
    const stuLessons = (schedule.lessons || []).filter(l => l.studentIds.includes(st.id));
    return {
      name: st.name,
      classType: stuLessons.some(l => l.isGroup) ? "班课" : "1v1",
      system: stuLessons[0]?.courseShort || "学科课程",
      school: "",
      lessons: sFb.length,
      hwAssigned: sHw.length,
      hwSubmitted: sSub.length,
      subRate: sHw.length ? Math.round((sSub.length / sHw.length) * 1000) / 10 : null,
      avgAcc: null,
      lastAcc: null,
      mockCount: 0,
      mockAvg: null,
      pendingFb: sFb.filter(f => f.status === "待提交").length,
      lastLesson: sFb[0]?.date || stuLessons.at(-1)?.date || "",
    };
  }).sort((a, b) => b.lessons - a.lessons || a.name.localeCompare(b.name));

  return {
    updatedAt: String(schedule.generatedAt || "").slice(0, 16).replace("T", " "),
    sourceLabel: "课表概览",
    isFallback: true,
    roster,
    homeworks,
    mocks: [],
    feedbacks,
    waitAlerts,
    monthly: [],
  };
}

export function createDemoAnalyticsDataset() {
  return {
    updatedAt: "2026-12-24 22:30",
    sourceLabel: "匿名演示样例",
    isDemo: true,
    roster: [
      {
        name: "样例学员甲", classType: "1v1", system: "CAIE A-Level", school: "示例国际高中",
        lessons: 18, hwAssigned: 16, hwSubmitted: 15, subRate: 93.8, avgAcc: 86.4, lastAcc: 90.0,
        mockCount: 3, mockAvg: 84.7, pendingFb: 0, lastLesson: "2026-12-23",
      },
      {
        name: "样例学员乙", classType: "1v1", system: "Edexcel IAL", school: "示例实验学校",
        lessons: 14, hwAssigned: 13, hwSubmitted: 11, subRate: 84.6, avgAcc: 78.2, lastAcc: 82.5,
        mockCount: 2, mockAvg: 77.0, pendingFb: 1, lastLesson: "2026-12-24",
      },
      {
        name: "样例学员丙", classType: "小班(1v3)", system: "CAIE IGCSE", school: "示例外国语学校",
        lessons: 12, hwAssigned: 11, hwSubmitted: 8, subRate: 72.7, avgAcc: 68.5, lastAcc: 74.0,
        mockCount: 2, mockAvg: 66.0, pendingFb: 0, lastLesson: "2026-12-22",
      },
    ],
    homeworks: [
      { date: "2026-12-23", student: "样例学员甲", homeworkUid: "demo-hw-1", bizType: 1, classType: "1v1", name: "Ch15 卤代烃机理专项", formal: true, score: 45, total: 50, acc: 90.0, submitted: true, graded: true, remark: "亲核取代立体化学步骤清晰，注意条件书写完整。" },
      { date: "2026-12-19", student: "样例学员甲", homeworkUid: "demo-hw-1", bizType: 1, classType: "1v1", name: "Ch14 烯烃加成反应", formal: true, score: 42, total: 50, acc: 84.0, submitted: true, graded: true, remark: "马氏规则判断准确，偶有键线式漏氢。" },
      { date: "2026-12-12", student: "样例学员甲", homeworkUid: "demo-hw-1", bizType: 1, classType: "1v1", name: "Ch13 有机同分异构体", formal: true, score: 34, total: 40, acc: 85.0, submitted: true, graded: true, remark: "手性碳识别稳健。" },
      { date: "2026-12-24", student: "样例学员乙", homeworkUid: "demo-hw-2", bizType: 1, classType: "1v1", name: "U4 动力学速率方程", formal: true, score: 33, total: 40, acc: 82.5, submitted: true, graded: true, remark: "半衰期推导正确，注意速率常数单位。" },
      { date: "2026-12-17", student: "样例学员乙", homeworkUid: "demo-hw-2", bizType: 1, classType: "1v1", name: "U4 熵与吉布斯自由能", formal: true, score: 37, total: 50, acc: 74.0, submitted: true, graded: true, remark: "温度单位 K 与 °C 换算需留意。" },
      { date: "2026-12-22", student: "样例学员丙", homeworkUid: "demo-hw-1", bizType: 1, classType: "小班(1v3)", name: "IG 酸碱滴定与摩尔计算", formal: true, score: 37, total: 50, acc: 74.0, submitted: true, graded: true, remark: "有效数字保留有进步。" },
    ],
    mocks: [
      { date: "2026-12-20", student: "样例学员甲", studentUid: "S_DEMO_1", mockUid: "demo-mk-1", reportUid: "demo-rep-1", bizType: 1, name: "AS 有机阶段模考", examHour: 75, score: 44, total: 50, acc: 88.0, reportStatus: "已提交" },
      { date: "2026-11-28", student: "样例学员甲", studentUid: "S_DEMO_1", mockUid: "demo-mk-1", reportUid: "demo-rep-1", bizType: 1, name: "AS 期中综合模考", examHour: 75, score: 41, total: 50, acc: 82.0, reportStatus: "已提交" },
      { date: "2026-12-18", student: "样例学员乙", studentUid: "S_DEMO_2", mockUid: "demo-mk-2", reportUid: "", bizType: 1, name: "IAL U4 阶段模考", examHour: 60, score: 39, total: 50, acc: 78.0, reportStatus: "待填写" },
      { date: "2026-12-15", student: "样例学员丙", studentUid: "S_DEMO_3", mockUid: "demo-mk-1", reportUid: "demo-rep-1", bizType: 1, name: "IGCSE 阶段测验", examHour: 60, score: 33, total: 50, acc: 66.0, reportStatus: "已提交" },
    ],
    feedbacks: [
      { date: "2026-12-24", student: "样例学员乙", feedbackId: "", classTypeCode: 1, classType: "1v1", course: "Edexcel IAL", status: "待提交", assistant: "示例助教" },
      { date: "2026-12-23", student: "样例学员甲", feedbackId: "demo-fb-1v1", classTypeCode: 1, classType: "1v1", course: "CAIE A-Level", status: "已提交", assistant: "示例助教" },
      { date: "2026-12-22", student: "样例学员丙", feedbackId: "demo-fb-grp", classTypeCode: 4, classType: "小班(1v3)", course: "CAIE IGCSE", status: "已提交", assistant: "示例助教" },
    ],
    waitAlerts: [
      { student: "样例学员乙", due: "2026-12-28 20:00", className: "IAL U4 模考待布置" },
    ],
    monthly: [
      { month: "2026-10", assigned: 18, subRate: 83.3, avgAcc: 76.5 },
      { month: "2026-11", assigned: 22, subRate: 86.4, avgAcc: 79.8 },
      { month: "2026-12", assigned: 24, subRate: 87.5, avgAcc: 82.4 },
    ],
  };
}

const SVG_NS = "http://www.w3.org/2000/svg";
function svgNode(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  return node;
}

function renderBadge(el, val, hi = 80, mid = 60, suffix = "%") {
  if (val === null || val === undefined || val === "") {
    return el("span", { class: "ana-badge is-muted", text: "—" });
  }
  const num = Number(val);
  const tone = num >= hi ? "is-good" : num >= mid ? "is-mid" : "is-warn";
  return el("span", { class: `ana-badge ${tone}`, text: `${val}${suffix}` });
}

function drawLineChart(container, el, seriesList, xLabels, showTip, hideTip) {
  container.replaceChildren();
  const hasPoints = seriesList.some(s => s.points.some(p => p.y !== null && p.y !== undefined));
  if (!xLabels.length || !hasPoints) {
    container.append(el("div", { class: "ana-chart-empty", text: "暂无连续小测得分记录" }));
    return;
  }
  // Single-period dataset: render clear annotated comparison bars instead of isolated dots in an empty box
  if (xLabels.length === 1) {
    const period = xLabels[0];
    const palette = ["var(--key)", "var(--alt)", "var(--sun)"];
    const wrap = el("div", { class: "ana-single-period", role: "group", "aria-label": `${period} 统计` });
    seriesList.forEach((s, si) => {
      const pt = s.points.find(p => p.y !== null && p.y !== undefined);
      if (!pt) return;
      const color = s.color || palette[si % palette.length];
      const pct = Math.max(0, Math.min(100, Number(pt.y)));
      wrap.append(el("div", { class: "ana-sp-row" }, [
        el("div", { class: "ana-sp-row-top tabular" }, [
          el("span", { text: s.name }),
          el("strong", { text: `${pt.y}%` }),
        ]),
        el("div", { class: "ana-sp-track" }, [
          el("span", { class: "ana-sp-fill", style: `width:${pct.toFixed(1)}%;background:${color}` }),
        ]),
      ]));
    });
    container.appendChild(wrap);
    return;
  }
  const W = 620, H = 224, padL = 44, padR = 20, padT = 16, padB = 34;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const n = Math.max(xLabels.length, 1);
  const xPos = i => padL + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const yPos = v => padT + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH;

  const svg = svgNode("svg", { class: "ana-chart-svg", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "趋势折线图" });
  for (let p = 0; p <= 100; p += 20) {
    const y = yPos(p);
    svg.appendChild(svgNode("line", {
      x1: padL, y1: y, x2: W - padR, y2: y,
      stroke: "var(--rule, rgba(20, 28, 25, 0.08))", "stroke-dasharray": p === 0 ? "" : "3,3",
    }));
    const t = svgNode("text", { x: padL - 8, y: y + 4, "text-anchor": "end", "font-size": "11", fill: "var(--muted)" });
    t.textContent = `${p}%`;
    svg.appendChild(t);
  }
  const step = Math.max(1, Math.ceil(xLabels.length / 9));
  xLabels.forEach((lbl, i) => {
    if (i % step === 0 || i === xLabels.length - 1) {
      const t = svgNode("text", { x: xPos(i), y: H - 10, "text-anchor": "middle", "font-size": "11", fill: "var(--data, var(--muted))" });
      t.textContent = lbl;
      svg.appendChild(t);
    }
  });

  const palette = ["var(--key)", "var(--alt)", "var(--sun)"];
  seriesList.forEach((s, si) => {
    const color = s.color || palette[si % palette.length];
    const pts = s.points.filter(p => p.y !== null && p.y !== undefined);
    if (pts.length > 1) {
      const d = pts.map((p, idx) => `${idx === 0 ? "M" : "L"}${xPos(p.x).toFixed(1)},${yPos(p.y).toFixed(1)}`).join(" ");
      svg.appendChild(svgNode("path", {
        d, fill: "none", stroke: color, "stroke-width": "2.3",
        "stroke-linecap": "round", "stroke-linejoin": "round",
      }));
    }
    pts.forEach((p) => {
      const cx = xPos(p.x).toFixed(1);
      const cy = yPos(p.y).toFixed(1);
      const c = svgNode("circle", {
        cx, cy, r: "4.5", fill: color, stroke: "var(--surface)", "stroke-width": "1.8",
        class: "ana-chart-dot", tabindex: "0",
      });
      const lines = p.lines || [`${s.name}`, `${xLabels[p.x]}：${p.y}%`];
      c.addEventListener("pointerenter", e => { c.setAttribute("r", "6.5"); showTip(e, lines); });
      c.addEventListener("pointermove", e => showTip(e, lines));
      c.addEventListener("pointerleave", () => { c.setAttribute("r", "4.5"); hideTip(); });
      c.addEventListener("click", e => showTip(e, lines));
      svg.appendChild(c);
    });
  });

  container.appendChild(svg);
}

function drawBarChart(container, el, items, showTip, hideTip, onSelectItem) {
  container.replaceChildren();
  if (!items.length) {
    container.append(el("div", { class: "ana-chart-empty", text: "暂无模考成绩记录" }));
    return;
  }
  const W = 620, H = 224, padL = 44, padR = 16, padT = 16, padB = 50;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const n = Math.max(items.length, 1);
  const bw = Math.max(10, Math.min(30, (plotW / n) * 0.62));
  const yPos = v => padT + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH;

  const svg = svgNode("svg", { class: "ana-chart-svg", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "模考得分率柱状图" });
  for (let p = 0; p <= 100; p += 20) {
    const y = yPos(p);
    svg.appendChild(svgNode("line", {
      x1: padL, y1: y, x2: W - padR, y2: y,
      stroke: "var(--rule, rgba(20, 28, 25, 0.08))", "stroke-dasharray": p === 0 ? "" : "3,3",
    }));
    const t = svgNode("text", { x: padL - 8, y: y + 4, "text-anchor": "end", "font-size": "11", fill: "var(--muted)" });
    t.textContent = `${p}%`;
    svg.appendChild(t);
  }

  items.forEach((it, i) => {
    const cx = padL + (i + 0.5) * (plotW / n);
    const x = cx - bw / 2;
    const y = yPos(it.val);
    const h = Math.max(3, yPos(0) - y);
    const fill = it.val >= 80 ? "var(--key)" : it.val >= 60 ? "var(--alt)" : "var(--sun)";
    const rect = svgNode("rect", {
      x: x.toFixed(1), y: y.toFixed(1), width: bw.toFixed(1), height: h.toFixed(1),
      rx: "4", fill, class: "ana-chart-bar",
    });
    rect.addEventListener("pointerenter", e => { rect.setAttribute("opacity", "0.82"); showTip(e, it.lines); });
    rect.addEventListener("pointermove", e => showTip(e, it.lines));
    rect.addEventListener("pointerleave", () => { rect.setAttribute("opacity", "1"); hideTip(); });
    rect.addEventListener("click", e => {
      showTip(e, it.lines);
      if (it.student && onSelectItem) onSelectItem(it.student);
    });
    svg.appendChild(rect);

    const lbl = svgNode("text", {
      transform: `translate(${cx.toFixed(1)},${H - 36}) rotate(-30)`,
      "text-anchor": "end", "font-size": "10.5", fill: "var(--data, var(--ink-secondary))",
    });
    lbl.textContent = String(it.short || "").slice(0, 8);
    svg.appendChild(lbl);
  });

  container.appendChild(svg);
}

export function renderAnalyticsView(root, {
  el, icon, dataset, viewState, topSlot = null, embedded = false,
  onUpdateState, onOpenSetup, onLoadDemo, onJumpWorkbench, onImportAnalyticsFile,
  renderRowActions = null, onReview = null,
}) {
  const ui = viewState;
  root.replaceChildren();

  const tipEl = el("div", { class: "ana-tooltip", hidden: true });
  const showTip = (evt, lines) => {
    tipEl.replaceChildren(...(lines || []).map((line, idx) =>
      el(idx === 0 ? "strong" : "div", { text: line })
    ));
    tipEl.hidden = false;
    const rect = root.getBoundingClientRect();
    const x = Math.min(Math.max(12, evt.clientX - rect.left + 14), Math.max(12, rect.width - 270));
    const y = Math.min(Math.max(12, evt.clientY - rect.top + 14), Math.max(12, rect.height - 110));
    tipEl.style.left = `${x}px`;
    tipEl.style.top = `${y}px`;
  };
  const hideTip = () => { tipEl.hidden = true; };

  const hasLoadedData = Boolean(dataset && dataset.roster?.length && !dataset.isFallback);
  const scroll = el("div", { class: "wb-scroll" });
  root.append(...[topSlot, scroll, tipEl].filter(Boolean));

  if (!hasLoadedData) {
    const fileInput = el("input", {
      type: "file",
      accept: ".json,.html",
      hidden: true,
      onChange: async (ev) => {
        const f = ev.target.files?.[0];
        if (!f || !onImportAnalyticsFile) return;
        try {
          const text = await f.text();
          const parsed = f.name.toLowerCase().endsWith(".html")
            ? normalizeAnalyticsDataset(extractDashboardJsonFromHtml(text))
            : normalizeAnalyticsDataset((() => {
                const obj = JSON.parse(text);
                return obj?.analytics || obj;
              })());
          if (!parsed || !parsed.roster?.length) throw new Error("invalid_analytics_file");
          parsed.sourceLabel = f.name;
          onImportAnalyticsFile(parsed, f.name);
        } catch {
          statusLine.textContent = "无法解析该文件";
          statusLine.hidden = false;
        }
        fileInput.value = "";
      },
    });
    const statusLine = el("p", { class: "ana-empty-status", role: "status", hidden: true });
    let copyTimer = null;
    const copyLabel = el("span", { text: "复制 Prompt" });
    const copyBtn = el("button", {
      type: "button",
      class: "wb-primary-btn ana-copy-prompt-btn",
      "data-copied": "false",
      onClick: async () => {
        let copied = false;
        try {
          await navigator.clipboard.writeText(ANALYTICS_GENERATION_PROMPT);
          copied = true;
        } catch {
          try {
            const ta = document.createElement("textarea");
            ta.value = ANALYTICS_GENERATION_PROMPT;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            copied = document.execCommand("copy");
            ta.remove();
          } catch { copied = false; }
        }
        if (copyTimer) clearTimeout(copyTimer);
        if (copied) {
          copyBtn.dataset.copied = "true";
          copyLabel.textContent = "已复制 ✓";
          copyTimer = setTimeout(() => {
            copyBtn.dataset.copied = "false";
            copyLabel.textContent = "复制 Prompt";
          }, 1100);
        } else {
          statusLine.textContent = "复制失败";
          statusLine.hidden = false;
        }
      },
    }, [copyLabel]);

    const emptyGlyph = svgNode("svg", {
      viewBox: "0 0 28 28", width: "26", height: "26", fill: "none",
      stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round",
      class: "ana-empty-glyph", "aria-hidden": "true",
    });
    emptyGlyph.appendChild(svgNode("rect", { x: "3.5", y: "4", width: "21", height: "20", rx: "4" }));
    emptyGlyph.appendChild(svgNode("path", { d: "M9 18.5v-4.5M14 18.5v-7.5M19 18.5v-10" }));

    scroll.append(
      el("section", { class: "ana-empty-card is-minimal", "aria-label": "暂无学情数据" }, [
        emptyGlyph,
        el("h2", { class: "ana-empty-title", text: "暂无学情数据" }),
        el("div", { class: "ana-empty-actions" }, [
          copyBtn,
          el("button", {
            type: "button",
            class: "wb-ghost-btn",
            onClick: () => (onImportAnalyticsFile ? fileInput.click() : onOpenSetup?.()),
            text: "导入 JSON",
          }),
        ]),
        statusLine,
        fileInput,
      ])
    );
    return;
  }

  if (dataset.isDemo) {
    scroll.append(el("div", { class: "wb-micro-meta" }, [
      el("span", { class: "wb-meta-tag", text: "演示样例" }),
      el("button", { type: "button", class: "wb-inline-link", onClick: onOpenSetup, text: "接入真实数据" }),
    ]));
  }

  if (dataset.waitAlerts?.length) {
    scroll.append(el("div", { class: "ana-alert-bar", role: "status" }, [
      el("strong", { text: "待布置模考提醒：" }),
      el("span", {
        text: dataset.waitAlerts.map(w => `${w.student}${w.due ? `（截止 ${w.due}）` : ""}`).join("、"),
      }),
    ]));
  }

  const selectedStudent = dataset.roster.some(r => r.name === ui.selectedStudent)
    ? ui.selectedStudent
    : "__ALL__";
  const classFilter = ui.classFilter || "ALL";
  const activeTab = ui.activeTab || "roster";
  const searchText = (ui.searchText || "").trim().toLowerCase();

  const matchClass = ct => {
    if (classFilter === "ALL") return true;
    if (classFilter === "1v1") return ct === "1v1";
    return ct !== "1v1";
  };

  // Filter Toolbar (timestamp tucked inline to avoid wasting a dedicated header row)
  const selectEl = el("select", {
    class: "ana-select",
    "aria-label": "选择查看学生",
    onChange: e => onUpdateState({ selectedStudent: e.target.value }),
  }, [
    el("option", { value: "__ALL__", text: `全员（${dataset.roster.length} 人）` }),
    ...dataset.roster.map(s => el("option", {
      value: s.name,
      selected: s.name === selectedStudent ? "selected" : null,
      text: `${s.name} · ${s.classType} · ${s.system}`,
    })),
  ]);
  selectEl.value = selectedStudent;

  const classPills = [
    ["ALL", "全部"],
    ["1v1", "1v1"],
    ["GROUP", "班课"],
  ].map(([id, label]) => el("button", {
    type: "button",
    class: "ana-pill" + (classFilter === id ? " is-active" : ""),
    "aria-pressed": String(classFilter === id),
    onClick: () => onUpdateState({ classFilter: id }),
    text: label,
  }));

  const searchInput = el("input", {
    type: "search",
    class: "ana-search",
    placeholder: "搜索学生、作业或模考",
    "aria-label": "搜索学情记录",
    value: ui.searchText || "",
  });

  const toolbar = el("div", { class: "ana-toolbar" }, [
    selectEl,
    selectedStudent !== "__ALL__" ? el("button", {
      type: "button", class: "ana-reset-stu",
      onClick: () => onUpdateState({ selectedStudent: "__ALL__" }),
      text: "全员 ×",
    }) : null,
    el("div", { class: "ana-pill-group", role: "group", "aria-label": "班型筛选" }, classPills),
    searchInput,
    !embedded && dataset.updatedAt ? el("span", {
      class: "ana-toolbar-stamp tabular",
      text: dataset.updatedAt.slice(5, 16),
      title: `更新时间 ${dataset.updatedAt}`,
    }) : null,
  ]);
  scroll.append(toolbar);

  // KPI Grid
  const kpiGrid = el("div", { class: "ana-kpi-grid" });
  const kpiCard = (lbl, val, sub) => el("div", { class: "ana-kpi-card" }, [
    el("span", { class: "ana-kpi-lbl", text: lbl }),
    el("strong", { class: "ana-kpi-val tabular", text: val }),
    el("span", { class: "ana-kpi-sub", text: sub }),
  ]);

  if (selectedStudent === "__ALL__") {
    const r = dataset.roster.filter(s => matchClass(s.classType));
    const names = new Set(r.map(x => x.name));
    const fhw = dataset.homeworks.filter(h => h.formal && names.has(h.student));
    const sub = fhw.filter(h => h.submitted);
    const grd = fhw.filter(h => h.acc !== null);
    const avgAcc = grd.length ? `${(grd.reduce((a, b) => a + b.acc, 0) / grd.length).toFixed(1)}%` : "—";
    const subRate = fhw.length ? `${((sub.length / fhw.length) * 100).toFixed(1)}%` : "—";
    const fbs = dataset.feedbacks.filter(f => names.has(f.student));
    const fbDone = fbs.filter(f => f.status === "已提交").length;
    const fbValid = fbs.filter(f => ["待提交", "已提交"].includes(f.status)).length;
    const fbRate = fbValid ? `${((fbDone / fbValid) * 100).toFixed(1)}%` : "—";
    const mks = dataset.mocks.filter(m => names.has(m.student));
    const mksScored = mks.filter(m => m.acc !== null);

    kpiGrid.append(
      kpiCard("在读学生", `${r.length} 人`, classFilter === "ALL" ? "全员" : classFilter === "1v1" ? "1v1" : "班课"),
      kpiCard("小测提交率", subRate, `${sub.length} / ${fhw.length}`),
      kpiCard("作业均分", avgAcc, `${grd.length} 次`),
      kpiCard("模考记录", `${mks.length} 场`, `${mksScored.length} 已出分`),
    );
    if (fbValid > 0) {
      kpiGrid.append(kpiCard("反馈完成率", fbRate, `${fbDone} / ${fbValid}`));
    }
  } else {
    const s = dataset.roster.find(x => x.name === selectedStudent) || {};
    kpiGrid.append(
      kpiCard("学生", s.name || selectedStudent, [s.classType, s.system].filter(Boolean).join(" · ")),
      kpiCard("作业提交率", s.subRate !== null && s.subRate !== undefined ? `${s.subRate}%` : "—", `${s.hwSubmitted || 0} / ${s.hwAssigned || 0}`),
      kpiCard("作业均分", s.avgAcc !== null && s.avgAcc !== undefined ? `${s.avgAcc}%` : "—", s.lastAcc !== null && s.lastAcc !== undefined ? `最近 ${s.lastAcc}%` : "—"),
      kpiCard("模考均分", s.mockAvg !== null && s.mockAvg !== undefined ? `${s.mockAvg}%` : "—", `${s.mockCount || 0} 场`),
      kpiCard("课次 / 待交", `${s.lessons || 0} / ${s.pendingFb || 0}`, s.lastLesson || "—"),
    );
  }
  scroll.append(kpiGrid);

  // Dual Interactive Charts (zero explanatory hint sentences)
  const chartsGrid = el("div", { class: "ana-charts-grid" });
  const chartBox1 = el("div", { class: "ana-chart-stage" });
  const chartBox2 = el("div", { class: "ana-chart-stage" });

  if (selectedStudent !== "__ALL__") {
    const hwPts = dataset.homeworks
      .filter(h => h.student === selectedStudent && h.formal && h.acc !== null)
      .slice()
      .reverse();
    const mkPts = dataset.mocks
      .filter(m => m.student === selectedStudent && m.acc !== null)
      .slice()
      .reverse();

    chartsGrid.append(
      el("section", { class: "ana-card" }, [
        el("h2", { text: `${selectedStudent} · 作业正确率` }),
        chartBox1,
      ]),
      el("section", { class: "ana-card" }, [
        el("h2", { text: `${selectedStudent} · 模考得分率` }),
        chartBox2,
      ]),
    );

    drawLineChart(
      chartBox1, el,
      [{
        name: selectedStudent,
        color: "var(--key)",
        points: hwPts.map((h, i) => ({
          x: i,
          y: h.acc,
          lines: [
            h.name || "课后作业",
            `日期：${h.date}`,
            `得分：${h.score} / ${h.total}（${h.acc}%）`,
            ...(h.remark ? [`评语：${h.remark}`] : []),
          ],
        })),
      }],
      hwPts.map(h => h.date.slice(5)),
      showTip, hideTip,
    );

    drawBarChart(
      chartBox2, el,
      mkPts.map(m => ({
        short: m.date.slice(5),
        val: m.acc,
        lines: [
          m.name || "阶段模考",
          `日期：${m.date}${m.examHour ? ` · ${m.examHour} 分钟` : ""}`,
          `得分：${m.score} / ${m.total}（${m.acc}%）`,
          `报告：${m.reportStatus}`,
        ],
      })),
      showTip, hideTip,
    );
  } else {
    const names = new Set(dataset.roster.filter(s => matchClass(s.classType)).map(s => s.name));
    const monthly = classFilter === "ALL" && dataset.monthly.length ? dataset.monthly
      : aggregateMonthly(dataset.homeworks.filter(h => names.has(h.student)));
    chartsGrid.append(
      el("section", { class: "ana-card" }, [
        el("h2", { text: monthly.length === 1 ? `本月小测 · ${monthly[0].month}` : "月度趋势 · 提交率与正确率" }),
        chartBox1,
        monthly.length > 1 ? el("div", { class: "ana-legend" }, [
          el("span", { class: "ana-legend-item is-pine", text: "平均正确率" }),
          el("span", { class: "ana-legend-item is-slate", text: "整体提交率" }),
        ]) : null,
      ]),
      el("section", { class: "ana-card" }, [
        el("h2", { text: "阶段模考 · 得分率分布" }),
        chartBox2,
      ]),
    );

    drawLineChart(
      chartBox1, el,
      [
        {
          name: "平均正确率",
          color: "var(--key)",
          points: monthly.map((m, i) => ({
            x: i, y: m.avgAcc,
            lines: [m.month, `布置小测：${m.assigned} 次`, `平均正确率：${m.avgAcc}%`],
          })),
        },
        {
          name: "整体提交率",
          color: "var(--alt)",
          points: monthly.map((m, i) => ({
            x: i, y: m.subRate,
            lines: [m.month, `布置小测：${m.assigned} 次`, `整体提交率：${m.subRate}%`],
          })),
        },
      ],
      monthly.map(m => m.month),
      showTip, hideTip,
    );

    const recentMocks = dataset.mocks.filter(m => names.has(m.student) && m.acc !== null).slice(0, 18).reverse();
    drawBarChart(
      chartBox2, el,
      recentMocks.map(m => ({
        short: m.student,
        student: m.student,
        val: m.acc,
        lines: [
          `${m.student} · ${m.name}`,
          `日期：${m.date}`,
          `得分：${m.score} / ${m.total}（${m.acc}%）`,
          `报告：${m.reportStatus}`,
        ],
      })),
      showTip, hideTip,
      stu => onUpdateState({ selectedStudent: stu }),
    );
  }
  scroll.append(chartsGrid);

  // 4-Tab Detail Table Card
  const tableWrap = el("div", { class: "ana-table-wrap" });
  const tabDefs = [
    ["roster", "学生总览"],
    ["hw", "作业明细"],
    ["mock", "模考与报告"],
    ["fb", "课堂与反馈"],
  ];
  const tabsBar = el("div", { class: "ana-tabs", role: "tablist", "aria-label": "学情台账分类" },
    tabDefs.map(([id, text]) => el("button", {
      type: "button",
      role: "tab",
      class: "ana-tab" + (activeTab === id ? " is-active" : ""),
      "aria-selected": String(activeTab === id),
      onClick: () => onUpdateState({ activeTab: id }),
      text,
    }))
  );

  const renderTableRows = (query) => {
    const q = query.trim().toLowerCase();
    tableWrap.replaceChildren();
    const table = el("table", { class: "ana-table tabular" });
    const thead = el("thead");
    const tbody = el("tbody");
    table.append(thead, tbody);

    if (activeTab === "roster") {
      thead.append(el("tr", {}, [
        "学生姓名", "班型", "课程体系", "学校", "近期课次", "小测(交/发)",
        "提交率", "作业均分", "最近一次", "模考场次", "模考均分", "待交反馈", "最近上课",
      ].map((h, idx) => el("th", { class: idx === 0 || idx === 3 ? "is-left" : "", text: h }))));

      const rows = dataset.roster.filter(s =>
        (selectedStudent === "__ALL__" || s.name === selectedStudent) &&
        matchClass(s.classType) &&
        (!q || [s.name, s.school, s.system].some(v => String(v || "").toLowerCase().includes(q)))
      );
      for (const s of rows) {
        const selectRow = () => onUpdateState({ selectedStudent: selectedStudent === s.name ? "__ALL__" : s.name });
        tbody.append(el("tr", {
          class: "is-clickable" + (selectedStudent === s.name ? " is-focused" : ""),
          tabIndex: 0,
          onClick: () => {
            if (window.getSelection?.().toString()) return;
            selectRow();
          },
          onKeydown: e => {
            if (e.target === e.currentTarget && ["Enter", " "].includes(e.key)) {
              e.preventDefault();
              selectRow();
            }
          },
        }, [
          el("td", { class: "is-left" }, [el("strong", { text: s.name })]),
          el("td", { text: s.classType }),
          el("td", { text: s.system }),
          el("td", { class: "is-left ana-cell-muted", text: s.school || "—" }),
          el("td", { text: String(s.lessons) }),
          el("td", { text: `${s.hwSubmitted} / ${s.hwAssigned}` }),
          el("td", {}, [renderBadge(el, s.subRate, 75, 45)]),
          el("td", {}, [renderBadge(el, s.avgAcc, 80, 60)]),
          el("td", {}, [renderBadge(el, s.lastAcc, 80, 60)]),
          el("td", { text: String(s.mockCount) }),
          el("td", {}, [renderBadge(el, s.mockAvg, 80, 60)]),
          el("td", {}, [s.pendingFb > 0 ? el("span", { class: "ana-badge is-mid", text: String(s.pendingFb) }) : el("span", { text: "0" })]),
          el("td", { class: "ana-cell-muted", text: s.lastLesson || "—" }),
        ]));
      }
    } else if (activeTab === "hw") {
      const cols = ["日期", "学生", "班型", "作业名称", "类型", "得分/满分", "正确率", "状态", "批改简评"];
      if (renderRowActions) cols.push("");
      thead.append(el("tr", {}, cols.map((h, idx) => el("th", { class: idx === 3 || idx === 8 ? "is-left" : "", text: h }))));

      const rows = dataset.homeworks.filter(h =>
        (selectedStudent === "__ALL__" || h.student === selectedStudent) &&
        matchClass(h.classType) &&
        (!q || [h.student, h.name, h.remark, h.date, h.homeworkUid, h.assignedAt, h.submittedAt, h.gradedAt,
          h.graded && "已批改"].some(v => String(v || "").toLowerCase().includes(q)))
      );
      for (const h of rows) {
        const statusBadge = !h.formal
          ? el("span", { class: "ana-badge is-muted", text: "资料类" })
          : h.submitted
            ? el("span", { class: "ana-badge is-good", text: h.graded ? "已批改" : "待批改" })
            : el("span", { class: "ana-badge is-warn", text: "未提交" });
        const actNodes = renderRowActions ? renderRowActions("homework", h, rows) : [];
        tbody.append(el("tr", {class:"is-clickable", onClick:()=>onReview?.(h)}, [
          el("td", { text: h.date }),
          el("td", {}, [el("strong", { text: h.student })]),
          el("td", { text: h.classType }),
          el("td", {class:"is-left"}, [el("button",{class:"review-link",type:"button",text:h.name||"讲评",
            onClick:e=>{e.stopPropagation();onReview?.(h);}})]),
          el("td", { text: h.formal ? "正式小测" : "备考资料" }),
          el("td", { text: h.score !== null ? `${h.score} / ${h.total}` : h.total ? `— / ${h.total}` : "—" }),
          el("td", {}, [renderBadge(el, h.acc, 80, 60)]),
          el("td", {}, [statusBadge]),
          el("td", { class: "is-left ana-remark-cell", text: h.remark || "" }),
          renderRowActions ? el("td", { class: "ana-act-cell" }, actNodes.length ? [el("div", { class: "wb-act-cluster" }, actNodes)] : []) : null,
        ]));
      }
    } else if (activeTab === "mock") {
      const cols = ["日期", "学生", "模考名称", "时长(分)", "得分/满分", "得分率", "报告状态"];
      if (renderRowActions) cols.push("");
      thead.append(el("tr", {}, cols.map((h, idx) => el("th", { class: idx === 2 ? "is-left" : "", text: h }))));

      const rows = dataset.mocks.filter(m =>
        (selectedStudent === "__ALL__" || m.student === selectedStudent) &&
        (!q || [m.student, m.name, m.reportStatus].some(v => String(v || "").toLowerCase().includes(q)))
      );
      for (const m of rows) {
        const done = String(m.reportStatus || "").includes("已提交") || String(m.reportStatus || "").includes("正常");
        const actNodes = renderRowActions ? renderRowActions("mock", m, rows) : [];
        tbody.append(el("tr", {class:"is-clickable", onClick:()=>onReview?.(m)}, [
          el("td", { text: m.date || "—" }),
          el("td", {}, [el("strong", { text: m.student })]),
          el("td", {class:"is-left"}, [el("button",{class:"review-link",type:"button",text:m.name||"讲评",
            onClick:e=>{e.stopPropagation();onReview?.(m);}})]),
          el("td", { text: String(m.examHour || "—") }),
          el("td", { text: m.score !== null ? `${m.score} / ${m.total}` : m.total ? `— / ${m.total}` : "—" }),
          el("td", {}, [renderBadge(el, m.acc, 80, 60)]),
          el("td", {}, [el("span", { class: `ana-badge ${done ? "is-good" : "is-mid"}`, text: m.reportStatus || "—" })]),
          renderRowActions ? el("td", { class: "ana-act-cell" }, actNodes.length ? [el("div", { class: "wb-act-cluster" }, actNodes)] : []) : null,
        ]));
      }
    } else {
      const cols = ["上课日期", "学生", "班型", "课程", "反馈状态", "助教"];
      if (renderRowActions) cols.push("");
      thead.append(el("tr", {}, cols.map((h, idx) => el("th", { class: idx === 3 ? "is-left" : "", text: h }))));

      const rows = dataset.feedbacks.filter(f =>
        (selectedStudent === "__ALL__" || f.student === selectedStudent) &&
        matchClass(f.classType) &&
        (!q || [f.student, f.course, f.status].some(v => String(v || "").toLowerCase().includes(q)))
      );
      for (const f of rows) {
        const tone = f.status === "已提交" ? "is-good" : f.status === "已删除" ? "is-muted" : "is-mid";
        const actNodes = renderRowActions ? renderRowActions("feedback", f, rows) : [];
        tbody.append(el("tr", {}, [
          el("td", { text: f.date }),
          el("td", {}, [el("strong", { text: f.student })]),
          el("td", { text: f.classType }),
          el("td", { class: "is-left", text: f.course || "—" }),
          el("td", {}, [el("span", { class: `ana-badge ${tone}`, text: f.status })]),
          el("td", { class: "ana-cell-muted", text: f.assistant || "—" }),
          renderRowActions ? el("td", { class: "ana-act-cell" }, actNodes.length ? [el("div", { class: "wb-act-cluster" }, actNodes)] : []) : null,
        ]));
      }
    }

    if (!tbody.children.length) {
      tableWrap.append(el("div", { class: "ana-chart-empty", text: "无匹配记录" }));
    } else {
      tableWrap.append(table);
    }
  };

  renderTableRows(searchText);
  searchInput.addEventListener("input", () => {
    ui.searchText = searchInput.value;
    renderTableRows(searchInput.value);
  });

  scroll.append(el("section", { class: "ana-card ana-table-card" }, [tabsBar, tableWrap]));
}
