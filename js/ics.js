const activeExportUrls = new Set();

function formatUtcTimestamp(ms) {
  const d = new Date(ms);
  const yyyy = String(d.getUTCFullYear()).padStart(4, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}${mm}${dd}T${hh}${mi}${ss}Z`;
}

function escapeIcsText(str) {
  return String(str)
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldIcsLine(line) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const out = [];
  let current = "";
  let currentBytes = 0;
  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74;
    if (currentBytes + chBytes > limit && current.length > 0) {
      out.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) out.push(current);
  return out.join("\r\n ");
}

function sanitizeUidPart(uid) {
  return String(uid).replace(/[^A-Za-z0-9._-]/g, "_");
}

/**
 * Generate RFC 5545 iCalendar text for the FULL unfiltered schedule (or a given YYYY-MM month).
 * Strictly strips student names, progress topics, todos, and hours.
 */
export function buildScheduleIcs(schedule, options = {}) {
  const stampMs = Date.parse(schedule.generatedAt) || Date.now();
  const dtstamp = formatUtcTimestamp(stampMs);
  const monthFilter =
    options && typeof options.month === "string" && /^\d{4}-\d{2}$/.test(options.month)
      ? options.month
      : null;
  const sourceLessons = monthFilter
    ? schedule.lessons.filter((l) => l.date.startsWith(`${monthFilter}-`))
    : schedule.lessons;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Suyue 12F//Schedule PWA//ZH",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  for (const lesson of sourceLessons) {
    const place = lesson.roomId ? lesson.roomId : "线上";
    const summary = `${place} ${lesson.courseShort}`;
    const desc =
      lesson.mode === "online"
        ? "苏悦12F 线上课程"
        : lesson.mode === "omo"
          ? "苏悦12F OMO课程"
          : "苏悦12F 课程提醒";
    const uid = `suyue12f-${sanitizeUidPart(lesson.lessonUid)}@suyue-12f.local`;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${formatUtcTimestamp(lesson.startMs)}`,
      `DTEND:${formatUtcTimestamp(lesson.endMs)}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `LOCATION:${escapeIcsText(place)}`,
      `DESCRIPTION:${escapeIcsText(desc)}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT10M",
      "DESCRIPTION:10分钟后上课",
      "END:VALARM",
      "END:VEVENT"
    );
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

export function revokeAllExportUrls() {
  for (const url of activeExportUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  }
  activeExportUrls.clear();
}

export async function exportScheduleIcs(schedule, options = {}) {
  const monthFilter =
    options && typeof options.month === "string" && /^\d{4}-\d{2}$/.test(options.month)
      ? options.month
      : null;
  const content = buildScheduleIcs(schedule, options);
  const filename = monthFilter ? `suyue-12f-${monthFilter}.ics` : "suyue-12f.ics";
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });

  // Prefer native share sheet on iOS/mobile when file sharing is supported
  if (
    typeof File !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function"
  ) {
    try {
      const file = new File([blob], filename, { type: "text/calendar;charset=utf-8" });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "苏悦 12F" });
        return { ok: true, method: "share" };
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        return { ok: false, aborted: true };
      }
      // Fall through to anchor download
    }
  }

  const url = URL.createObjectURL(blob);
  activeExportUrls.add(url);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  setTimeout(() => {
    if (activeExportUrls.has(url)) {
      URL.revokeObjectURL(url);
      activeExportUrls.delete(url);
    }
  }, 60_000);

  return { ok: true, method: "download" };
}
