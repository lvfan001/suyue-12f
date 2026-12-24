/* suyue-shell-v2.4.0 */
const weekdays = "一二三四五六日";
const modes = { offline: "线下", online: "线上", omo: "OMO" };
const minute = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const shortDate = date => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;

// Partition overlapping lessons into lanes. A gap starts a new full-width group.
export function layoutLessons(lessons) {
  const events = [];
  const ends = [];
  let groupStart = 0;
  const finishGroup = () => {
    for (let i = groupStart; i < events.length; i++) events[i].columns = ends.length;
    groupStart = events.length;
    ends.length = 0;
  };
  for (const lesson of [...lessons].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)) {
    if (ends.every(end => end <= lesson.startMs)) finishGroup();
    const open = ends.findIndex(end => end <= lesson.startMs);
    const lane = open < 0 ? ends.length : open;
    ends[lane] = lesson.endMs;
    const start = minute(lesson.startTime);
    const end = start + Math.round((lesson.endMs - lesson.startMs) / 60000);
    events.push({ lesson, lane, start, end });
  }
  finishGroup();
  return events;
}

export function updateTimelineClock(root, now) {
  const marker = root.querySelector(".time-now");
  if (!marker) return;
  const { start, end, today } = marker.dataset;
  const min = minute(now.hhmm);
  marker.hidden = now.ymd !== today || min < start || min >= end;
  marker.style.top = `${(min - start) * 100 / (end - start)}%`;
  const clock = root.querySelector(".time-clock");
  clock.hidden = marker.hidden;
  clock.style.top = marker.style.top;
  clock.textContent = now.hhmm;
}

export function renderTimeline(root, {
  el, icon, selected, now, mode, days, first, last, lessonsFor, namesFor, labelsFor,
  navigate, step, openLesson, download, filter, clearFilter,
}) {
  const isMonth = mode === "month";
  const isWeek = mode === "week";
  const ym = selected.slice(0, 7);
  const enabled = day => day >= first && day <= last;
  const columns = days.map(day => ({
    day, lessons: enabled(day) && (!isMonth || day.startsWith(ym)) ? lessonsFor(day) : [],
  }));
  const total = columns.reduce((n, col) => n + col.lessons.length, 0);
  const title = isMonth ? `${ym.slice(0, 4)}年${Number(ym.slice(5))}月`
    : isWeek ? `${shortDate(days[0])} – ${shortDate(days.at(-1))}`
      : `${shortDate(selected)} 周${weekdays[(new Date(selected).getUTCDay() + 6) % 7]}`;
  const button = (cls, label, click, children, attrs = {}) => el("button", {
    type: "button", class: cls, "aria-label": label, onClick: click, ...attrs,
  }, children);
  const meta = el("div", { class: "time-meta" }, [
    el("h1", { text: title, "aria-live": "polite" }),
    el("span", { text: `${total} 节` }),
  ]);
  const unit = { day: "天", week: "周", month: "月" }[mode];
  const controls = el("div", { class: "time-controls" }, [
    button("time-today", "今天", () => navigate(now.ymd, mode, false), ["今天"], { disabled: !enabled(now.ymd) }),
    button("time-prev", "上一" + unit, () => step(-1), [icon("chevron-left")],
      { disabled: isMonth ? ym <= first.slice(0, 7) : days[0] <= first }),
    button("time-next", "下一" + unit, () => step(1), [icon("chevron-left")],
      { disabled: isMonth ? ym >= last.slice(0, 7) : days.at(-1) >= last }),
  ]);
  const switches = el("div", { class: "time-modes", role: "group", "aria-label": "时间轴视图" },
    Object.entries({ day: "日", week: "周", month: "月" }).map(([id, text]) =>
      button("time-mode", text + "视图", () => navigate(selected, id), [text],
        { "data-mode": id, "aria-pressed": String(id === mode) })));
  const legend = el("div", { class: "time-legend" }, Object.entries(modes).map(([id, text]) =>
    el("span", { class: "time-color is-" + id, text })));
  const header = el("header", { class: "time-header" }, [
    meta, controls, legend, switches,
    button("time-download", "下载本月课表 PDF", download, [icon("download")]),
    filter ? button("time-filter", "清除时间轴学生筛选", clearFilter, [filter, icon("close", 14)]) : null,
  ]);
  const viewport = el("div", { class: "time-scroll" });
  root.replaceChildren(header, viewport);
  const dateAttrs = day => ({
    "data-day": day, disabled: !enabled(day),
    "aria-current": day === now.ymd ? "date" : null,
    "aria-pressed": String(day === selected),
  });
  const openDay = day => () => navigate(day, "day");
  const dateLabel = (day, lessons) => shortDate(day) + (enabled(day) ? `，${lessons.length} 节` : "，未同步");
  if (isMonth) {
    const grid = el("div", { class: "time-month", style: `--weeks:${days.length / 7}` },
      [...weekdays].map(w => el("span", { text: "周" + w })));
    for (const { day, lessons } of columns) {
      if (!day.startsWith(ym)) {
        grid.append(el("div", { class: "time-outside" }));
        continue;
      }
      grid.append(button("time-cell", dateLabel(day, lessons), openDay(day), [
        el("span", { class: "time-date", text: String(Number(day.slice(8))) }),
        lessons.length ? el("span", { class: "time-count", text: `${lessons.length}节` }) : null,
        ...lessons.slice(0, 3).map(l => el("span", {
          class: "time-mini time-color is-" + l.mode, text: `${l.startTime}  ${l.roomId || "线上"}  ${l.courseShort}`,
        })),
        lessons.length > 3 ? el("span", { class: "time-extra", text: `+${lessons.length - 3}` }) : null,
      ], dateAttrs(day)));
    }
    viewport.append(grid);
    return;
  }

  const events = columns.map(col => layoutLessons(col.lessons));
  const all = events.flat();
  const start = Math.floor(Math.min(480, ...all.map(e => e.start)) / 60) * 60;
  const end = Math.ceil(Math.max(1320, ...all.map(e => e.end)) / 60) * 60;
  const span = end - start;
  const hourHeight = isWeek ? 74 : 88;
  const lanes = events.map(column => Math.max(1, ...column.map(e => e.columns)));
  const units = lanes.reduce((a, b) => a + b);
  const tracks = lanes.map(n => n + "fr").join(" ");
  const grid = el("div", {
    class: "time-grid " + (isWeek ? "is-week" : "is-day"),
    style: `--units:${units};--tracks:${tracks};--hour:${hourHeight}px;--hours:${span / 60}`,
  });
  const heads = el("div", { class: "time-heads" }, [el("span", { class: "time-corner", text: "时间" })]);
  const axis = el("div", { class: "time-axis" });
  for (let m = start; m < end; m += 60) {
    axis.append(el("span", { text: String(m / 60).padStart(2, "0") + ":00" }));
  }
  const body = el("div", { class: "time-body" }, [axis]);
  columns.forEach(({ day, lessons }, index) => {
    const active = day === selected;
    heads.append(button("time-heading", dateLabel(day, lessons), openDay(day), [
      el("span", { class: "time-date", text: String(Number(day.slice(8))) }),
      el("span", { text: "周" + weekdays[(new Date(day).getUTCDay() + 6) % 7] }),
      el("small", { text: enabled(day) ? `${lessons.length}节` : "未同步" }),
    ], dateAttrs(day)));
    const col = el("div", {
      class: "time-column" + (active ? " is-selected" : "") + (enabled(day) ? "" : " is-outside"),
    });
    if (!isWeek && !lessons.length) col.append(el("span", { class: "time-empty", text: "当天无课" }));
    for (const { lesson: l, start: from, end: to, lane, columns: n } of events[index]) {
      const time = `${l.startTime}–${l.endTime}`;
      const place = [l.roomId, modes[l.mode]].filter(Boolean).join(" · ");
      const names = namesFor(l) || l.displayName;
      const labels = labelsFor(l);
      const info = [time, place, names, l.courseShort, labels].filter(Boolean).join("  ");
      const pixels = (to - from) * hourHeight / 60;
      const size = pixels < 65 ? " is-brief" : pixels < 100 ? " is-short" : l.isGroup ? " is-group" : "";
      col.append(button(`time-event is-${l.mode}${size}`, info, () => openLesson(l), [
        el("strong", { text: time }),
        el("span", { class: "time-room", text: pixels < 65 ? l.roomId || "线上" : place }),
        el("span", { class: "time-names", text: names }),
        labels ? el("span", { class: "time-label", text: labels }) : null,
        el("span", { class: "time-course", text: l.courseShort }),
      ], {
        "data-lesson-uid": l.lessonUid, title: info,
        style: `top:${(from - start) / span * 100}%;height:${(to - from) / span * 100}%;left:${lane / n * 100}%;width:${100 / n}%`,
      }));
    }
    if (day === now.ymd) {
      axis.append(el("b", { class: "time-clock" }));
      col.append(el("div", {
        class: "time-now", "data-start": start, "data-end": end, "data-today": day, "aria-hidden": "true",
      }));
    }
    body.append(col);
  });
  grid.append(heads, body);
  viewport.append(grid);
  updateTimelineClock(root, now);
  // On phones keep the selected day in view beside the sticky hour column.
  const focus = heads.querySelector('[aria-pressed="true"]');
  if (focus && grid.offsetWidth > viewport.clientWidth) {
    const count = Math.round((viewport.clientWidth - axis.offsetWidth) / ((grid.offsetWidth - axis.offsetWidth) / units));
    viewport.scrollLeft = focus.offsetLeft - axis.offsetWidth - Math.floor((count - 1) / 2) * ((grid.offsetWidth - axis.offsetWidth) / units);
  }
  const firstLesson = Math.min(...all.map(e => e.start));
  if (all.length) {
    const firstY = (firstLesson - start - 30) / 60 * hourHeight;
    const currentY = (minute(now.hhmm) - start) / 60 * hourHeight;
    const showNow = selected === now.ymd && all.some(event => event.end > minute(now.hhmm));
    viewport.scrollTop = Math.max(0, firstY, showNow ? currentY - viewport.clientHeight * .60 : 0);
  }
}
