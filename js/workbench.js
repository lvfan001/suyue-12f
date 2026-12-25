/* suyue-shell-v2.9.0 */
// Workbench Tasks cockpit, One-Click Orca runner, local 127.0.0.1 bridge client,
// and multi-teacher onboarding / File System Access directory & file importer.

import {
  extractDashboardJsonFromHtml,
  normalizeAnalyticsDataset,
  createDemoAnalyticsDataset,
} from "./analytics.js?v=2.9.0";

export const DEFAULT_BRIDGE_PORT = 18765;
const TEACHER_BOT_KEY = "suyue-12f-teacher-bot-v1";

export function defaultBridgeConfig({ teacherMode = false } = {}) {
  if (teacherMode) {
    let savedBot = "";
    try { savedBot = (localStorage.getItem(TEACHER_BOT_KEY) || "").trim(); } catch { /* ignore */ }
    return { port: DEFAULT_BRIDGE_PORT, token: "", botName: savedBot };
  }
  return { port: DEFAULT_BRIDGE_PORT, token: "", botName: "白费劲" };
}

export function saveTeacherBotName(botName) {
  try {
    localStorage.setItem(TEACHER_BOT_KEY, String(botName || "").trim());
  } catch { /* ignore */ }
}

export async function probeLocalBridge(port = DEFAULT_BRIDGE_PORT, token = "") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2400);
  try {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(`http://127.0.0.1:${port}/v1/health`, {
      method: "GET",
      headers,
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
    });
    if (!res.ok) return { reachable: false, status: res.status };
    const info = await res.json();
    return { reachable: true, ...info };
  } catch {
    return { reachable: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBridgeState(port = DEFAULT_BRIDGE_PORT, token = "", refresh = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), refresh ? 195000 : 24000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}/v1/${refresh ? "refresh" : "state"}`, {
      method: refresh ? "POST" : "GET",
      headers,
      body: refresh ? "{}" : undefined,
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "unauthorized" };
    }
    if (!res.ok) {
      return { ok: false, error: `http_${res.status}` };
    }
    return await res.json();
  } catch {
    return { ok: false, error: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

export async function triggerBridgeOrcaRun({ port = DEFAULT_BRIDGE_PORT, token = "", prompt, botName = "白费劲", preset = "daily_all" }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}/v1/orca/run`, {
      method: "POST",
      headers,
      body: JSON.stringify({ prompt, botName, preset }),
      signal: controller.signal,
      cache: "no-store",
      credentials: "omit",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `http_${res.status}`, message: data.message || "" };
    }
    return data;
  } catch {
    return { ok: false, error: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

export function buildWorkbenchFromSources({ workbench, analytics, schedule, nowYmd, localFolderScan }) {
  if (workbench && typeof workbench === "object" && Array.isArray(workbench.studentMatrix)) {
    return workbench;
  }

  const pendingFeedbacks = [];
  const recentFeedbacks = [];
  const hwToAssign = [];
  const hwToGrade = [];
  const hwUnsubmitted = [];
  const mockToAssign = [];
  const mockToGrade = [];
  const mockToReport = [];
  const wbMap = localFolderScan?.whiteboardByStudent || {};

  const studentsById = new Map((schedule?.students || []).map(s => [s.id, s]));

  // Derive lesson-level pending items from schedule signals when present
  if (schedule?.lessons?.length) {
    for (const l of schedule.lessons) {
      if (l.date > nowYmd || (l.endMs && l.endMs > Date.now())) continue;
      const names = l.studentIds.map(id => studentsById.get(id)?.name).filter(Boolean).join("、") || l.displayName;
      const classType = l.isGroup ? "班课" : "1v1";
      const hasWb = l.studentIds.some(id => wbMap[studentsById.get(id)?.name]);
      if (l.signals?.pendingFeedback) {
        pendingFeedbacks.push({
          key: `fb:${l.lessonUid}`,
          date: l.date,
          time: `${l.startTime}–${l.endTime}`,
          student: names,
          classType,
          course: l.courseShort,
          hasWhiteboard: hasWb,
          status: "待提交",
        });
      } else if (l.date === nowYmd && analytics?.feedbacks?.some(f => f.date === l.date && f.status === "已提交" && names.split("、").includes(f.student))) {
        recentFeedbacks.push({
          key: `fb-done:${l.lessonUid}`,
          date: l.date,
          time: `${l.startTime}–${l.endTime}`,
          student: names,
          classType,
          course: l.courseShort,
          hasWhiteboard: hasWb,
          status: "已提交",
        });
      }
      if (l.date === nowYmd && l.signals?.submitted === null && !l.signals?.pendingMark && !analytics?.homeworks?.some(h => h.date === l.date && names.split("、").includes(h.student))) {
        hwToAssign.push({
          key: `hwa:${l.lessonUid}`,
          date: l.date,
          time: `${l.startTime}–${l.endTime}`,
          student: names,
          classType,
          course: l.courseShort,
          hasWhiteboard: hasWb,
        });
      }
      if (l.signals?.pendingMark && !l.signals?.pendingMock) {
        hwToGrade.push({
          key: `hwg:${l.lessonUid}`,
          date: l.date,
          student: names,
          classType,
          name: `${l.date} ${l.courseShort} 课后作业`,
        });
      }
    }
  }

  // Merge richer records from analytics dataset when available
  if (analytics) {
    const seenFb = new Set(pendingFeedbacks.map(f => `${f.date}::${f.student}`));
    for (const f of analytics.feedbacks || []) {
      if (f.date <= nowYmd && f.status === "待提交" && !seenFb.has(`${f.date}::${f.student}`)) {
        seenFb.add(`${f.date}::${f.student}`);
        pendingFeedbacks.push({
          key: `afb:${f.date}:${f.student}`,
          date: f.date,
          time: "",
          student: f.student,
          classType: f.classType,
          course: f.course,
          hasWhiteboard: Boolean(wbMap[f.student]),
          status: "待提交",
        });
      } else if (f.status === "已提交" && recentFeedbacks.length < 10) {
        recentFeedbacks.push({
          key: `afb-done:${f.date}:${f.student}`,
          date: f.date,
          time: "",
          student: f.student,
          classType: f.classType,
          course: f.course,
          hasWhiteboard: Boolean(wbMap[f.student]),
          status: "已提交",
        });
      }
    }

    const seenGrade = new Set(hwToGrade.map(h => `${h.date}::${h.student}`));
    for (const h of analytics.homeworks || []) {
      if (!h.formal) continue;
      if (h.submitted && !h.graded && !seenGrade.has(`${h.date}::${h.student}`)) {
        seenGrade.add(`${h.date}::${h.student}`);
        hwToGrade.push({
          key: `ahwg:${h.date}:${h.student}:${h.name}`,
          date: h.date,
          student: h.student,
          classType: h.classType,
          name: h.name || "正式小测",
        });
      } else if (!h.submitted && hwUnsubmitted.length < 24) {
        hwUnsubmitted.push({
          key: `ahwu:${h.date}:${h.student}:${h.name}`,
          date: h.date,
          student: h.student,
          classType: h.classType,
          name: h.name || "正式小测",
        });
      }
    }

    for (const w of analytics.waitAlerts || []) {
      mockToAssign.push({
        key: `mka:${w.student}:${w.due}`,
        student: w.student,
        due: w.due || "尽快布置",
        className: w.className || "阶段模考",
      });
    }

    for (const m of analytics.mocks || []) {
      const st = String(m.reportStatus || "");
      if (st.includes("待批改")) {
        mockToGrade.push({
          key: `mkg:${m.date}:${m.student}:${m.name}`,
          date: m.date,
          student: m.student,
          name: m.name || "阶段模考",
          examHour: m.examHour,
        });
      } else if (st.includes("待填写")) {
        mockToReport.push({
          key: `mkr:${m.date}:${m.student}:${m.name}`,
          date: m.date,
          student: m.student,
          name: m.name || "阶段模考",
          scoreText: m.score !== null && m.total ? `${m.score}/${m.total} (${m.acc}%)` : "",
        });
      }
    }
  }

  // Build per-student matrix
  const rosterBase = analytics?.roster?.length
    ? analytics.roster
    : (schedule?.students || []).map(s => ({
        name: s.name,
        classType: "1v1",
        system: "学科课程",
        lastLesson: "",
        subRate: null,
        avgAcc: null,
      }));

  const studentMatrix = rosterBase.map(r => {
    const nm = r.name;
    const pFb = pendingFeedbacks.filter(x => x.student.split("、").includes(nm)).length;
    const pHwa = hwToAssign.filter(x => x.student.split("、").includes(nm)).length;
    const pHwg = hwToGrade.filter(x => x.student.split("、").includes(nm)).length;
    const uHw = hwUnsubmitted.filter(x => x.student.split("、").includes(nm)).length;
    const pMk =
      mockToAssign.filter(x => x.student.split("、").includes(nm)).length +
      mockToGrade.filter(x => x.student.split("、").includes(nm)).length +
      mockToReport.filter(x => x.student.split("、").includes(nm)).length;
    return {
      name: nm,
      classType: r.classType || "1v1",
      system: r.system || "学科课程",
      lastLesson: r.lastLesson || "",
      subRate: r.subRate,
      recentAcc: r.lastAcc ?? r.avgAcc ?? null,
      pendingFb: pFb,
      pendingHwAssign: pHwa,
      pendingHwGrade: pHwg,
      unsubmittedHw: uHw,
      pendingMock: pMk,
      whiteboardReady: Boolean(wbMap[nm]),
      totalPending: pFb + pHwa + pHwg + pMk,
    };
  }).sort((a, b) => b.totalPending - a.totalPending || (b.lastLesson || "").localeCompare(a.lastLesson || "") || a.name.localeCompare(b.name));

  if (!studentMatrix.length && !pendingFeedbacks.length && !hwToGrade.length && !mockToAssign.length) {
    return null;
  }

  return {
    updatedAt: analytics?.updatedAt || (schedule?.generatedAt || "").slice(0, 16).replace("T", " "),
    sourceLabel: analytics?.sourceLabel || "同步快照",
    isDemo: Boolean(analytics?.isDemo),
    pendingFeedbacks,
    recentFeedbacks,
    homeworks: {
      toAssign: hwToAssign,
      toGrade: hwToGrade,
      unsubmitted: hwUnsubmitted,
    },
    mocks: {
      toAssign: mockToAssign,
      toGrade: mockToGrade,
      toReport: mockToReport,
    },
    studentMatrix,
  };
}

export function createDemoWorkbenchDataset(nowYmd = "2026-12-24") {
  const demoAnalytics = createDemoAnalyticsDataset();
  return {
    updatedAt: `${nowYmd} 22:30`,
    sourceLabel: "匿名演示样例",
    isDemo: true,
    pendingFeedbacks: [
      { key: "fb:demo-1", date: nowYmd, time: "16:00–18:00", student: "样例学员乙", classType: "1v1", course: "Edexcel IAL", hasWhiteboard: true, status: "待提交" },
    ],
    recentFeedbacks: [
      { key: "fb:demo-2", date: "2026-12-23", time: "13:30–15:30", student: "样例学员甲", classType: "1v1", course: "CAIE A-Level", hasWhiteboard: true, status: "已提交" },
    ],
    homeworks: {
      toAssign: [
        { key: "hwa:demo-1", date: nowYmd, time: "16:00–18:00", student: "样例学员乙", classType: "1v1", course: "Edexcel IAL", hasWhiteboard: true },
      ],
      toGrade: [
        { key: "hwg:demo-1", date: nowYmd, student: "样例学员甲", classType: "1v1", name: "Ch15 卤代烃消去与取代辨析" },
      ],
      unsubmitted: [
        { key: "hwu:demo-1", date: "2026-12-22", student: "样例学员丙", classType: "小班(1v3)", name: "IG 摩尔浓度课后练习" },
      ],
    },
    mocks: {
      toAssign: [
        { key: "mka:demo-1", student: "样例学员乙", due: "2026-12-28 20:00", className: "IAL U4 阶段模考" },
      ],
      toGrade: [],
      toReport: [
        { key: "mkr:demo-1", date: "2026-12-18", student: "样例学员乙", name: "IAL U4 阶段模考", scoreText: "39/50 (78%)" },
      ],
    },
    studentMatrix: demoAnalytics.roster.map((r, i) => ({
      name: r.name,
      classType: r.classType,
      system: r.system,
      lastLesson: r.lastLesson,
      subRate: r.subRate,
      recentAcc: r.lastAcc,
      pendingFb: i === 1 ? 1 : 0,
      pendingHwAssign: i === 1 ? 1 : 0,
      pendingHwGrade: i === 0 ? 1 : 0,
      unsubmittedHw: i === 2 ? 1 : 0,
      pendingMock: i === 1 ? 2 : 0,
      whiteboardReady: i <= 1,
      totalPending: i === 1 ? 4 : i === 0 ? 1 : 0,
    })),
  };
}

export function buildOrcaRunPrompt({ preset, wb, selectedKeys, teacherNote, nowYmd }) {
  const noteLine = teacherNote?.trim() ? `\n教师补充叮嘱：${teacherNote.trim()}` : "";
  if (preset === "grade_only") {
    const hwCount = wb?.homeworks?.toGrade?.length || 0;
    const mkCount = wb?.mocks?.toGrade?.length || 0;
    return `请执行今日教学工作台【待批改专项 run】（基准日期 ${nowYmd}）：先跑一次 recon 与 grade-fetch-batch，按工作台执行清单将待批作业（当前 ${hwCount} 份）与待批模考（当前 ${mkCount} 份）直派执行岗完成旋正核对、0-token 门禁、提交与服务端回读，最后汇总极简回执（勿顺手跑台账构建或开 swarm）。${noteLine}`;
  }
  if (preset === "post_class") {
    const fbCount = wb?.pendingFeedbacks?.length || 0;
    const hwaCount = wb?.homeworks?.toAssign?.length || 0;
    return `请执行今日教学工作台【课后作业与授课反馈 run】（基准日期 ${nowYmd}）：先跑一次 recon 扫描当日板书切片与本地 OCR，对已结束课次（待发作业 ${hwaCount} 节、待交反馈 ${fbCount} 节）按图/文分流完成板书对齐组卷、0-token 门禁与反馈串行提交回读，最后汇总极简回执。${noteLine}`;
  }
  if (preset === "selected" && selectedKeys?.size) {
    const items = [];
    for (const f of wb?.pendingFeedbacks || []) if (selectedKeys.has(f.key)) items.push(`授课反馈：${f.student} (${f.date} ${f.course})`);
    for (const h of wb?.homeworks?.toAssign || []) if (selectedKeys.has(h.key)) items.push(`布置课后作业：${h.student} (${h.date} ${h.course})`);
    for (const h of wb?.homeworks?.toGrade || []) if (selectedKeys.has(h.key)) items.push(`批改作业：${h.student}《${h.name}》`);
    for (const m of wb?.mocks?.toAssign || []) if (selectedKeys.has(m.key)) items.push(`待布置模考：${m.student}（${m.className}，截止 ${m.due}）`);
    for (const m of wb?.mocks?.toGrade || []) if (selectedKeys.has(m.key)) items.push(`批改模考：${m.student}《${m.name}》`);
    for (const m of wb?.mocks?.toReport || []) if (selectedKeys.has(m.key)) items.push(`填写模考报告：${m.student}《${m.name}》`);
    if (items.length) {
      return `请按教学工作台执行清单定向处理以下勾选任务（基准日期 ${nowYmd}）：\n- ${items.join("\n- ")}\n先做一次 recon 预检，按规范过门禁、串行提交并服务端回读，汇总极简回执。${noteLine}`;
    }
  }
  if (preset !== "daily_all") return "";
  return `请执行教学工作台【日常全量 run】（基准日期 ${nowYmd}）：按工作台执行清单先跑一次 recon 预检今日已上课次板书、待交反馈、待批作业/模考与待填模考报告；常规单按图/文分流直派执行岗完成组卷/批改/反馈/报告、0-token 门禁校验与同账号串行提交回读（遇需确认的空正确率或未定模考范围先停下询问；勿顺手跑台账构建或开 swarm），完成后给极简回执。${noteLine}`;
}

export async function scanLocalDirectoryFiles(fileListOrEntries, nowYmd) {
  const folderSet = new Set();
  const whiteboardByStudent = {};
  let parsedAnalytics = null;
  let parsedSchedule = null;

  const mmdd1 = `${Number(nowYmd.slice(5, 7))}.${Number(nowYmd.slice(8, 10))}`;
  const mmdd2 = `${nowYmd.slice(5, 7)}.${nowYmd.slice(8, 10)}`;

  for (const item of fileListOrEntries) {
    const rel = String(item.relativePath || item.webkitRelativePath || item.name || "");
    const parts = rel.split("/").filter(Boolean);
    // webkitRelativePath starts with root folder name, showDirectoryPicker starts with child folder name
    const firstDir = item.fromPicker ? parts[0] : parts[1];
    if ((rel.endsWith("/") || parts.length > (item.fromPicker ? 1 : 2)) && firstDir && !firstDir.startsWith(".") && firstDir !== "Files" && firstDir !== "-") {
      folderSet.add(firstDir);
      const sub = (item.fromPicker ? parts[1] : parts[2]) || "";
      const fileName = parts.at(-1) || "";
      if ([mmdd1, mmdd2].some(md => sub.startsWith(md) && !/^[0-9]/.test(sub.slice(md.length))) && /\.(png|jpg|jpeg|webp|pdf)$/i.test(fileName)) {
        const head = firstDir.split("-")[0].trim();
        for (const stu of head.split("&")) {
          if (stu.trim()) whiteboardByStudent[stu.trim()] = true;
        }
      }
    }
    const base = (parts.at(-1) || "").toLowerCase();
    if (base === "full_student_data.json" && item.getFile) {
      try {
        const f = await item.getFile();
        const raw = JSON.parse(await f.text());
        parsedAnalytics = raw;
      } catch { /* ignore */ }
    } else if (!parsedAnalytics && base.endsWith(".html") && base.includes("看板") && item.getFile) {
      try {
        const f = await item.getFile();
        const raw = extractDashboardJsonFromHtml(await f.text());
        parsedAnalytics = raw;
      } catch { /* ignore */ }
    } else if (!parsedSchedule && base === "schedule.json" && item.getFile) {
      try {
        const f = await item.getFile();
        const raw = JSON.parse(await f.text());
        if (Array.isArray(raw?.lessons) && Array.isArray(raw?.windowDays)) parsedSchedule = raw;
      } catch { /* ignore */ }
    }
  }

  if (parsedAnalytics) {
    parsedAnalytics = normalizeAnalyticsDataset(parsedAnalytics, [...folderSet]);
  }

  return {
    folderNames: [...folderSet].sort(),
    whiteboardByStudent,
    analytics: parsedAnalytics,
    schedule: parsedSchedule,
  };
}

export async function pickLocalStudentDirectory(nowYmd) {
  if (typeof window.showDirectoryPicker === "function") {
    const dirHandle = await window.showDirectoryPicker({ mode: "read" });
    const entries = [];
    async function walk(handle, prefix, depth) {
      if (depth > 3) return;
      for await (const [name, child] of handle.entries()) {
        if (name.startsWith(".")) continue;
        const rel = prefix ? `${prefix}/${name}` : name;
        if (child.kind === "file") {
          entries.push({
            fromPicker: true,
            relativePath: rel,
            name,
            getFile: () => child.getFile(),
          });
        } else if (child.kind === "directory") {
          entries.push({ fromPicker: true, relativePath: `${rel}/`, name });
          if (name !== "node_modules" && name !== "quiz_bank_cache") {
            await walk(child, rel, depth + 1);
          }
        }
      }
    }
    await walk(dirHandle, "", 0);
    return await scanLocalDirectoryFiles(entries, nowYmd);
  }
  return null;
}

export function generateStandaloneTeacherBridgePy(customBotName = "") {
  const currentOrigin = (typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null")
    ? window.location.origin
    : "";
  const originList = currentOrigin ? JSON.stringify([currentOrigin]) : "[]";
  const defaultBot = String(customBotName || "").trim() || "教学助手";
  const botLiteral = JSON.stringify(defaultBot);
  return `#!/usr/bin/env python3
"""苏悦 12F 教师本机工作台桥接脚本 (127.0.0.1:18765)

用途：
1. 读取本人学生目录的课表与学情文件。已安装同步工具可用 --sync-dir 指定其 scripts 目录读取已登录的工作台。
2. 供网页端实时展示你自己的工作台任务与学生学情统计；
3. 支持网页端点击「一键 Run」时自动唤醒你电脑上的 Orca 智能体执行任务。

运行方式：
  python3 ~/Downloads/suyue_teacher_bridge.py --student-root ~/Desktop/Student --bot ${defaultBot}
"""
from __future__ import annotations
import argparse, datetime as dt, http.server, json, os, secrets, shutil, subprocess, sys
from pathlib import Path

ALLOWED_ORIGINS = set(${originList}) | {"http://127.0.0.1:8000", "http://localhost:8000"}

def find_orca() -> str | None:
    app_bin = Path("/Applications/Orca.app/Contents/Resources/bin/orca")
    if app_bin.is_file():
        return str(app_bin)
    return shutil.which("orca")

def list_orca_agents(orca_bin: str | None) -> list[dict]:
    if not orca_bin:
        return []
    try:
        out = subprocess.check_output([orca_bin, "agent", "list", "--json"], text=True, timeout=6, stderr=subprocess.DEVNULL)
        return json.loads(out).get("result", {}).get("agents", [])
    except Exception:
        return []

def scan_student_root(root: Path, today_ymd: str) -> dict:
    folders, wb = [], {}
    mmdd_short = f"{int(today_ymd[5:7])}.{int(today_ymd[8:10])}"
    mmdd_pad = f"{today_ymd[5:7]}.{today_ymd[8:10]}"
    analytics = None
    if root.is_dir():
        for child in sorted(root.iterdir()):
            if not child.is_dir() or child.name.startswith(".") or child.name in {"Files", "-"}:
                continue
            folders.append(child.name)
            head = child.name.split("-", 1)[0].strip()
            for sub in child.iterdir():
                if sub.is_dir() and (sub.name.startswith(mmdd_short) or sub.name.startswith(mmdd_pad)):
                    if any(p.suffix.lower() in {".png", ".jpg", ".jpeg", ".pdf"} for p in sub.iterdir() if p.is_file()):
                        for stu in head.split("&"):
                            if stu.strip():
                                wb[stu.strip()] = True
        ledger_json = root / "Files/AI工具与缓存/ledger_data/full_student_data.json"
        if ledger_json.is_file():
            try:
                analytics = json.loads(ledger_json.read_text(encoding="utf-8"))
            except Exception:
                pass
    schedule = None
    if (root / "schedule.json").is_file():
        try:
            schedule = json.loads((root / "schedule.json").read_text(encoding="utf-8"))
            for private in ("localBridge", "preferenceSync"):
                schedule.pop(private, None)
        except Exception:
            schedule = None
    return {"folders": folders, "whiteboardByStudent": wb, "rawAnalytics": analytics, "schedule": schedule}

def main() -> int:
    ap = argparse.ArgumentParser(description="苏悦 12F 教师本机桥接服务")
    ap.add_argument("--port", type=int, default=18765)
    ap.add_argument("--student-root", type=Path, default=Path.home() / "Desktop" / "Student")
    ap.add_argument("--sync-dir", type=Path, help="可选，本人安装的课表同步工具 scripts 目录")
    ap.add_argument("--bot", default=${botLiteral}, help="Orca 目标 Bot 或会话标题")
    ap.add_argument("--token", default="", help="可选固定访问口令（留空则自动生成）")
    args = ap.parse_args()

    sync = None
    if args.sync_dir:
        if not (args.sync_dir / "sync_schedule.py").is_file():
            ap.error("未找到本人安装的 sync_schedule.py")
        sys.path.insert(0, str(args.sync_dir.resolve()))
        import sync_schedule as sync
    token = args.token.strip() or secrets.token_urlsafe(18)
    orca_bin = find_orca()
    print("=" * 62)
    print("苏悦 12F 本机桥接服务已启动（仅本机 127.0.0.1 可访问）")
    print(f"  端口: 127.0.0.1:{args.port}")
    print(f"  学生目录: {args.student_root}")
    print(f"  Orca CLI: {'已就绪 (' + orca_bin + ')' if orca_bin else '未检测到 /Applications/Orca.app'}")
    print(f"  配对令牌 (填入网页接入面板): {token}")
    print("=" * 62, flush=True)

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def _origin(self) -> str | None:
            orig = (self.headers.get("Origin") or "").rstrip("/")
            if not orig:
                return None
            if orig in ALLOWED_ORIGINS or orig.startswith(("http://127.0.0.1:", "http://localhost:")):
                return orig
            return None
        def _send(self, code: int, obj: dict):
            orig = self._origin()
            self.send_response(code)
            if orig:
                self.send_header("Access-Control-Allow-Origin", orig)
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
                self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if code != 204:
                self.wfile.write(json.dumps(obj, ensure_ascii=False).encode("utf-8"))
        def _authed(self) -> bool:
            return self.headers.get("Authorization") == f"Bearer {token}"
        def do_OPTIONS(self):
            self._send(204, {})
        def do_GET(self):
            if not self._origin() or not self._authed():
                return self._send(403, {"ok": False, "error": "unauthorized"})
            if self.path == "/v1/health":
                agents = list_orca_agents(orca_bin)
                target = next((a for a in agents if a.get("title") == args.bot or a.get("workspace") == args.bot), None)
                return self._send(200, {
                    "ok": True, "mode": "teacher", "orcaInstalled": bool(orca_bin),
                    "orcaBotReady": bool(target), "orcaState": target.get("state") if target else None,
                    "studentRootExists": args.student_root.is_dir(), "requiresToken": True,
                })
            if self.path == "/v1/state":
                today = dt.datetime.now().strftime("%Y-%m-%d")
                scan = scan_student_root(args.student_root, today)
                if sync and self.command == "POST":
                    try:
                        payload = sync.fetch_live_payload(timeout=180)
                        scan["schedule"] = sync.build_schedule(payload, student_root=args.student_root)
                        scan["rawAnalytics"] = scan["schedule"].get("analytics") or scan["rawAnalytics"]
                        Handler.latest = scan["schedule"]
                    except Exception:
                        return self._send(503, {"ok": False, "error": "workbench_unavailable"})
                elif sync and hasattr(Handler, "latest"):
                    scan["schedule"] = Handler.latest
                agents = list_orca_agents(orca_bin)
                return self._send(200, {
                    "ok": True, "updatedAt": dt.datetime.now().strftime("%Y-%m-%d %H:%M"),
                    "folderNames": scan["folders"], "whiteboardByStudent": scan["whiteboardByStudent"],
                    "analytics": scan["rawAnalytics"], "schedule": scan["schedule"],
                    "orcaAgents": [{"title": a.get("title"), "workspace": a.get("workspace"), "state": a.get("state")} for a in agents if args.bot in (a.get("title"), a.get("workspace"))],
                })
            self._send(404, {"ok": False, "error": "not_found"})
        def do_POST(self):
            if not self._origin() or not self._authed():
                return self._send(401, {"ok": False, "error": "unauthorized"})
            length = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(length).decode("utf-8") or "{}") if length else {}
            if self.path == "/v1/refresh":
                self.path = "/v1/state"
                return self.do_GET()
            if self.path == "/v1/orca/run":
                if not orca_bin:
                    return self._send(503, {"ok": False, "error": "orca_missing", "message": "未检测到 Orca 客户端"})
                bot = args.bot
                if body.get("botName") != bot:
                    return self._send(400, {"ok": False, "message": "请使用启动时指定的 Orca 名称"})
                prompt = str(body.get("prompt") or "").strip()
                if not prompt or prompt.startswith("-"):
                    return self._send(400, {"ok": False, "error": "empty_prompt"})
                opened = subprocess.run([orca_bin, "open", "--new-window", "--bot", bot], capture_output=True, timeout=10)
                if opened.returncode:
                    return self._send(502, {"ok": False, "message": "无法打开指定的 Orca 窗口"})
                agents = list_orca_agents(orca_bin)
                matches = [a for a in agents if a.get("kind") == "chat" and bot in (a.get("title"), a.get("workspace"))]
                target = matches[0] if len(matches) == 1 else None
                if not target or not target.get("orcaSessionId"):
                    return self._send(404, {"ok": False, "error": "bot_not_found", "message": f"已在 Orca 尝试打开 {bot}，请确认已创建同名会话后重试"})
                sid = f"orca_session_id:{target['orcaSessionId']}"
                proc = subprocess.run([orca_bin, "agent", "send", sid, prompt, "--json"], text=True, capture_output=True, timeout=12)
                if proc.returncode != 0:
                    return self._send(502, {"ok": False, "error": "send_failed", "message": "投递失败，请在 Orca 中核对"})
                return self._send(200, {"ok": True, "bot": bot, "sessionId": target["orcaSessionId"], "message": f"已打开 Orca「{bot}」并投递任务"})
            self._send(404, {"ok": False, "error": "not_found"})

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        return 0

if __name__ == "__main__":
    raise SystemExit(main())
`;
}

export function downloadTeacherBridgeScript(customBotName = "") {
  const blob = new Blob([generateStandaloneTeacherBridgePy(customBotName)], { type: "text/x-python;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "suyue_teacher_bridge.py";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function renderWorkbenchView(root, {
  el, icon, wb, bridgeInfo, viewState, nowYmd, topSlot = null,
  onUpdateState, onRunOrca, onRefreshBridge, onOpenSetup, onLoadDemo, onOpenStudentAnalytics,
}) {
  const ui = viewState;
  root.replaceChildren();

  const bridgeConnected = Boolean(bridgeInfo?.reachable && bridgeInfo?.authenticated);
  const orcaBotLabel = bridgeInfo?.botName || "白费劲";
  const orcaAgents = bridgeInfo?.orcaAgents || [];
  const mainBot = orcaAgents.find(a => a.title === orcaBotLabel || a.workspace === orcaBotLabel);
  const preset = ui.preset || "daily_all";
  const selectedKeys = ui.selectedKeys || new Set();
  const hasNote = Boolean(ui.teacherNote && ui.teacherNote.trim());
  const noteOpen = Boolean(ui.noteOpen || hasNote);

  const statusTip = bridgeConnected
    ? `本机桥接 · ${orcaBotLabel}${mainBot?.state === "working" ? "（运行中）" : "（就绪）"}`
    : wb
      ? `${wb.sourceLabel || "快照"}${wb.updatedAt ? " · " + wb.updatedAt : ""}`
      : "未接入数据源";

  const presets = [
    ["daily_all", "全量"],
    ["post_class", "作业+反馈"],
    ["grade_only", "仅待批"],
    ["selected", `已选(${selectedKeys.size})`],
  ];

  // Stage 1: Single-row minimalist action bar (Augustas editorial clarity)
  const actionBar = el("header", { class: "wb-action-bar", "aria-label": "工作台操作栏" }, [
    el("div", { class: "wb-bar-primary" }, [
      el("span", {
        class: "wb-status-dot" + (bridgeConnected ? " is-live" : ""),
        title: statusTip,
        "aria-label": statusTip,
      }),
      el("button", {
        type: "button",
        class: "wb-run-btn",
        disabled: Boolean(ui.running || wb?.isDemo || !wb || (preset === "selected" && !selectedKeys.size)),
        title: `在 Orca「${orcaBotLabel}」执行`,
        onClick: () => onRunOrca({ preset, teacherNote: ui.teacherNote || "", copyOnly: false }),
      }, [icon("play", 13), ui.running ? "运行中…" : "一键 Run"]),
      el("div", { class: "wb-preset-seg", role: "group", "aria-label": "运行范围" },
        presets.map(([id, label]) => el("button", {
          type: "button",
          class: "wb-preset-pill" + (preset === id ? " is-active" : ""),
          "aria-pressed": String(preset === id),
          onClick: () => onUpdateState({ preset: id }),
          text: label,
        }))
      ),
    ]),
    el("div", { class: "wb-bar-tools" }, [
      el("button", {
        type: "button",
        class: "wb-tool-btn" + (noteOpen ? " is-active" : "") + (hasNote ? " has-dot" : ""),
        title: "补充备注",
        "aria-expanded": String(noteOpen),
        onClick: () => onUpdateState({ noteOpen: !ui.noteOpen }),
        text: "备注",
      }),
      el("button", {
        type: "button",
        class: "wb-tool-btn",
        title: "复制指令",
        onClick: () => onRunOrca({ preset, teacherNote: ui.teacherNote || "", copyOnly: true }),
        text: "复制",
      }),
      el("button", {
        type: "button",
        class: "wb-icon-btn" + (ui.refreshing ? " is-spinning" : ""),
        disabled: Boolean(ui.refreshing),
        title: ui.refreshing ? "扫描中…" : "实时扫描",
        "aria-label": "实时扫描",
        onClick: onRefreshBridge,
      }, [icon("refresh", 15)]),
      el("button", {
        type: "button",
        class: "wb-icon-btn",
        title: "数据源与接入",
        "aria-label": "数据源与接入",
        onClick: onOpenSetup,
      }, [icon("upload", 15)]),
    ]),
  ]);

  const noteBar = noteOpen ? el("div", { class: "wb-note-bar" }, [
    el("input", {
      type: "text",
      class: "wb-note-input",
      placeholder: "补充备注（如模考范围、课堂叮嘱）…",
      "aria-label": "补充备注",
      value: ui.teacherNote || "",
      onInput: e => { ui.teacherNote = e.target.value; },
    }),
    hasNote ? el("button", {
      type: "button",
      class: "wb-note-clear",
      "aria-label": "清除备注",
      onClick: () => onUpdateState({ teacherNote: "", noteOpen: false }),
    }, [icon("close", 13)]) : null,
  ]) : null;

  const scroll = el("div", { class: "wb-scroll" });
  root.append(...[topSlot, actionBar, noteBar, scroll].filter(Boolean));

  // Optional single-line live status or demo tag (keywords only, no paragraphs)
  if (wb?.isDemo || ui.lastRunReceipt || mainBot?.state === "working") {
    scroll.append(el("div", { class: "wb-micro-meta" }, [
      wb?.isDemo ? el("span", { class: "wb-meta-tag", text: "演示样例" }) : null,
      wb?.isDemo ? el("button", { type: "button", class: "wb-inline-link", onClick: onOpenSetup, text: "接入真实数据" }) : null,
      mainBot?.state === "working" ? el("span", { class: "wb-agent-pill is-working", text: `${orcaBotLabel} 运行中` }) : null,
      ui.lastRunReceipt ? el("span", { class: "wb-receipt-text", text: ui.lastRunReceipt }) : null,
    ]));
  }

  if (!wb) {
    scroll.append(
      el("section", { class: "wb-guide-card" }, [
        el("h2", { text: "接入工作台数据源" }),
        el("div", { class: "wb-req-grid" }, [
          el("div", { class: "wb-req-item" }, [
            el("strong", { text: "本机桥接" }),
            el("span", { text: "127.0.0.1 实时扫描 + Orca 一键派单" }),
          ]),
          el("div", { class: "wb-req-item" }, [
            el("strong", { text: "本地目录" }),
            el("span", { text: "直读学生文件夹、板书与学情 JSON" }),
          ]),
        ]),
        el("div", { class: "wb-guide-actions" }, [
          el("button", { type: "button", class: "wb-primary-btn", onClick: onOpenSetup }, ["数据源接入"]),
          el("button", { type: "button", class: "wb-ghost-btn", onClick: downloadTeacherBridgeScript }, ["下载桥接 (.py)"]),
          el("button", { type: "button", class: "wb-ghost-btn", onClick: onLoadDemo }, ["载入匿名样例体验"]),
        ]),
      ])
    );
    return;
  }

  const fbPending = wb.pendingFeedbacks?.length || 0;
  const hwAssignCount = wb.homeworks?.toAssign?.length || 0;
  const hwGradeCount = wb.homeworks?.toGrade?.length || 0;
  const hwPending = hwAssignCount + hwGradeCount;
  const mkAssignCount = wb.mocks?.toAssign?.length || 0;
  const mkGradeCount = wb.mocks?.toGrade?.length || 0;
  const mkReportCount = wb.mocks?.toReport?.length || 0;
  const mkTotalPending = mkAssignCount + mkGradeCount + mkReportCount;
  const stuCount = wb.studentMatrix?.length || 0;
  const allPending = fbPending + hwPending + mkTotalPending;

  // Stage 2: Compact 4-item keyword metric filter strip (+ All toggle)
  const sectionTab = ui.sectionTab || "all";
  const metricItems = [
    { id: "all", label: "全部", count: allPending, pending: allPending > 0 },
    { id: "feedback", label: "反馈", count: fbPending, pending: fbPending > 0 },
    { id: "homework", label: "作业", count: hwPending, pending: hwPending > 0 },
    { id: "mock", label: "模考", count: mkTotalPending, pending: mkTotalPending > 0 },
    { id: "students", label: "学生", count: stuCount, pending: false },
  ];

  scroll.append(
    el("div", { class: "wb-metric-strip", role: "tablist", "aria-label": "任务筛选" },
      metricItems.map(item => el("button", {
        type: "button",
        role: "tab",
        class: "wb-metric-btn" + (sectionTab === item.id ? " is-active" : "") + (item.pending ? " has-pending" : ""),
        "aria-selected": String(sectionTab === item.id),
        "data-wb-filter": item.id,
        onClick: () => onUpdateState({ sectionTab: item.id }),
      }, [
        el("span", { class: "wb-metric-lbl", text: item.label }),
        el("strong", { class: "wb-metric-num tabular", text: String(item.count) }),
      ]))
    )
  );

  const toggleTaskKey = (key) => {
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onUpdateState({ selectedKeys: next, preset: next.size ? "selected" : ui.preset });
  };

  const renderTaskRow = ({ key, badgeText, badgeTone, title, meta, extra, selectable = true, studentName }) => {
    const checked = selectedKeys.has(key);
    return el("div", { class: "wb-task-row" + (checked ? " is-checked" : "") }, [
      selectable ? el("input", {
        type: "checkbox",
        class: "wb-task-check",
        checked: checked ? "checked" : null,
        "aria-label": `勾选 ${title}`,
        onChange: () => toggleTaskKey(key),
      }) : el("span", { class: "wb-check-spacer", "aria-hidden": "true" }),
      el("div", { class: "wb-task-main" }, [
        el("strong", { text: title }),
        meta ? el("span", { class: "wb-task-meta tabular", text: meta }) : null,
      ]),
      el("div", { class: "wb-task-tags" }, [
        extra ? el("span", { class: "wb-kw-chip is-wb", text: extra }) : null,
        el("span", { class: `ana-badge ${badgeTone}`, text: badgeText }),
        studentName && onOpenStudentAnalytics ? el("button", {
          type: "button",
          class: "wb-row-link",
          onClick: () => onOpenStudentAnalytics(studentName),
          text: "学情",
        }) : null,
      ]),
    ]);
  };

  // Stage 3: Clean task list or per-student matrix
  const groups = [];

  if (sectionTab === "all" || sectionTab === "feedback") {
    const rows = [
      ...(wb.pendingFeedbacks || []).map(f => renderTaskRow({
        key: f.key,
        badgeText: "待交",
        badgeTone: "is-warn",
        title: `${f.student} · ${f.course || "课程"}`,
        meta: [f.date?.slice(5), f.time].filter(Boolean).join(" "),
        extra: f.hasWhiteboard ? "板书✓" : "",
        studentName: f.student.split("、")[0],
      })),
      ...(sectionTab === "feedback" ? (wb.recentFeedbacks || []).slice(0, 8).map(f => renderTaskRow({
        key: f.key,
        badgeText: "已交",
        badgeTone: "is-good",
        title: `${f.student} · ${f.course || "课程"}`,
        meta: [f.date?.slice(5), f.time].filter(Boolean).join(" "),
        selectable: false,
        studentName: f.student.split("、")[0],
      })) : []),
    ];
    if (rows.length || sectionTab === "feedback") {
      groups.push(el("section", { class: "wb-group" }, [
        el("div", { class: "wb-group-head" }, [
          el("span", { text: "反馈" }),
          el("small", { class: "tabular", text: `${fbPending}` }),
        ]),
        rows.length ? el("div", { class: "wb-task-list" }, rows)
          : el("p", { class: "wb-empty-line", text: "暂无待交反馈" }),
      ]));
    }
  }

  if (sectionTab === "all" || sectionTab === "homework") {
    const rows = [
      ...(wb.homeworks?.toGrade || []).map(h => renderTaskRow({
        key: h.key,
        badgeText: "待批",
        badgeTone: "is-warn",
        title: `${h.student} · ${h.name}`,
        meta: h.date?.slice(5) || "",
        studentName: h.student.split("、")[0],
      })),
      ...(wb.homeworks?.toAssign || []).map(h => renderTaskRow({
        key: h.key,
        badgeText: "待发",
        badgeTone: "is-mid",
        title: `${h.student} · ${h.course}`,
        meta: [h.date?.slice(5), h.time].filter(Boolean).join(" "),
        extra: h.hasWhiteboard ? "板书✓" : "",
        studentName: h.student.split("、")[0],
      })),
      ...(sectionTab === "homework" ? (wb.homeworks?.unsubmitted || []).map(h => renderTaskRow({
        key: h.key,
        badgeText: "未交",
        badgeTone: "is-muted",
        title: `${h.student} · ${h.name}`,
        meta: h.date?.slice(5) || "",
        selectable: false,
        studentName: h.student.split("、")[0],
      })) : []),
    ];
    if (rows.length || sectionTab === "homework") {
      groups.push(el("section", { class: "wb-group" }, [
        el("div", { class: "wb-group-head" }, [
          el("span", { text: "作业" }),
          el("small", { class: "tabular", text: `${hwPending}` }),
        ]),
        rows.length ? el("div", { class: "wb-task-list" }, rows)
          : el("p", { class: "wb-empty-line", text: "暂无待办作业" }),
      ]));
    }
  }

  if (sectionTab === "all" || sectionTab === "mock") {
    const rows = [
      ...(wb.mocks?.toAssign || []).map(m => renderTaskRow({
        key: m.key,
        badgeText: "待发",
        badgeTone: "is-warn",
        title: `${m.student} · ${m.className}`,
        meta: m.due ? `截止 ${m.due.slice(5)}` : "",
        studentName: m.student,
      })),
      ...(wb.mocks?.toGrade || []).map(m => renderTaskRow({
        key: m.key,
        badgeText: "待批",
        badgeTone: "is-warn",
        title: `${m.student} · ${m.name}`,
        meta: m.date?.slice(5) || "",
        studentName: m.student,
      })),
      ...(wb.mocks?.toReport || []).map(m => renderTaskRow({
        key: m.key,
        badgeText: "待填",
        badgeTone: "is-mid",
        title: `${m.student} · ${m.name}`,
        meta: [m.date?.slice(5), m.scoreText].filter(Boolean).join(" · "),
        studentName: m.student,
      })),
    ];
    if (rows.length || sectionTab === "mock") {
      groups.push(el("section", { class: "wb-group" }, [
        el("div", { class: "wb-group-head" }, [
          el("span", { text: "模考" }),
          el("small", { class: "tabular", text: `${mkTotalPending}` }),
        ]),
        rows.length ? el("div", { class: "wb-task-list" }, rows)
          : el("p", { class: "wb-empty-line", text: "暂无待办模考" }),
      ]));
    }
  }

  if (sectionTab === "all" && !groups.length) {
    groups.push(el("div", { class: "wb-all-clear" }, [
      el("span", { text: "当前无待办事项" }),
      el("button", {
        type: "button",
        class: "wb-inline-link",
        onClick: () => onUpdateState({ sectionTab: "students" }),
        text: `查看 ${stuCount} 位学生状态 →`,
      }),
    ]));
  }

  if (groups.length) {
    scroll.append(el("div", { class: "wb-list-panel" }, groups));
  }

  if (sectionTab === "students") {
    const table = el("table", { class: "ana-table tabular" }, [
      el("thead", {}, [
        el("tr", {}, [
          "学生", "体系", "板书", "反馈", "作业(发/批/未)", "模考", "提交率", "正确率", "最近上课",
        ].map((h, idx) => el("th", { class: idx <= 1 ? "is-left" : "", text: h }))),
      ]),
      el("tbody", {}, (wb.studentMatrix || []).map(s => el("tr", {
        class: "is-clickable",
        onClick: () => onOpenStudentAnalytics?.(s.name),
      }, [
        el("td", { class: "is-left" }, [el("strong", { text: s.name })]),
        el("td", { class: "is-left ana-cell-muted", text: `${s.classType} · ${s.system}` }),
        el("td", {}, [
          s.whiteboardReady
            ? el("span", { class: "ana-badge is-good", text: "就绪" })
            : el("span", { class: "ana-cell-muted", text: "—" }),
        ]),
        el("td", {}, [
          s.pendingFb
            ? el("span", { class: "ana-badge is-warn", text: `${s.pendingFb}` })
            : el("span", { class: "ana-badge is-good", text: "清" }),
        ]),
        el("td", { text: `${s.pendingHwAssign}/${s.pendingHwGrade}/${s.unsubmittedHw}` }),
        el("td", {}, [
          s.pendingMock
            ? el("span", { class: "ana-badge is-mid", text: `${s.pendingMock}` })
            : el("span", { class: "ana-cell-muted", text: "0" }),
        ]),
        el("td", {}, [
          s.subRate !== null && s.subRate !== undefined
            ? el("span", { class: `ana-badge ${s.subRate >= 75 ? "is-good" : "is-mid"}`, text: `${s.subRate}%` })
            : el("span", { class: "ana-cell-muted", text: "—" }),
        ]),
        el("td", {}, [
          s.recentAcc !== null && s.recentAcc !== undefined
            ? el("span", { class: `ana-badge ${s.recentAcc >= 80 ? "is-good" : s.recentAcc >= 60 ? "is-mid" : "is-warn"}`, text: `${s.recentAcc}%` })
            : el("span", { class: "ana-cell-muted", text: "—" }),
        ]),
        el("td", { class: "ana-cell-muted", text: s.lastLesson ? s.lastLesson.slice(5) : "—" }),
      ]))),
    ]);
    scroll.append(el("section", { class: "wb-list-panel wb-student-panel" }, [
      el("div", { class: "ana-table-wrap" }, [table]),
    ]));
  }
}

export function openTeacherSetupDialog({
  appRoot, el, icon, bridgeConfig, bridgeInfo, localFolderScan, guestMode, nowYmd,
  onConnectBridge, onDirectoryLoaded, onFileLoaded, onLoadDemo,
}) {
  const existing = appRoot.querySelector(".wb-setup-dialog");
  if (existing) existing.remove();

  const portInput = el("input", {
    type: "number", class: "wb-setup-input", value: String(bridgeConfig.port || DEFAULT_BRIDGE_PORT),
    "aria-label": "本机桥接端口",
  });
  const tokenInput = el("input", {
    type: "password", class: "wb-setup-input", value: bridgeConfig.token || "",
    placeholder: "本机桥接配对令牌（解锁主站课表后自动填入，其他老师填脚本终端输出的令牌）",
    "aria-label": "本机桥接令牌",
  });
  const botInput = el("input", {
    type: "text", class: "wb-setup-input", value: bridgeConfig.botName || (guestMode ? "" : "白费劲"),
    placeholder: guestMode ? "填写你的 Orca 会话名称（如：教学助手）" : "Orca 目标会话名称（默认：白费劲）",
    "aria-label": "Orca 会话名称",
  });
  if (!guestMode && bridgeConfig.token) {
    tokenInput.value = "";
    tokenInput.removeAttribute("value");
    tokenInput.placeholder = "随课表自动配对";
    for (const input of [botInput, portInput, tokenInput]) input.disabled = true;
  }
  const statusMsg = el("p", { class: "wb-setup-msg", role: "status", text: "" });

  // Hidden file & directory fallback inputs
  const fileInput = el("input", {
    type: "file",
    accept: ".json,.html",
    hidden: true,
    onChange: async (ev) => {
      const f = ev.target.files?.[0];
      if (!f) return;
      try {
        const text = await f.text();
        let parsed = null;
        let sched = null;
        if (f.name.toLowerCase().endsWith(".html")) {
          parsed = normalizeAnalyticsDataset(extractDashboardJsonFromHtml(text));
        } else {
          const obj = JSON.parse(text);
          if (Array.isArray(obj?.lessons) && Array.isArray(obj?.windowDays)) {
            sched = obj;
          }
          parsed = normalizeAnalyticsDataset(obj.analytics || obj);
        }
        if (!parsed && !sched) throw new Error("unrecognized_file");
        onFileLoaded({ analytics: parsed, schedule: sched, fileName: f.name });
        dialog.close();
      } catch {
        statusMsg.textContent = "未能识别该文件，请选择 full_student_data.json、学生学情看板.html 或标准课表 JSON。";
      }
    },
  });

  const dirInput = el("input", {
    type: "file",
    webkitdirectory: "",
    multiple: true,
    hidden: true,
    onChange: async (ev) => {
      const files = [...(ev.target.files || [])].map(f => ({
        fromPicker: false,
        webkitRelativePath: f.webkitRelativePath,
        name: f.name,
        getFile: async () => f,
      }));
      if (!files.length) return;
      statusMsg.textContent = "正在本地解析目录结构…";
      const result = await scanLocalDirectoryFiles(files, nowYmd);
      onDirectoryLoaded(result);
      dialog.close();
    },
  });

  const checkPill = (ok, label, detail) => el("div", { class: "wb-diag-row" }, [
    el("span", { class: `ana-badge ${ok ? "is-good" : "is-mid"}`, text: ok ? "已就绪" : "待配置" }),
    el("strong", { text: label }),
    el("span", { class: "wb-diag-detail", text: detail }),
  ]);

  const bridgeOk = Boolean(bridgeInfo?.reachable && bridgeInfo?.authenticated);
  const orcaOk = Boolean(bridgeInfo?.orcaInstalled || bridgeInfo?.orcaBotReady);
  const folderOk = Boolean(localFolderScan?.folderNames?.length || bridgeInfo?.studentRootExists);

  const cmdText = "python3 ~/Downloads/suyue_teacher_bridge.py --student-root ~/Desktop/Student";

  const dialog = el("dialog", { class: "wb-setup-dialog", "aria-label": "工作台与学情数据源接入" }, [
    el("div", { class: "dialog-head" }, [
      el("h2", { text: guestMode ? "接入教师工作台与学情" : "数据源与接入" }),
      el("button", {
        type: "button", class: "dialog-close-btn", "aria-label": "关闭面板",
        onClick: () => dialog.close(),
      }, [icon("close", 17)]),
    ]),
    el("div", { class: "wb-setup-body" }, [
      el("div", { class: "wb-diag-box" }, [
        checkPill(bridgeOk, "本机 127.0.0.1 桥接", bridgeOk ? "已连接本机服务，可实时同步并拉起 Orca" : "推荐在电脑运行桥接脚本以联动工作台与 Orca"),
        checkPill(folderOk, "本地学生与板书目录", folderOk ? `已识别 ${localFolderScan?.folderNames?.length || "本地"} 个在读目录` : "按「学生姓名-体系/MM.DD/」存放板书与学情 JSON"),
        checkPill(orcaOk, "Orca 智能体客户端", orcaOk ? `已检测到 Orca（目标：${bridgeConfig.botName || "白费劲"}）` : "打开 Orca 并准备「白费劲」会话即可一键派单"),
      ]),

      el("section", { class: "wb-setup-sec" }, [
        el("h3", { text: "方式一（推荐）：连接本机桥接服务（支持实时工作台 + 一键唤起 Orca）" }),
        el("p", { text: !guestMode && bridgeConfig.token ? "本机已自动配对。允许浏览器访问本地网络后点击连接。手机可直接查看加密快照。" : "下载脚本，用 Python 3.10 或更高版本运行，将命令中的路径改为自己的学生目录，再填写终端显示的令牌。默认读取本地文件。已安装课表同步工具的教师可追加 --sync-dir 指向本人可信的 scripts 目录，登录工作台后点击「实时扫描」。" }),
        !guestMode && bridgeConfig.token ? null : el("div", { class: "wb-cmd-bar" }, [
          el("code", { text: cmdText }),
          el("button", {
            type: "button", class: "wb-ghost-btn",
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(cmdText);
                statusMsg.textContent = "已复制终端启动命令";
              } catch {
                statusMsg.textContent = cmdText;
              }
            },
            text: "复制命令",
          }),
          el("button", {
            type: "button", class: "wb-ghost-btn",
            onClick: () => {
              downloadTeacherBridgeScript(botInput.value.trim());
              statusMsg.textContent = "已下载 suyue_teacher_bridge.py，请在终端运行上述命令";
            },
            text: "下载脚本 (.py)",
          }),
        ]),
        el("div", { class: "wb-setup-fields" }, [
          portInput,
          botInput,
          tokenInput,
          el("button", {
            type: "button", class: "wb-primary-btn",
            onClick: async () => {
              statusMsg.textContent = "正在连接本机桥接…";
              const nextBot = botInput.value.trim();
              if (guestMode) saveTeacherBotName(nextBot);
              const ok = await onConnectBridge({
                port: Number(portInput.value) || DEFAULT_BRIDGE_PORT,
                token: tokenInput.value.trim(),
                botName: guestMode ? nextBot : (nextBot || "白费劲"),
              });
              if (ok) dialog.close();
              else statusMsg.textContent = "未连上本机桥接或令牌不匹配，请确认脚本已在本地终端启动。";
            },
            text: "连接并同步",
          }),
        ]),
      ]),

      el("section", { class: "wb-setup-sec" }, [
        el("h3", { text: "方式二（免命令行）：浏览器直接读取本地文件夹或数据文件" }),
        el("p", { text: "所有解析均在你的浏览器本地内存完成，不会上传任何服务器。可导入 full_student_data.json、学生学情看板.html 或标准课表 schedule.json。目录模式会从根目录读取 schedule.json，从 Files/AI工具与缓存/ledger_data 读取学情。" }),
        el("div", { class: "wb-guide-actions" }, [
          el("button", {
            type: "button", class: "wb-primary-btn",
            onClick: async () => {
              try {
                if (typeof window.showDirectoryPicker === "function") {
                  statusMsg.textContent = "请在系统弹窗中选择你的学生根目录…";
                  const res = await pickLocalStudentDirectory(nowYmd);
                  if (res) {
                    onDirectoryLoaded(res);
                    dialog.close();
                    return;
                  }
                }
                dirInput.click();
              } catch (err) {
                if (err?.name !== "AbortError") dirInput.click();
                else statusMsg.textContent = "";
              }
            },
            text: "选择本地学生文件夹",
          }),
          el("button", {
            type: "button", class: "wb-ghost-btn",
            onClick: () => fileInput.click(),
            text: "导入看板 HTML / 学情 JSON",
          }),
          el("button", {
            type: "button", class: "wb-ghost-btn",
            onClick: () => { onLoadDemo(); dialog.close(); },
            text: "载入匿名样例体验",
          }),
        ]),
      ]),
      fileInput,
      dirInput,
      statusMsg,
    ]),
  ]);

  dialog.addEventListener("click", ev => { if (ev.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  appRoot.appendChild(dialog);
  dialog.showModal();
}
