/* suyue-shell-v2.5.0 */
// Workbench Tasks cockpit, One-Click Orca ("白费劲") runner, local 127.0.0.1 bridge client,
// and multi-teacher onboarding / File System Access directory & file importer.

import {
  extractDashboardJsonFromHtml,
  normalizeAnalyticsDataset,
  createDemoAnalyticsDataset,
} from "./analytics.js?v=2.5.0";

export const DEFAULT_BRIDGE_PORT = 18765;
export function defaultBridgeConfig() {
  return { port: DEFAULT_BRIDGE_PORT, token: "", botName: "白费劲" };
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

export function generateStandaloneTeacherBridgePy() {
  return `#!/usr/bin/env python3
"""苏悦 12F 教师本机工作台桥接脚本 (127.0.0.1:18765)

用途：
1. 读取本人学生目录的课表与学情文件。已安装同步工具可用 --sync-dir 指定其 scripts 目录读取已登录的工作台。
2. 供苏悦 12F 网页端实时展示你自己的工作台任务与学生学情统计；
3. 支持网页端点击「一键 Run」时自动唤醒你电脑上的 Orca 智能体（默认寻找名为“白费劲”或你指定的会话）执行任务。

运行方式：
  python3 ~/Downloads/suyue_teacher_bridge.py --student-root ~/Desktop/Student
"""
from __future__ import annotations
import argparse, datetime as dt, http.server, json, os, secrets, shutil, subprocess, sys
from pathlib import Path

ALLOWED_ORIGINS = {"https://lvfan001.github.io", "http://127.0.0.1:8000", "http://localhost:8000"}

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
    ap.add_argument("--bot", default="白费劲", help="Orca 目标 Bot 或会话标题")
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
            orig = self.headers.get("Origin", "")
            if orig in ALLOWED_ORIGINS:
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

export function downloadTeacherBridgeScript() {
  const blob = new Blob([generateStandaloneTeacherBridgePy()], { type: "text/x-python;charset=utf-8" });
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
  el, icon, wb, bridgeInfo, viewState, nowYmd,
  onUpdateState, onRunOrca, onRefreshBridge, onOpenSetup, onLoadDemo, onOpenStudentAnalytics,
}) {
  const ui = viewState;
  root.replaceChildren();

  const bridgeConnected = Boolean(bridgeInfo?.reachable && bridgeInfo?.authenticated);
  const orcaBotLabel = bridgeInfo?.botName || "白费劲";
  const orcaAgents = bridgeInfo?.orcaAgents || [];
  const mainBot = orcaAgents.find(a => a.title === orcaBotLabel || a.workspace === orcaBotLabel);
  const helperBot = orcaAgents.find(a => a.title === "蟹蟹你" || a.workspace === "蟹蟹你");

  const statusText = bridgeConnected
    ? `本机实时联动 · Orca ${orcaBotLabel}${mainBot ? (mainBot.state === "working" ? " 运行中" : " 就绪") : " 可唤起"}`
    : wb
      ? `${wb.sourceLabel || "同步快照"}${wb.updatedAt ? " · " + wb.updatedAt : ""}`
      : "待接入工作台数据源";

  const header = el("header", { class: "wb-header" }, [
    el("div", { class: "wb-title-block" }, [
      el("h1", { text: "工作台任务" }),
      el("span", {
        class: "wb-source-pill" + (bridgeConnected ? " is-live" : ""),
        text: statusText,
      }),
    ]),
    el("div", { class: "wb-header-actions" }, [
      el("button", {
        type: "button", class: "wb-ghost-btn",
        disabled: Boolean(ui.refreshing),
        onClick: onRefreshBridge,
      }, [icon("refresh", 15), ui.refreshing ? "扫描中…" : "实时扫描"]),
      el("button", {
        type: "button", class: "wb-ghost-btn",
        onClick: onOpenSetup,
      }, [icon("upload", 15), "数据源与接入"]),
    ]),
  ]);

  const scroll = el("div", { class: "wb-scroll" });
  root.append(header, scroll);

  // One-Click Orca Runner Cockpit Card
  const preset = ui.preset || "daily_all";
  const selectedKeys = ui.selectedKeys || new Set();
  const presets = [
    ["daily_all", "日常全量 Run"],
    ["post_class", "课后作业 + 反馈"],
    ["grade_only", "仅批改待批"],
    ["selected", `仅执行勾选 (${selectedKeys.size})`],
  ];

  const noteInput = el("input", {
    type: "text",
    class: "wb-note-input",
    placeholder: "给白费劲补充说明（选填：如课堂表现叮嘱、模考章节范围 Ch14–16 等）",
    "aria-label": "给白费劲补充说明",
    value: ui.teacherNote || "",
    onInput: e => { ui.teacherNote = e.target.value; },
  });

  const runCard = el("section", { class: "wb-run-card", "aria-label": "一键运行工作台任务" }, [
    el("div", { class: "wb-run-top" }, [
      el("div", { class: "wb-run-copy" }, [
        el("h2", { text: `在 Orca「${orcaBotLabel}」运行任务` }),
        el("p", {
          text: wb?.isDemo ? "当前为匿名样例，仅供预览和复制指令。" : bridgeConnected
            ? `已连接本机桥接。点击右侧按钮将自动打开 Orca「${orcaBotLabel}」窗口并投递标准预检与分流指令。`
            : "连接本机服务后可一键运行。未连接时可复制指令，在电脑端打开 Orca 执行。",
        }),
      ]),
      el("div", { class: "wb-run-cta-group" }, [
        el("button", {
          type: "button",
          class: "wb-run-btn",
          disabled: Boolean(ui.running || wb?.isDemo || !wb || (preset === "selected" && !selectedKeys.size)),
          onClick: () => onRunOrca({ preset, teacherNote: noteInput.value, copyOnly: false }),
        }, [icon("play", 16), ui.running ? "正在唤起 Orca…" : `一键 Run (${orcaBotLabel})`]),
        el("button", {
          type: "button",
          class: "wb-ghost-btn",
          onClick: () => onRunOrca({ preset, teacherNote: noteInput.value, copyOnly: true }),
          title: "复制发给白费劲的工作台指令",
        }, ["复制指令"]),
      ]),
    ]),
    el("div", { class: "wb-preset-row", role: "group", "aria-label": "运行范围预设" },
      presets.map(([id, label]) => el("button", {
        type: "button",
        class: "ana-pill" + (preset === id ? " is-active" : ""),
        "aria-pressed": String(preset === id),
        onClick: () => onUpdateState({ preset: id }),
        text: label,
      }))
    ),
    noteInput,
    (mainBot || helperBot || ui.lastRunReceipt) ? el("div", { class: "wb-orca-live" }, [
      mainBot ? el("span", {
        class: `wb-agent-pill ${mainBot.state === "working" ? "is-working" : "is-idle"}`,
        text: `${orcaBotLabel}：${mainBot.state === "working" ? "运行中" : "就绪"}`,
      }) : null,
      helperBot ? el("span", {
        class: `wb-agent-pill ${helperBot.state === "working" ? "is-working" : "is-idle"}`,
        text: `蟹蟹你：${helperBot.state === "working" ? "执行中" : "空闲"}`,
      }) : null,
      ui.lastRunReceipt ? el("span", { class: "wb-receipt-text", text: ui.lastRunReceipt }) : null,
      (!ui.lastRunReceipt && helperBot?.lastAssistantMessage)
        ? el("span", { class: "wb-receipt-text", text: `最近回执：${helperBot.lastAssistantMessage}` })
        : null,
    ]) : null,
  ]);
  scroll.append(runCard);
  if (wb?.ledgerAt) {
    scroll.append(el("p", { class: "ana-card-hint", text:
      `工作台同步于 ${wb.updatedAt} · 未交作业、模考报告和学情取自 ${wb.ledgerAt} 的本地台账` }));
  }

  if (!wb) {
    scroll.append(
      el("section", { class: "wb-guide-card" }, [
        el("h2", { text: "读取你自己的教学工作台与本地目录" }),
        el("p", {
          class: "wb-guide-lead",
          text: "其他老师打开本页面同样可以管理自己的授课反馈、课后作业、阶段模考与报告，并一键唤醒本地 Orca 执行。请确认以下所需内容并按推荐操作接入：",
        }),
        el("div", { class: "wb-req-grid" }, [
          el("div", { class: "wb-req-item" }, [
            el("strong", { text: "所需内容 1 · 工作台登录或数据文件" }),
            el("p", { text: "准备本人课程或学情文件。有课表同步工具时，可从已登录的 VisionESchool 只读刷新。" }),
          ]),
          el("div", { class: "wb-req-item" }, [
            el("strong", { text: "所需内容 2 · 本地学生与板书目录" }),
            el("p", { text: "按「学生姓名-体系/MM.DD/」存放当日板书图片，自动识别在读名单与课后组卷板书就绪情况。" }),
          ]),
          el("div", { class: "wb-req-item" }, [
            el("strong", { text: "所需内容 3 · Orca 客户端（可选，用于一键 Run）" }),
            el("p", { text: "安装并打开 Orca，创建名为「白费劲」（或自定义名称）的协调会话，连接本机桥接后即可网页一键派单。" }),
          ]),
        ]),
        el("div", { class: "wb-guide-actions" }, [
          el("button", { type: "button", class: "wb-primary-btn", onClick: onOpenSetup }, ["立即连接 / 选择本地目录"]),
          el("button", { type: "button", class: "wb-ghost-btn", onClick: downloadTeacherBridgeScript }, ["下载本机桥接脚本 (.py)"]),
          el("button", { type: "button", class: "wb-ghost-btn", onClick: onLoadDemo }, ["载入匿名样例体验"]),
        ]),
      ])
    );
    return;
  }

  if (wb.isDemo) {
    scroll.append(el("div", { class: "ana-notice-bar" }, [
      el("span", { text: "当前展示匿名演示样例。接入本机桥接或选择本地学生目录后即可切换为你自己的实时工作台。" }),
      el("button", { type: "button", class: "wb-inline-link", onClick: onOpenSetup }, ["接入我的工作台"]),
    ]));
  }

  const fbPending = wb.pendingFeedbacks?.length || 0;
  const hwAssignCount = wb.homeworks?.toAssign?.length || 0;
  const hwGradeCount = wb.homeworks?.toGrade?.length || 0;
  const hwUnsubCount = wb.homeworks?.unsubmitted?.length || 0;
  const mkAssignCount = wb.mocks?.toAssign?.length || 0;
  const mkGradeCount = wb.mocks?.toGrade?.length || 0;
  const mkReportCount = wb.mocks?.toReport?.length || 0;
  const mkTotalPending = mkAssignCount + mkGradeCount + mkReportCount;
  const wbReadyCount = (wb.studentMatrix || []).filter(s => s.whiteboardReady).length;

  // 4 KPI Summary Cards
  const kpiGrid = el("div", { class: "ana-kpi-grid wb-kpi-grid" }, [
    el("div", { class: "ana-kpi-card" + (fbPending ? " has-pending" : "") }, [
      el("span", { class: "ana-kpi-lbl", text: "授课反馈" }),
      el("strong", { class: "ana-kpi-val tabular", text: fbPending ? `待交 ${fbPending} 节` : "暂无待交" }),
      el("span", { class: "ana-kpi-sub", text: `近期已提交 ${wb.recentFeedbacks?.length || 0} 节` }),
    ]),
    el("div", { class: "ana-kpi-card" + (hwAssignCount + hwGradeCount ? " has-pending" : "") }, [
      el("span", { class: "ana-kpi-lbl", text: "课后作业" }),
      el("strong", { class: "ana-kpi-val tabular", text: `待批 ${hwGradeCount} · 待发 ${hwAssignCount}` }),
      el("span", { class: "ana-kpi-sub", text: `学生未提交跟进 ${hwUnsubCount} 项` }),
    ]),
    el("div", { class: "ana-kpi-card" + (mkTotalPending ? " has-pending" : "") }, [
      el("span", { class: "ana-kpi-lbl", text: "模考与报告" }),
      el("strong", { class: "ana-kpi-val tabular", text: mkTotalPending ? `待办 ${mkTotalPending} 项` : "暂无待办" }),
      el("span", { class: "ana-kpi-sub", text: `待发 ${mkAssignCount} · 待批 ${mkGradeCount} · 待写报告 ${mkReportCount}` }),
    ]),
    el("div", { class: "ana-kpi-card" }, [
      el("span", { class: "ana-kpi-lbl", text: "在读学生与板书" }),
      el("strong", { class: "ana-kpi-val tabular", text: `${wb.studentMatrix?.length || 0} 人` }),
      el("span", { class: "ana-kpi-sub", text: `今日板书已就绪 ${wbReadyCount} 人` }),
    ]),
  ]);
  scroll.append(kpiGrid);

  // Category Filter Tabs
  const sectionTab = ui.sectionTab || "all";
  const sectionDefs = [
    ["all", `全部待办 (${fbPending + hwAssignCount + hwGradeCount + mkTotalPending})`],
    ["feedback", `授课反馈 (${fbPending})`],
    ["homework", `作业 (${hwAssignCount + hwGradeCount})`],
    ["mock", `模考与报告 (${mkTotalPending})`],
    ["students", `按学生全景 (${wb.studentMatrix?.length || 0})`],
  ];
  scroll.append(
    el("div", { class: "ana-tabs wb-section-tabs", role: "tablist", "aria-label": "工作台任务分类" },
      sectionDefs.map(([id, text]) => el("button", {
        type: "button",
        role: "tab",
        class: "ana-tab" + (sectionTab === id ? " is-active" : ""),
        "aria-selected": String(sectionTab === id),
        onClick: () => onUpdateState({ sectionTab: id }),
        text,
      }))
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
      }) : null,
      el("span", { class: `ana-badge ${badgeTone}`, text: badgeText }),
      el("div", { class: "wb-task-main" }, [
        el("strong", { text: title }),
        meta ? el("span", { class: "wb-task-meta", text: meta }) : null,
      ]),
      extra ? el("span", { class: "wb-task-extra", text: extra }) : null,
      studentName && onOpenStudentAnalytics ? el("button", {
        type: "button",
        class: "wb-row-link",
        onClick: () => onOpenStudentAnalytics(studentName),
        text: "学情",
      }) : null,
    ]);
  };

  if (sectionTab === "all" || sectionTab === "feedback") {
    const rows = [
      ...(wb.pendingFeedbacks || []).map(f => renderTaskRow({
        key: f.key,
        badgeText: "待交反馈",
        badgeTone: "is-warn",
        title: `${f.student} · ${f.course || "课程"}`,
        meta: [f.date, f.time, f.classType].filter(Boolean).join(" · "),
        extra: f.hasWhiteboard ? "板书已就绪" : "",
        studentName: f.student.split("、")[0],
      })),
      ...(sectionTab === "feedback" ? (wb.recentFeedbacks || []).slice(0, 8).map(f => renderTaskRow({
        key: f.key,
        badgeText: "已提交",
        badgeTone: "is-good",
        title: `${f.student} · ${f.course || "课程"}`,
        meta: [f.date, f.time, f.classType].filter(Boolean).join(" · "),
        selectable: false,
        studentName: f.student.split("、")[0],
      })) : []),
    ];
    scroll.append(el("section", { class: "ana-card wb-list-card" }, [
      el("h2", { text: "授课反馈" }),
      rows.length ? el("div", { class: "wb-task-list" }, rows)
        : el("p", { class: "wb-empty-line", text: "当前无待提交的授课反馈" }),
    ]));
  }

  if (sectionTab === "all" || sectionTab === "homework") {
    const rows = [
      ...(wb.homeworks?.toGrade || []).map(h => renderTaskRow({
        key: h.key,
        badgeText: "待批作业",
        badgeTone: "is-warn",
        title: `${h.student} · ${h.name}`,
        meta: `${h.date} · ${h.classType}`,
        studentName: h.student.split("、")[0],
      })),
      ...(wb.homeworks?.toAssign || []).map(h => renderTaskRow({
        key: h.key,
        badgeText: "今日待发",
        badgeTone: "is-mid",
        title: `${h.student} · ${h.course}`,
        meta: [h.date, h.time, h.classType].filter(Boolean).join(" · "),
        extra: h.hasWhiteboard ? "板书已就绪" : "待放板书",
        studentName: h.student.split("、")[0],
      })),
      ...(sectionTab === "homework" ? (wb.homeworks?.unsubmitted || []).map(h => renderTaskRow({
        key: h.key,
        badgeText: "学生未交",
        badgeTone: "is-muted",
        title: `${h.student} · ${h.name}`,
        meta: `${h.date} · ${h.classType}`,
        selectable: false,
        studentName: h.student.split("、")[0],
      })) : []),
    ];
    scroll.append(el("section", { class: "ana-card wb-list-card" }, [
      el("h2", { text: "课后作业（布置 · 批改 · 交卷跟进）" }),
      rows.length ? el("div", { class: "wb-task-list" }, rows)
        : el("p", { class: "wb-empty-line", text: "当前无待布置或待批改作业" }),
    ]));
  }

  if (sectionTab === "all" || sectionTab === "mock") {
    const rows = [
      ...(wb.mocks?.toAssign || []).map(m => renderTaskRow({
        key: m.key,
        badgeText: "待发模考",
        badgeTone: "is-warn",
        title: `${m.student} · ${m.className}`,
        meta: `截止：${m.due}`,
        studentName: m.student,
      })),
      ...(wb.mocks?.toGrade || []).map(m => renderTaskRow({
        key: m.key,
        badgeText: "待批模考",
        badgeTone: "is-warn",
        title: `${m.student} · ${m.name}`,
        meta: [m.date, m.examHour ? `${m.examHour} 分钟` : ""].filter(Boolean).join(" · "),
        studentName: m.student,
      })),
      ...(wb.mocks?.toReport || []).map(m => renderTaskRow({
        key: m.key,
        badgeText: "待写报告",
        badgeTone: "is-mid",
        title: `${m.student} · ${m.name}`,
        meta: m.date,
        extra: m.scoreText || "",
        studentName: m.student,
      })),
    ];
    scroll.append(el("section", { class: "ana-card wb-list-card" }, [
      el("h2", { text: "阶段模考与模考报告" }),
      rows.length ? el("div", { class: "wb-task-list" }, rows)
        : el("p", { class: "wb-empty-line", text: "当前无待处理的模考与报告任务" }),
    ]));
  }

  if (sectionTab === "all" || sectionTab === "students") {
    const table = el("table", { class: "ana-table tabular" }, [
      el("thead", {}, [
        el("tr", {}, [
          "在读学生", "班型 / 体系", "板书状态", "待交反馈", "作业(待发/待批/未交)", "模考待办", "提交率", "近期正确率", "最近上课",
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
            ? el("span", { class: "ana-badge is-good", text: "今日就绪" })
            : el("span", { class: "ana-badge is-muted", text: "—" }),
        ]),
        el("td", {}, [
          s.pendingFb
            ? el("span", { class: "ana-badge is-warn", text: `${s.pendingFb} 节` })
            : el("span", { class: "ana-badge is-good", text: "已清" }),
        ]),
        el("td", { text: `${s.pendingHwAssign} / ${s.pendingHwGrade} / ${s.unsubmittedHw}` }),
        el("td", {}, [
          s.pendingMock
            ? el("span", { class: "ana-badge is-mid", text: `${s.pendingMock} 项` })
            : el("span", { text: "0" }),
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
        el("td", { class: "ana-cell-muted", text: s.lastLesson || "—" }),
      ]))),
    ]);
    scroll.append(el("section", { class: "ana-card ana-table-card" }, [
      el("h2", { class: "wb-matrix-title", text: "按学生工作台全景（点击任意学生查看长期学情曲线）" }),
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
    type: "text", class: "wb-setup-input", value: bridgeConfig.botName || "白费劲",
    placeholder: "Orca 目标会话名称（默认：白费劲）",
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

  const dialog = el("dialog", { class: "search-dialog wb-setup-dialog", "aria-label": "工作台与学情数据源接入" }, [
    el("div", { class: "search-head" }, [
      el("h2", { text: guestMode ? "其他教师接入自己的工作台与学情" : "工作台与本地学情数据源" }),
      el("button", {
        type: "button", class: "icon-close-btn", "aria-label": "关闭面板",
        onClick: () => dialog.close(),
      }, [icon("close", 18)]),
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
              downloadTeacherBridgeScript();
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
              const ok = await onConnectBridge({
                port: Number(portInput.value) || DEFAULT_BRIDGE_PORT,
                token: tokenInput.value.trim(),
                botName: botInput.value.trim() || "白费劲",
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
