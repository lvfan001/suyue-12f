/* suyue-shell-v5.2.4 */
const weekdays = "一二三四五六日";
const modes = { offline: "线下", online: "线上" };
const minute = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const shortDate = date => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;

export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5];
export const normalizeTimelineMode = mode => (mode === "online" ? "online" : "offline");

export function clampTimelineZoom(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.min(ZOOM_STEPS.at(-1), Math.max(ZOOM_STEPS[0], Math.round(num * 100) / 100));
}

export function stepTimelineZoom(current, delta) {
  const clamped = clampTimelineZoom(current);
  let bestIdx = 0;
  let bestDist = Infinity;
  ZOOM_STEPS.forEach((step, idx) => {
    const d = Math.abs(step - clamped);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = idx;
    }
  });
  const nextIdx = Math.min(ZOOM_STEPS.length - 1, Math.max(0, bestIdx + delta));
  return ZOOM_STEPS[nextIdx];
}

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

export function isPastLessonSlot(day, endMin, now) {
  if (!day || !now?.ymd) return false;
  if (day < now.ymd) return true;
  if (day > now.ymd) return false;
  return Number(endMin) <= minute(now.hhmm || "00:00");
}

export function updateTimelineClock(root, now) {
  const min = minute(now.hhmm);
  root.querySelectorAll("[data-day][data-end-min]").forEach((node) => {
    const past = isPastLessonSlot(node.dataset.day, Number(node.dataset.endMin), now);
    node.classList.toggle("is-past", past);
  });
  const marker = root.querySelector(".time-now");
  if (!marker) return;
  const start = Number(marker.dataset.start);
  const end = Number(marker.dataset.end);
  const { today } = marker.dataset;
  marker.hidden = now.ymd !== today || min < start || min >= end;
  marker.style.top = `${(min - start) * 100 / (end - start)}%`;
  const clock = root.querySelector(".time-clock");
  if (!clock) return;
  clock.hidden = marker.hidden;
  clock.style.top = marker.style.top;
  clock.textContent = now.hhmm;
}

function bindZoomGestures(viewport, getZoom, setZoom) {
  if (!setZoom) return;
  let wheelAcc = 0;
  let lastWheelTs = 0;
  viewport.addEventListener("wheel", (ev) => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    const nowTs = Date.now();
    if (nowTs - lastWheelTs > 260) wheelAcc = 0;
    lastWheelTs = nowTs;
    wheelAcc += ev.deltaY;
    if (Math.abs(wheelAcc) >= 28) {
      const dir = wheelAcc < 0 ? 1 : -1;
      wheelAcc = 0;
      setZoom(stepTimelineZoom(getZoom(), dir));
    }
  }, { passive: false });

  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  viewport.addEventListener("touchstart", (ev) => {
    if (ev.touches.length === 2) {
      const dx = ev.touches[0].clientX - ev.touches[1].clientX;
      const dy = ev.touches[0].clientY - ev.touches[1].clientY;
      pinchStartDist = Math.hypot(dx, dy);
      pinchStartZoom = getZoom();
    }
  }, { passive: true });
  viewport.addEventListener("touchmove", (ev) => {
    if (ev.touches.length === 2 && pinchStartDist > 20) {
      const dx = ev.touches[0].clientX - ev.touches[1].clientX;
      const dy = ev.touches[0].clientY - ev.touches[1].clientY;
      const ratio = Math.hypot(dx, dy) / pinchStartDist;
      const target = clampTimelineZoom(pinchStartZoom * ratio);
      let snapped = ZOOM_STEPS[0];
      for (const step of ZOOM_STEPS) {
        if (Math.abs(step - target) < Math.abs(snapped - target)) snapped = step;
      }
      if (snapped !== getZoom()) setZoom(snapped);
    }
  }, { passive: true });
}

function prefersReducedMotion() {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

// High-damping spring animation (m=1, k=420, c=34, overshoot <= 2px) for mobile day drawer
function animateDrawerSpring(sheetEl, fromY, toY, onDone) {
  if (prefersReducedMotion()) {
    sheetEl.style.transform = `translate3d(0, ${toY}px, 0)`;
    onDone?.();
    return () => {};
  }
  const K = 420;
  const C = 34;
  const DT = 1 / 240;
  let x = fromY;
  let v = 0;
  let lastTs = performance.now();
  let elapsedMs = 0;
  let acc = 0;
  let rafId = null;
  let cancelled = false;

  const step = (ts) => {
    if (cancelled) return;
    const elapsed = Math.max(0, ts - lastTs);
    lastTs = ts;
    elapsedMs += elapsed;
    acc += Math.min(32, elapsed) / 1000;
    while (acc >= DT) {
      v += (-K * (x - toY) - C * v) * DT;
      x += v * DT;
      if (toY < fromY) {
        const floorY = toY - 2;
        if (x < floorY) { x = floorY; if (v < 0) v = 0; }
      } else if (toY > fromY) {
        const ceilY = toY + 2;
        if (x > ceilY) { x = ceilY; if (v > 0) v = 0; }
      }
      acc -= DT;
    }
    const settled = (Math.abs(x - toY) < 0.5 && Math.abs(v) < 8) || elapsedMs >= 385;
    if (settled) {
      sheetEl.style.transform = `translate3d(0, ${toY}px, 0)`;
      onDone?.();
      return;
    }
    sheetEl.style.transform = `translate3d(0, ${x.toFixed(2)}px, 0)`;
    rafId = requestAnimationFrame(step);
  };
  sheetEl.style.transform = `translate3d(0, ${fromY}px, 0)`;
  rafId = requestAnimationFrame(step);
  return () => {
    cancelled = true;
    if (rafId !== null) cancelAnimationFrame(rafId);
  };
}

export function renderTimeline(root, {
  el, icon, selected, now, mode, zoom = 1, setZoom, days, first, last, lessonsFor, namesFor,
  hoursRingFor, isDesktop = true, dayFocusLessonUid = null, onSelectDayLesson,
  renderDayInspector, navigate, step, openLesson, download, filter, clearFilter, onBack,
}) {
  const safeZoom = clampTimelineZoom(zoom);
  const isMonth = mode === "month";
  const isWeek = mode === "week";
  const isDay = mode === "day";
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
  const zoomControls = el("div", { class: "time-zoom", role: "group", "aria-label": "缩放课表视图" }, [
    button("time-zoom-quick", "缩放到 50% 紧凑视图", () => setZoom?.(safeZoom === 0.5 ? 1 : 0.5), ["50%"],
      { "aria-pressed": String(safeZoom === 0.5), title: "一键切换 50% / 100%" }),
    button("time-zoom-btn time-zoom-out", "缩小课表视图", () => setZoom?.(stepTimelineZoom(safeZoom, -1)), ["−"],
      { disabled: safeZoom <= ZOOM_STEPS[0] }),
    button("time-zoom-reset", "重置课表缩放至 100%", () => setZoom?.(1), [`${Math.round(safeZoom * 100)}%`],
      { "data-zoom": String(safeZoom), "aria-pressed": String(safeZoom !== 1) }),
    button("time-zoom-btn time-zoom-in", "放大课表视图", () => setZoom?.(stepTimelineZoom(safeZoom, 1)), ["+"],
      { disabled: safeZoom >= ZOOM_STEPS.at(-1) }),
  ]);
  const switches = el("div", { class: "time-modes", role: "group", "aria-label": "时间轴视图" },
    Object.entries({ day: "日", week: "周", month: "月" }).map(([id, text]) =>
      button("time-mode", text + "视图", () => navigate(selected, id), [text],
        { "data-mode": id, "aria-pressed": String(id === mode) })));
  const legend = el("div", { class: "time-legend" }, Object.entries(modes).map(([id, text]) =>
    el("span", { class: "time-color is-" + id, text })));
  const header = el("header", { class: "time-header" }, [
    !isDesktop && onBack ? button("time-back", "返回课表", onBack, [icon("chevron-left", 17), "课表"]) : null,
    meta, controls, zoomControls, legend, switches,
    button("time-download", "下载本月课表 PDF", download, [icon("download")]),
    filter ? button("time-filter", "清除时间轴学生筛选", clearFilter, [filter, icon("close", 14)]) : null,
  ]);
  const viewport = el("div", { class: "time-scroll", "data-zoom": String(safeZoom) });
  bindZoomGestures(viewport, () => safeZoom, setZoom);

  // Desktop Day View Split Container or standard single viewport
  let inspectorEl = null;
  let mobileDrawerHost = null;
  let cancelDrawerSpring = null;

  if (isDay && isDesktop && renderDayInspector) {
    inspectorEl = el("aside", { class: "time-day-inspector", "aria-label": "学生课时进度与学情" });
    const dayStage = el("div", { class: "time-day-stage" }, [viewport]);
    const split = el("div", { class: "time-day-split" }, [dayStage, inspectorEl]);
    root.replaceChildren(header, split);
  } else if (isDay && !isDesktop && renderDayInspector) {
    mobileDrawerHost = el("div", { class: "day-drawer-overlay", hidden: true });
    root.replaceChildren(header, viewport, mobileDrawerHost);
  } else {
    root.replaceChildren(header, viewport);
  }

  const dateAttrs = day => ({
    "data-day": day, disabled: !enabled(day),
    "aria-current": day === now.ymd ? "date" : null,
    "aria-pressed": String(day === selected),
  });
  const openDay = day => () => navigate(day, "day");
  const dateLabel = (day, lessons) => shortDate(day) + (enabled(day) ? `，${lessons.length} 节` : "，未同步");

  if (isMonth) {
    const monthEvents = columns.map(col => layoutLessons(col.lessons));
    const flatMonth = monthEvents.flat();
    const mStart = Math.floor(Math.min(480, ...flatMonth.map(e => e.start)) / 60) * 60;
    const mEnd = Math.ceil(Math.max(1320, ...flatMonth.map(e => e.end)) / 60) * 60;
    const mSpan = Math.max(60, mEnd - mStart);
    const noonPct = Math.min(95, Math.max(5, (720 - mStart) / mSpan * 100));
    const evePct = Math.min(95, Math.max(5, (1080 - mStart) / mSpan * 100));
    const desktopRowH = Math.round(164 * Math.max(0.65, safeZoom));
    const mobileRowH = Math.round(106 * Math.max(0.65, safeZoom));
    const zoomTier = safeZoom >= 1.25 ? "detailed" : safeZoom <= 0.75 ? "compact" : "normal";

    const grid = el("div", {
      class: `time-month is-zoom-${zoomTier}`,
      "data-zoom": String(safeZoom),
      style: `--weeks:${days.length / 7};--month-scale:${Math.max(0.75, safeZoom)};--month-row:${desktopRowH}px;--month-row-sm:${mobileRowH}px;--noon:${noonPct.toFixed(1)}%;--eve:${evePct.toFixed(1)}%`,
    }, [...weekdays].map(w => el("span", { text: "周" + w })));

    columns.forEach(({ day, lessons }, idx) => {
      if (!day.startsWith(ym)) {
        grid.append(el("div", { class: "time-outside" }));
        return;
      }
      const events = monthEvents[idx];
      const track = el("div", {
        class: "time-month-track" + (events.length ? " has-lessons" : ""),
        "aria-hidden": "true",
      }, [
        el("span", { class: "time-month-guide is-noon" }),
        el("span", { class: "time-month-guide is-eve" }),
        ...events.map(({ lesson: l, start: from, end: to, lane, columns: n }) => {
          const vMode = normalizeTimelineMode(l.mode);
          const roomCode = l.roomId || "线上";
          const who = namesFor(l) || l.displayName || l.courseShort;
          const topPct = Math.max(0, (from - mStart) / mSpan * 100);
          const heightPct = Math.min(100 - topPct, (to - from) / mSpan * 100);
          const isPast = isPastLessonSlot(day, to, now);
          const tip = `${l.startTime}–${l.endTime} · ${roomCode} · ${modes[vMode]} · ${who} (${l.courseShort})`;
          return el("span", {
            class: `time-month-bar is-${vMode}${isPast ? " is-past" : ""}`,
            "data-lesson-uid": l.lessonUid,
            "data-day": day,
            "data-end-min": String(to),
            title: tip,
            style: `top:${topPct.toFixed(2)}%;height:${heightPct.toFixed(2)}%;left:${(lane / n * 100).toFixed(2)}%;width:${(100 / n).toFixed(2)}%`,
          }, [
            el("b", { class: "tmb-time", text: safeZoom >= 1.25 ? `${l.startTime}–${l.endTime}` : l.startTime }),
            el("em", { class: "tmb-room", text: roomCode }),
            el("i", { class: "tmb-meta", text: safeZoom >= 1.25 ? `${who} · ${l.courseShort}` : l.courseShort }),
          ]);
        }),
      ]);

      grid.append(button("time-cell", dateLabel(day, lessons), openDay(day), [
        el("span", { class: "time-cell-head" }, [
          el("span", { class: "time-date", text: String(Number(day.slice(8))) }),
          lessons.length ? el("span", { class: "time-count", text: `${lessons.length}节` }) : null,
        ]),
        track,
      ], dateAttrs(day)));
    });
    viewport.append(grid);
    return;
  }

  // Week & Day Views
  const events = columns.map(col => layoutLessons(col.lessons));
  const all = events.flat();
  const start = Math.floor(Math.min(480, ...all.map(e => e.start)) / 60) * 60;
  const end = Math.ceil(Math.max(1320, ...all.map(e => e.end)) / 60) * 60;
  const span = end - start;
  const hourHeight = isWeek
    ? Math.max(40, Math.round(76 * safeZoom))
    : Math.max(46, Math.round(92 * safeZoom));
  const colMin = Math.round(108 * (safeZoom > 1 ? 1 + (safeZoom - 1) * 0.45 : safeZoom <= 0.6 ? 0.92 : 1));
  const lanes = events.map(column => Math.max(1, ...column.map(e => e.columns)));
  const units = lanes.reduce((a, b) => a + b);
  const tracks = lanes.map(n => n + "fr").join(" ");
  const zoomClass = safeZoom <= 0.6 ? " is-zoom-50" : safeZoom <= 0.8 ? " is-zoom-75" : "";
  const grid = el("div", {
    class: `time-grid ${isWeek ? "is-week" : "is-day"}${zoomClass}`,
    "data-zoom": String(safeZoom),
    style: `--units:${units};--tracks:${tracks};--hour:${hourHeight}px;--hours:${span / 60};--col-min:${colMin}px`,
  });
  const heads = el("div", { class: "time-heads" }, [el("span", { class: "time-corner", text: "时间" })]);
  const axis = el("div", { class: "time-axis" });
  for (let m = start; m < end; m += 60) {
    axis.append(el("span", { text: String(m / 60).padStart(2, "0") + ":00" }));
  }
  const body = el("div", { class: "time-body" }, [axis]);

  // Day view active lesson management (preserves scroll on left when clicking cards!)
  const dayLessonsList = isDay ? columns[0]?.lessons || [] : [];
  let activeDayUid = dayFocusLessonUid;
  if (isDay && !dayLessonsList.some(l => l.lessonUid === activeDayUid)) {
    activeDayUid = dayLessonsList[0]?.lessonUid || null;
  }

  const updateInspectorInPlace = (lesson) => {
    if (!inspectorEl || !renderDayInspector) return;
    activeDayUid = lesson?.lessonUid || null;
    grid.querySelectorAll(".time-event").forEach((node) => {
      const match = node.dataset.lessonUid === activeDayUid;
      node.classList.toggle("is-day-selected", match);
      node.setAttribute("aria-current", match ? "true" : "false");
    });
    renderDayInspector(inspectorEl, lesson, { isMobileDrawer: false });
  };

  const openMobileDayDrawer = (lesson) => {
    if (!mobileDrawerHost || !renderDayInspector || !lesson) return;
    if (cancelDrawerSpring) { cancelDrawerSpring(); cancelDrawerSpring = null; }
    mobileDrawerHost.hidden = false;
    mobileDrawerHost.replaceChildren();

    const backdrop = el("div", { class: "day-drawer-backdrop" });
    const drawer = el("section", {
      class: "day-mobile-drawer",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "学生课时进度与学情",
    });

    const trigger = document.activeElement;
    const currentY = () => new DOMMatrixReadOnly(getComputedStyle(drawer).transform).m42;
    const closeDrawer = () => {
      if (cancelDrawerSpring) { cancelDrawerSpring(); cancelDrawerSpring = null; }
      const h = drawer.offsetHeight || 420;
      backdrop.classList.remove("is-open");
      cancelDrawerSpring = animateDrawerSpring(drawer, currentY(), h + 24, () => {
        if (!root.hidden) trigger?.focus({preventScroll:true});
        mobileDrawerHost.hidden = true;
        mobileDrawerHost.replaceChildren();
      });
    };

    const handleBar = el("div", { class: "day-drawer-handle-row" }, [
      el("span", { class: "day-drawer-spacer", "aria-hidden": "true" }),
      el("button", {
        type: "button",
        class: "day-drawer-grabber",
        "aria-label": "关闭抽屉",
        onClick: closeDrawer,
      }, [el("span", { class: "sheet-grabber-bar", "aria-hidden": "true" })]),
      el("button", {
        type: "button",
        class: "day-drawer-close",
        "aria-label": "关闭",
        onClick: closeDrawer,
      }, [icon("close", 15)]),
    ]);

    // Touch drag-to-dismiss on handle
    let dragStartY = 0;
    let dragDelta = 0;
    let dragging = false;
    handleBar.addEventListener("pointerdown", (ev) => {
      if (cancelDrawerSpring) { cancelDrawerSpring(); cancelDrawerSpring = null; }
      dragging = true;
      dragStartY = ev.clientY - currentY();
      backdrop.classList.add("is-open");
      dragDelta = 0;
      (ev.target.closest("button") || handleBar).setPointerCapture?.(ev.pointerId);
    });
    handleBar.addEventListener("click", ev => {
      if (ev.detail && dragDelta > 6) ev.stopImmediatePropagation();
    }, true);
    handleBar.addEventListener("pointermove", (ev) => {
      if (!dragging) return;
      dragDelta = Math.max(0, ev.clientY - dragStartY);
      drawer.style.transform = `translate3d(0, ${dragDelta}px, 0)`;
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      if (dragDelta > 64) closeDrawer();
      else cancelDrawerSpring = animateDrawerSpring(drawer, dragDelta, 0);
    };
    handleBar.addEventListener("pointerup", endDrag);
    handleBar.addEventListener("pointercancel", endDrag);

    const drawerBody = el("div", { class: "day-drawer-body" });
    renderDayInspector(drawerBody, lesson, { isMobileDrawer: true, onClose: closeDrawer });

    backdrop.addEventListener("click", closeDrawer);
    drawer.addEventListener("keydown", ev => {
      if (ev.key === "Escape") { ev.preventDefault(); closeDrawer(); }
    });
    drawer.append(handleBar, drawerBody);
    mobileDrawerHost.append(backdrop, drawer);
    drawer.querySelector(".day-drawer-close").focus({preventScroll:true});

    requestAnimationFrame(() => {
      if (!drawer.isConnected || dragging || cancelDrawerSpring) return;
      backdrop.classList.add("is-open");
      const h = drawer.offsetHeight || 420;
      cancelDrawerSpring = animateDrawerSpring(drawer, h + 24, 0);
    });
  };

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
      const vMode = normalizeTimelineMode(l.mode);
      const isOnline = vMode === "online";
      const timeFull = `${l.startTime}–${l.endTime}`;
      const placeCode = l.roomId || "线上";
      const names = namesFor(l) || l.displayName;
      const info = [timeFull, placeCode, modes[vMode], names, l.courseShort].filter(Boolean).join(" · ");
      const pixels = (to - from) * hourHeight / 60;
      const isUltra = pixels < 36;
      const isCompact = !isUltra && pixels < 56;
      const isShort = !isUltra && !isCompact && pixels < 82;
      const size = isUltra ? " is-ultra" : isCompact ? " is-compact" : isShort ? " is-short" : l.isGroup ? " is-group" : "";
      const isSelectedDayCard = isDay && isDesktop && l.lessonUid === activeDayUid;

      const ringSize = isUltra || isCompact || safeZoom <= 0.6 ? 14 : isDay ? 17 : 15;
      const ringNode = hoursRingFor ? hoursRingFor(l, { size: ringSize }) : null;

      const placeBadge = el("span", { class: `te-place is-${vMode}` }, [
        el("span", { text: placeCode }),
      ]);

      const timeText = (isUltra || isCompact || (isWeek && safeZoom <= 0.6)) ? l.startTime : timeFull;

      const cardChildren = isUltra
        ? [
            el("div", { class: "te-ultra-row" }, [
              el("strong", { class: "te-time tabular", text: l.startTime }),
              placeBadge,
              el("span", { class: "time-names", text: names }),
              ringNode,
            ]),
          ]
        : [
            el("div", { class: "te-head" }, [
              el("div", { class: "te-head-left" }, [
                el("strong", { class: "te-time tabular", text: timeText }),
                placeBadge,
              ]),
              ringNode ? el("div", { class: "te-ring-slot" }, [ringNode]) : null,
            ]),
            el("div", { class: "te-body" }, [
              el("span", { class: "time-names", text: names }),
              el("span", { class: "time-course", text: l.courseShort }),
            ]),
          ];

      const handleClick = () => {
        if (isDay && isDesktop && renderDayInspector) {
          onSelectDayLesson?.(l);
          updateInspectorInPlace(l);
        } else if (isDay && !isDesktop && renderDayInspector) {
          onSelectDayLesson?.(l);
          openMobileDayDrawer(l);
        } else {
          openLesson(l);
        }
      };

      const isPast = isPastLessonSlot(day, to, now);
      col.append(button(
        `time-event is-${vMode}${size}${isPast ? " is-past" : ""}${isSelectedDayCard ? " is-day-selected" : ""}`,
        info,
        handleClick,
        cardChildren,
        {
          "data-lesson-uid": l.lessonUid,
          "data-day": day,
          "data-end-min": String(to),
          "aria-current": isSelectedDayCard ? "true" : null,
          title: info,
          style: `top:${(from - start) / span * 100}%;height:${(to - from) / span * 100}%;left:${lane / n * 100}%;width:${100 / n}%`,
        }
      ));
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

  if (isDay && isDesktop && inspectorEl && renderDayInspector) {
    const initialLesson = dayLessonsList.find(l => l.lessonUid === activeDayUid) || null;
    renderDayInspector(inspectorEl, initialLesson, { isMobileDrawer: false });
  }

  // On phones keep the selected day in view beside the sticky hour column.
  const focus = heads.querySelector('[aria-pressed="true"]');
  if (focus && grid.offsetWidth > viewport.clientWidth) {
    const count = Math.max(1, Math.round((viewport.clientWidth - axis.offsetWidth) / ((grid.offsetWidth - axis.offsetWidth) / units)));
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
