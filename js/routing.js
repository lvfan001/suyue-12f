/* suyue-shell-v2.2.0 */
import { navGraph, rooms } from "./floorplan-data.js?v=2.2.0";

const roomById = new Map(rooms.map((r) => [r.id, r]));

// Build undirected weighted adjacency list from navGraph
const adjacency = new Map();
for (const id of Object.keys(navGraph.nodes)) {
  adjacency.set(id, []);
}
for (const [a, b, length] of navGraph.edges) {
  adjacency.get(a).push([b, length]);
  adjacency.get(b).push([a, length]);
}

export function getRoomById(roomId) {
  return roomById.get(roomId) || null;
}

export function findShortestPath(fromNode, toNode) {
  if (!fromNode || !toNode) return null;
  if (fromNode === toNode) {
    const pt = navGraph.nodes[fromNode];
    return { nodes: [fromNode], points: pt ? [pt] : [], distance: 0 };
  }

  const dist = new Map([[fromNode, 0]]);
  const prev = new Map();
  const visited = new Set();
  // Small graph (~140 nodes): simple priority array is fast and zero-dependency
  const queue = [[0, fromNode]];

  while (queue.length > 0) {
    let minIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      if (queue[i][0] < queue[minIdx][0]) minIdx = i;
    }
    const [cost, cur] = queue.splice(minIdx, 1)[0];
    if (visited.has(cur)) continue;
    visited.add(cur);
    if (cur === toNode) break;

    const neighbors = adjacency.get(cur) || [];
    for (const [next, weight] of neighbors) {
      if (visited.has(next)) continue;
      const alt = cost + weight;
      if (alt < (dist.get(next) ?? Infinity)) {
        dist.set(next, alt);
        prev.set(next, cur);
        queue.push([alt, next]);
      }
    }
  }

  if (!prev.has(toNode)) return null;

  const nodes = [];
  let cur = toNode;
  while (cur !== undefined) {
    nodes.push(cur);
    cur = prev.get(cur);
  }
  nodes.reverse();
  const points = nodes.map((id) => navGraph.nodes[id]);
  return {
    nodes,
    points,
    distance: dist.get(toNode),
  };
}

/**
 * Remove collinear intermediate points ONLY for SVG rendering.
 * Corner turns are always preserved.
 */
export function simplifyCollinearPoints(points) {
  if (!points || points.length <= 2) return points ? points.slice() : [];
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [x0, y0] = out[out.length - 1];
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const collinearX = x0 === x1 && x1 === x2;
    const collinearY = y0 === y1 && y1 === y2;
    if (!collinearX && !collinearY) {
      out.push(points[i]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

function edgeKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Compute full-day itinerary, sequence numbers, tight transfers,
 * same-room consecutive chains, revisits, and merged overview corridors.
 *
 * IMPORTANT: Sequence numbers and routes are ALWAYS computed on fullDayLessons
 * (never renumbered when a student filter is active).
 */
export function buildDayItinerary(fullDayLessons, priorityLessonUid = null) {
  const lessons = fullDayLessons.map((lesson, idx) => ({
    lesson,
    seq: idx + 1,
    chainedWithPrev: false,
    chainedWithNext: false,
    tightTransferFrom: null,
    incomingLeg: null,
  }));

  const byUid = new Map(lessons.map((item) => [item.lesson.lessonUid, item]));

  // Mark consecutive same-room lessons and tight transfers (0-15 min cross-zone)
  for (let i = 1; i < lessons.length; i++) {
    const prev = lessons[i - 1];
    const curr = lessons[i];
    const prevRoom = prev.lesson.roomId;
    const currRoom = curr.lesson.roomId;

    if (prevRoom && currRoom && prevRoom === currRoom) {
      prev.chainedWithNext = true;
      curr.chainedWithPrev = true;
    } else if (prevRoom && currRoom && prevRoom[0] !== currRoom[0]) {
      const gapMs = curr.lesson.startMs - prev.lesson.endMs;
      if (gapMs >= 0 && gapMs <= 15 * 60_000) {
        curr.tightTransferFrom = {
          fromLessonUid: prev.lesson.lessonUid,
          fromRoomId: prevRoom,
          toRoomId: currRoom,
          gapMinutes: Math.round(gapMs / 60_000),
          windowStartMs: prev.lesson.endMs - 15 * 60_000,
          windowEndMs: curr.lesson.startMs,
        };
      }
    }
  }

  // Group consecutive same-room visits for map badge merging
  const visits = [];
  for (const item of lessons) {
    const last = visits[visits.length - 1];
    if (
      last &&
      item.lesson.roomId &&
      last.roomId === item.lesson.roomId &&
      item.chainedWithPrev
    ) {
      last.items.push(item);
    } else {
      visits.push({
        roomId: item.lesson.roomId,
        isOnline: item.lesson.mode === "online",
        items: [item],
        startSeq: item.seq,
      });
    }
  }

  // Build route legs starting from homeDeskNode
  const legs = [];
  let currentNode = navGraph.homeDeskNode;
  let currentRoomId = null;

  for (let i = 0; i < lessons.length; i++) {
    const item = lessons[i];
    const { lesson } = item;

    if (lesson.mode === "online") {
      // Online lesson returns to workstation if currently at a room
      if (currentNode !== navGraph.homeDeskNode) {
        const path = findShortestPath(currentNode, navGraph.homeDeskNode);
        if (path && path.nodes.length >= 2) {
          const leg = {
            id: `leg-${item.seq}-home`,
            fromNode: currentNode,
            toNode: navGraph.homeDeskNode,
            fromRoomId: currentRoomId,
            toRoomId: null,
            toLessonUid: lesson.lessonUid,
            toSeq: item.seq,
            isReturnToDesk: true,
            isTightTransfer: false,
            gapMinutes: null,
            nodes: path.nodes,
            points: simplifyCollinearPoints(path.points),
            distance: path.distance,
          };
          legs.push(leg);
          item.incomingLeg = leg;
        }
      }
      currentNode = navGraph.homeDeskNode;
      currentRoomId = null;
      continue;
    }

    const targetNode = navGraph.roomDoorNode[lesson.roomId];
    if (!targetNode) continue;

    if (item.chainedWithPrev && currentNode === targetNode) {
      // Consecutive same-room lesson: no inter-room walking leg; share prior visit's incoming leg
      item.incomingLeg = lessons[i - 1].incomingLeg;
      continue;
    }

    const path = findShortestPath(currentNode, targetNode);
    if (path && path.nodes.length >= 2) {
      const leg = {
        id: `leg-${item.seq}-${lesson.roomId}`,
        fromNode: currentNode,
        toNode: targetNode,
        fromRoomId: currentRoomId,
        toRoomId: lesson.roomId,
        toLessonUid: lesson.lessonUid,
        toSeq: item.seq,
        isReturnToDesk: false,
        isTightTransfer: Boolean(item.tightTransferFrom),
        gapMinutes: item.tightTransferFrom ? item.tightTransferFrom.gapMinutes : null,
        nodes: path.nodes,
        points: simplifyCollinearPoints(path.points),
        distance: path.distance,
      };
      legs.push(leg);
      item.incomingLeg = leg;
    }
    currentNode = targetNode;
    currentRoomId = lesson.roomId;
  }

  // Merge overlapping round-trip edges for overview layer (excluding tight-transfer legs drawn separately)
  const seenOverviewEdges = new Set();
  const overviewSegments = [];
  for (const leg of legs) {
    if (leg.isTightTransfer) continue;
    let run = [];
    for (let i = 1; i < leg.nodes.length; i++) {
      const a = leg.nodes[i - 1];
      const b = leg.nodes[i];
      const key = edgeKey(a, b);
      if (!seenOverviewEdges.has(key)) {
        seenOverviewEdges.add(key);
        if (run.length === 0) {
          run.push(navGraph.nodes[a], navGraph.nodes[b]);
        } else {
          run.push(navGraph.nodes[b]);
        }
      } else if (run.length >= 2) {
        overviewSegments.push(simplifyCollinearPoints(run));
        run = [];
      }
    }
    if (run.length >= 2) {
      overviewSegments.push(simplifyCollinearPoints(run));
    }
  }

  // Build per-room summary for map badges and hit areas
  const roomSummaries = new Map();
  for (const item of lessons) {
    const rid = item.lesson.roomId;
    if (!rid) continue;
    if (!roomSummaries.has(rid)) {
      roomSummaries.set(rid, {
        roomId: rid,
        items: [],
        visits: [],
        hasOmo: false,
        displaySeq: item.seq,
        displayCount: 1,
      });
    }
    const summary = roomSummaries.get(rid);
    summary.items.push(item);
    if (item.lesson.mode === "omo") summary.hasOmo = true;
  }

  for (const visit of visits) {
    if (!visit.roomId) continue;
    const summary = roomSummaries.get(visit.roomId);
    if (summary) summary.visits.push(visit);
  }

  // Choose single badge seq + optional consecutive ×N count for each active room
  for (const summary of roomSummaries.values()) {
    let chosenVisit = summary.visits[0];
    if (priorityLessonUid) {
      const matchingVisit = summary.visits.find((v) =>
        v.items.some((it) => it.lesson.lessonUid === priorityLessonUid)
      );
      if (matchingVisit) chosenVisit = matchingVisit;
    }
    summary.displaySeq = chosenVisit.startSeq;
    summary.displayCount = chosenVisit.items.length;
  }

  const onlineItems = lessons.filter((it) => it.lesson.mode === "online");

  return {
    lessons,
    byUid,
    visits,
    legs,
    overviewSegments,
    roomSummaries,
    onlineItems,
  };
}

/**
 * Compute directional arrowhead placements along a simplified polyline:
 * sparingly placed on long corridor segments to keep single routes clean.
 */
export function computeRouteArrows(points) {
  if (!points || points.length < 2) return [];
  const arrows = [];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1];
    const [x2, y2] = points[i];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 220) continue;
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (len >= 560) {
      arrows.push({ x: x1 + dx * 0.42, y: y1 + dy * 0.42, angle });
      arrows.push({ x: x1 + dx * 0.76, y: y1 + dy * 0.76, angle });
    } else {
      arrows.push({ x: x1 + dx * 0.56, y: y1 + dy * 0.56, angle });
    }
  }
  return arrows;
}

/**
 * Compute the single V3 route leg for a target lesson.
 * - Online target -> { kind: "online", label: "线上课" }
 * - Same room as immediately preceding lesson -> { kind: "same-room", label: "原教室上课" }
 * - Preceding lesson is offline/OMO -> route from prev room door
 * - Otherwise (first lesson or preceding was online) -> route from liftLobbyNode ("电梯厅")
 */
export function computeSingleRoute(fullDayLessons, targetLessonUid) {
  if (!fullDayLessons || !fullDayLessons.length || !targetLessonUid) {
    return { kind: "none", targetLesson: null, leg: null, label: "" };
  }
  const idx = fullDayLessons.findIndex((l) => l.lessonUid === targetLessonUid);
  if (idx < 0) {
    return { kind: "none", targetLesson: null, leg: null, label: "" };
  }
  const target = fullDayLessons[idx];
  if (target.mode === "online" || !target.roomId) {
    return { kind: "online", targetLesson: target, leg: null, label: "线上课" };
  }
  const prev = idx > 0 ? fullDayLessons[idx - 1] : null;
  if (prev && prev.mode !== "online" && prev.roomId === target.roomId) {
    return {
      kind: "same-room",
      targetLesson: target,
      fromRoomId: prev.roomId,
      leg: null,
      label: "原教室上课",
    };
  }
  const hasPrevRoom = Boolean(prev && prev.mode !== "online" && prev.roomId && navGraph.roomDoorNode[prev.roomId]);
  const originNode = hasPrevRoom
    ? navGraph.roomDoorNode[prev.roomId]
    : navGraph.liftLobbyNode || navGraph.homeDeskNode;
  const originKind = hasPrevRoom ? "room" : "lobby";
  const originRoomId = hasPrevRoom ? prev.roomId : null;
  const targetNode = navGraph.roomDoorNode[target.roomId];
  const path = findShortestPath(originNode, targetNode);
  if (!path || path.nodes.length < 2) {
    return { kind: "none", targetLesson: target, leg: null, label: "" };
  }
  const points = simplifyCollinearPoints(path.points);
  const gapMinutes = prev
    ? Math.max(0, Math.round((target.startMs - prev.endMs) / 60_000))
    : null;
  return {
    kind: "route",
    targetLesson: target,
    originKind,
    originRoomId,
    toRoomId: target.roomId,
    gapMinutes,
    leg: {
      originNode,
      originPoint: points[0],
      destPoint: points[points.length - 1],
      nodes: path.nodes,
      points,
      distance: path.distance,
      arrows: computeRouteArrows(points),
    },
    label: originKind === "lobby" ? `电梯厅 → ${target.roomId}` : `${originRoomId} → ${target.roomId}`,
  };
}

function hhmmToMin(hhmm) {
  if (!hhmm || typeof hhmm !== "string") return 0;
  if (hhmm === "24:00") return 1440;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function formatChain(seq) {
  if (!seq.length) return "";
  const parts = [];
  let i = 0;
  while (i < seq.length) {
    let j = i + 1;
    while (j < seq.length && seq[j] === seq[i]) j++;
    const count = j - i;
    parts.push(count > 1 ? `${seq[i]}×${count}` : seq[i]);
    i = j;
  }
  return parts.join(" → ");
}

/**
 * Deterministic Room-Stay SOP optimizer for a single date.
 * Minimizes classroom switches and walking distance while verifying
 * occupancy (excluding owner's own slots), room size, labs, and OMO/group history.
 */
export function computeRoomStayPlans(schedule, dateYmd, options = {}) {
  const { includeLabs = false } = options;
  const allLessons = Array.isArray(schedule?.lessons) ? schedule.lessons : [];
  const occ = schedule?.classroomOccupancy || null;
  const dayLessons = allLessons
    .filter((l) => l.date === dateYmd)
    .slice()
    .sort((a, b) => a.startMs - b.startMs);

  const physIndices = [];
  for (let i = 0; i < dayLessons.length; i++) {
    const l = dayLessons[i];
    if (l.mode !== "online" && l.roomId && navGraph.roomDoorNode[l.roomId]) {
      physIndices.push(i);
    }
  }
  const physLessons = physIndices.map((idx) => ({
    dayIdx: idx,
    seq: idx + 1,
    lesson: dayLessons[idx],
    startMin: hhmmToMin(dayLessons[idx].startTime),
    endMin: hhmmToMin(dayLessons[idx].endTime),
    needsLarge:
      getRoomById(dayLessons[idx].roomId)?.roomSize === "large" ||
      Boolean(dayLessons[idx].isGroup) ||
      (Array.isArray(dayLessons[idx].studentIds) && dayLessons[idx].studentIds.length > 1),
    needsOmo: dayLessons[idx].mode === "omo",
  }));

  if (!occ || !Array.isArray(occ.activeRooms) || !occ.activeRooms.length ||
      !schedule.windowDays?.some((day) => day.date === dateYmd)) {
    return { ok: false, reason: "no_occupancy", date: dateYmd, dayLessons, physLessons, plans: [] };
  }
  if (physLessons.length === 0) {
    return { ok: true, status: "no_physical", date: dateYmd, dayLessons, physLessons, plans: [] };
  }

  // Distance cache
  const distCache = new Map();
  const distNodes = (a, b) => {
    if (a === b) return 0;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (distCache.has(key)) return distCache.get(key);
    const d = findShortestPath(a, b)?.distance ?? 1e6;
    distCache.set(key, d);
    return d;
  };
  const distDesk = (rid) => distNodes(navGraph.homeDeskNode, navGraph.roomDoorNode[rid]);
  const distRooms = (a, b) => distNodes(navGraph.roomDoorNode[a], navGraph.roomDoorNode[b]);

  // Historical OMO & group usage evidence across the whole schedule window
  const omoCount = new Map();
  const groupCount = new Map();
  for (const l of allLessons) {
    if (!l.roomId) continue;
    if (l.mode === "omo") omoCount.set(l.roomId, (omoCount.get(l.roomId) || 0) + 1);
    if (l.isGroup && l.mode !== "online") groupCount.set(l.roomId, (groupCount.get(l.roomId) || 0) + 1);
  }

  // Strip owner's own bookings on dateYmd to obtain true other-teacher occupancy
  const rawDaySlots = occ.slots?.[dateYmd] || {};
  const ownByRoom = new Map();
  for (const p of physLessons) {
    const rid = p.lesson.roomId;
    if (!ownByRoom.has(rid)) ownByRoom.set(rid, []);
    ownByRoom.get(rid).push([p.lesson.startTime, p.lesson.endTime]);
  }
  const otherBusy = new Map();
  for (const [rid, slist] of Object.entries(rawDaySlots)) {
    const remainingOwn = (ownByRoom.get(rid) || []).slice();
    const others = [];
    for (const [st, et] of slist) {
      const ownPos = remainingOwn.findIndex(([os, oe]) => os === st && oe === et);
      if (ownPos !== -1) {
        remainingOwn.splice(ownPos, 1);
      } else {
        others.push([hhmmToMin(st), hhmmToMin(et), st, et]);
      }
    }
    if (others.length) otherBusy.set(rid, others);
  }

  const activeRooms = occ.activeRooms.filter((rid) => Boolean(roomById.get(rid) && navGraph.roomDoorNode[rid]));
  const labNotes = occ.labNotes || {};

  const isFree = (rid, sMin, eMin) => {
    const busy = otherBusy.get(rid);
    if (!busy) return true;
    return !busy.some(([bs, be]) => bs < eMin && sMin < be);
  };

  const roomIssue = (rid, p) => {
    if (!isFree(rid, p.startMin, p.endMin)) return "已被占用";
    if (!activeRooms.includes(rid)) return "已停用";
    if (rid !== p.lesson.roomId && labNotes[rid] && !includeLabs) return "当前不可选";
    if (p.needsLarge && roomById.get(rid)?.roomSize !== "large") return "不满足大教室要求";
    return "";
  };

  const fits = (rid, p, { requireOmo = false, allowLabs = includeLabs } = {}) => {
    const r = roomById.get(rid);
    if (!r) return false;
    if (!isFree(rid, p.startMin, p.endMin)) return false;
    if (labNotes[rid] && !allowLabs && p.lesson.roomId !== rid) return false;
    if (p.needsLarge && r.roomSize !== "large") return false;
    if (requireOmo && p.needsOmo && (omoCount.get(rid) || 0) === 0) return false;
    return true;
  };

  // Detect whether an online lesson sits between physical lesson k-1 and k
  const hasOnlineBetween = [];
  for (let k = 0; k < physLessons.length; k++) {
    if (k === 0) {
      hasOnlineBetween.push(false);
    } else {
      hasOnlineBetween.push(physLessons[k].dayIdx > physLessons[k - 1].dayIdx + 1);
    }
  }

  const stepWalk = (k, prevRid, curRid) => {
    if (k === 0) return distDesk(curRid);
    if (hasOnlineBetween[k]) return distDesk(prevRid) + distDesk(curRid);
    return distRooms(prevRid, curRid);
  };

  // Conflict diagnosis for each original lesson's room
  const lessonDiagnostics = physLessons.map((p, k) => {
    const next = physLessons[k + 1] || null;
    const conflictsAfter = next
      ? (otherBusy.get(p.lesson.roomId) || []).filter(([bs, be]) => bs < next.endMin && next.startMin < be)
      : [];
    const gapToNext = next ? Math.round((next.lesson.startMs - p.lesson.endMs) / 60_000) : null;
    return {
      seq: p.seq,
      lesson: p.lesson,
      roomId: p.lesson.roomId,
      roomName: getRoomById(p.lesson.roomId)?.name || null,
      roomSize: getRoomById(p.lesson.roomId)?.roomSize || "small",
      canStayForNext: next ? isFree(p.lesson.roomId, next.startMin, next.endMin) && (!next.needsLarge || getRoomById(p.lesson.roomId)?.roomSize === "large") : true,
      nextConflictSlots: conflictsAfter.map(([, , st, et]) => `${st}-${et}`),
      gapToNext,
      otherBusySlots: (otherBusy.get(p.lesson.roomId) || []).map(([, , st, et]) => `${st}-${et}`),
    };
  });

  const evalSeq = (seq, meta = {}) => {
    let walk = 0;
    let switches = 0;
    let tightSwitches = 0;
    const unverifiedOmoRooms = new Set();
    const changed = [];
    for (let k = 0; k < physLessons.length; k++) {
      const rid = seq[k];
      walk += stepWalk(k, k > 0 ? seq[k - 1] : null, rid);
      if (k > 0 && rid !== seq[k - 1]) {
        switches++;
        const gapMin = Math.round((physLessons[k].lesson.startMs - physLessons[k - 1].lesson.endMs) / 60_000);
        if (!hasOnlineBetween[k] && gapMin >= 0 && gapMin <= 15) tightSwitches++;
      }
      if (physLessons[k].needsOmo && (omoCount.get(rid) || 0) === 0) {
        unverifiedOmoRooms.add(rid);
      }
      if (rid !== physLessons[k].lesson.roomId) {
        changed.push({
          seq: physLessons[k].seq,
          startTime: physLessons[k].lesson.startTime,
          endTime: physLessons[k].lesson.endTime,
          mode: physLessons[k].lesson.mode,
          displayName: physLessons[k].lesson.displayName,
          courseShort: physLessons[k].lesson.courseShort,
          from: physLessons[k].lesson.roomId,
          to: rid,
        });
      }
    }
    const returnWalk = distDesk(seq[seq.length - 1]);
    const totalWalk = walk + returnWalk;
    const usedSet = new Set(seq);
    const origSet = new Set(physLessons.map((p) => p.lesson.roomId));
    const releaseRooms = [...origSet].filter((r) => !usedSet.has(r));
    return {
      ...meta,
      seq,
      chain: formatChain(seq),
      switches,
      tightSwitches,
      walkNoReturn: walk,
      returnWalk,
      totalWalk,
      unverifiedOmoRooms: [...unverifiedOmoRooms],
      changed,
      releaseRooms,
      uniqueRooms: [...usedSet],
      roomStats: [...usedSet].map((rid) => ({
        roomId: rid,
        name: getRoomById(rid)?.name || null,
        roomSize: getRoomById(rid)?.roomSize || "small",
        omoCount: omoCount.get(rid) || 0,
        groupCount: groupCount.get(rid) || 0,
        distDesk: distDesk(rid),
        allDayFree: !otherBusy.has(rid),
      })),
    };
  };

  const baseline = evalSeq(
    physLessons.map((p) => p.lesson.roomId),
    { id: "baseline", tag: "原排课", note: "系统默认教室安排" }
  );

  if (physLessons.length === 1) {
    return {
      ok: true,
      status: "single_lesson",
      date: dateYmd,
      dayLessons,
      physLessons,
      lessonDiagnostics,
      baseline,
      recommended: baseline,
      plans: [baseline],
      roomIssue,
    };
  }

  // Exact DP optimizer for minimum switches + OMO safety + walking distance
  const solveDp = ({
    fixFirst = true,
    requireOmo = true,
    allowedRoomSet = null,
    preferOwnScore = false,
  }) => {
    const n = physLessons.length;
    const candidates = physLessons.map((p, k) => {
      if (k === 0 && fixFirst) return [p.lesson.roomId];
      const pool = allowedRoomSet ? activeRooms.filter((r) => allowedRoomSet.has(r)) : activeRooms;
      const valid = pool.filter((r) => fits(r, p, { requireOmo }));
      return valid.length ? valid : (allowedRoomSet ? [] : [p.lesson.roomId]);
    });
    if (candidates.some((c) => !c.length)) return null;

    // Cost tuple: [switches, tightSwitches, unverifiedOmo, walk, -evidenceBonus]
    const better = (a, b) => {
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return a[i] < b[i];
      }
      return false;
    };

    let dp = new Map();
    for (const rid of candidates[0]) {
      const unv = physLessons[0].needsOmo && (omoCount.get(rid) || 0) === 0 ? 1 : 0;
      const ev = (omoCount.get(rid) || 0) * 10 + (groupCount.get(rid) || 0) * 15 + (preferOwnScore && ownByRoom.has(rid) ? 120 : 0);
      dp.set(rid, { cost: [0, 0, unv, distDesk(rid), -ev], seq: [rid] });
    }

    for (let k = 1; k < n; k++) {
      const nextDp = new Map();
      const gapMin = Math.round((physLessons[k].lesson.startMs - physLessons[k - 1].lesson.endMs) / 60_000);
      for (const cur of candidates[k]) {
        const unv = physLessons[k].needsOmo && (omoCount.get(cur) || 0) === 0 ? 1 : 0;
        const ev = (omoCount.get(cur) || 0) * 10 + (groupCount.get(cur) || 0) * 15 + (preferOwnScore && ownByRoom.has(cur) ? 120 : 0);
        let best = null;
        for (const [prev, st] of dp.entries()) {
          const sw = prev === cur ? 0 : 1;
          const tight = sw && !hasOnlineBetween[k] && gapMin >= 0 && gapMin <= 15 ? 1 : 0;
          const w = stepWalk(k, prev, cur);
          const candCost = [
            st.cost[0] + sw,
            st.cost[1] + tight,
            st.cost[2] + unv,
            st.cost[3] + w,
            st.cost[4] - ev,
          ];
          if (!best || better(candCost, best.cost)) {
            best = { cost: candCost, seq: [...st.seq, cur] };
          }
        }
        if (best) nextDp.set(cur, best);
      }
      dp = nextDp;
    }

    let bestFinal = null;
    for (const [lastRid, st] of dp.entries()) {
      const finalCost = [st.cost[0], st.cost[1], st.cost[2], st.cost[3] + distDesk(lastRid), st.cost[4]];
      if (!bestFinal || better(finalCost, bestFinal.cost)) {
        bestFinal = { cost: finalCost, seq: st.seq };
      }
    }
    return bestFinal ? bestFinal.seq : null;
  };

  // Strict greedy follow-up rule: stay in current room if free & fits, else go to scheduled room
  const strictSeq = [physLessons[0].lesson.roomId];
  for (let k = 1; k < physLessons.length; k++) {
    const prevRid = strictSeq[k - 1];
    if (fits(prevRid, physLessons[k], { requireOmo: false })) {
      strictSeq.push(prevRid);
    } else {
      strictSeq.push(physLessons[k].lesson.roomId);
    }
  }

  const rawPlans = [];
  const seenKeys = new Set();
  const evaluatePlan = (seq, meta) => {
    const evaluated = evalSeq(seq, meta);
    evaluated.savingsPct = baseline.totalWalk > 0
      ? Math.round(((baseline.totalWalk - evaluated.totalWalk) / baseline.totalWalk) * 100)
      : 0;
    return evaluated;
  };
  const addPlan = (seq, meta) => {
    if (!seq || seq.some((rid, idx) => roomIssue(rid, physLessons[idx]))) return null;
    const key = seq.join("|");
    if (seenKeys.has(key)) return null;
    seenKeys.add(key);
    const evaluated = evaluatePlan(seq, meta);
    rawPlans.push(evaluated);
    return evaluated;
  };

  const ownRoomSet = new Set(physLessons.map((p) => p.lesson.roomId));

  // 1. Steady keep-first (OMO-verified, prefers own booked rooms with strong OMO/group track record)
  const steadyOwnSeq = solveDp({ fixFirst: true, requireOmo: true, allowedRoomSet: ownRoomSet, preferOwnScore: true });
  const steadyAnySeq = solveDp({ fixFirst: true, requireOmo: true, preferOwnScore: true });
  // Prefer own-booked target room if same switch count and within ~400 SVG units of shortest OMO-verified
  let steadyPicked = steadyAnySeq;
  if (steadyOwnSeq && steadyAnySeq) {
    const eOwn = evalSeq(steadyOwnSeq);
    const eAny = evalSeq(steadyAnySeq);
    if (eOwn.switches <= eAny.switches && eOwn.totalWalk <= eAny.totalWalk + 450) {
      steadyPicked = steadyOwnSeq;
    }
  }
  const planSteady = addPlan(steadyPicked, {
    id: "steady",
    tag: "最稳少换",
    subtitle: "不改第 1 节 · OMO/大室已验证",
  });

  // 2. Keep-first shortest walk (OMO-verified, e.g. D9 -> E3×4)
  const shortKeepFirstSeq = solveDp({ fixFirst: true, requireOmo: true, preferOwnScore: false });
  addPlan(shortKeepFirstSeq, {
    id: "short_keep_first",
    tag: "不改首节最短",
    subtitle: "不改第 1 节 · 离工位最近且有 OMO 记录",
  });

  // 3. Strict greedy stay-in-place
  const planStrict = addPlan(strictSeq, {
    id: "strict",
    tag: "严格顺延",
    subtitle: "仅在冲突时进下一节原教室，其余原地留堂",
  });

  // 4. Zero-switch OMO-safe (can change lesson #1)
  const zeroSafeSeq = solveDp({ fixFirst: false, requireOmo: true, preferOwnScore: false });
  const planZeroSafe = addPlan(zeroSafeSeq, {
    id: "zero_safe",
    tag: zeroSafeSeq && new Set(zeroSafeSeq).size === 1 ? "零换房最稳" : "全局最稳",
    subtitle: "可调第 1 节 · OMO/大室已验证",
  });

  // 5. Zero-switch shortest walk (unrestricted OMO, e.g. E5×5)
  const zeroMinSeq = solveDp({ fixFirst: false, requireOmo: false, preferOwnScore: false });
  if (zeroMinSeq) {
    const eMin = evalSeq(zeroMinSeq);
    const refWalk = planZeroSafe ? planZeroSafe.totalWalk : Infinity;
    if (eMin.totalWalk < refWalk - 150) {
      addPlan(zeroMinSeq, {
        id: "zero_min",
        tag: new Set(zeroMinSeq).size === 1 ? "零换房最短" : "全局最短",
        subtitle: "可调第 1 节 · 路程极限最短",
      });
    }
  }

  // 6. Conservative own-rooms-only OMO-safe fallback (e.g. D9 -> E5×2 -> D8×2)
  if (planStrict && planStrict.unverifiedOmoRooms.length > 0) {
    const conservativeSeq = solveDp({ fixFirst: true, requireOmo: true, allowedRoomSet: ownRoomSet });
    addPlan(conservativeSeq, {
      id: "own_safe",
      tag: "仅用原订教室",
      subtitle: "不新借教室 · 规避未验证 OMO 教室",
    });
  }

  // Deterministic Primary Recommendation
  let recommended = baseline;
  if (baseline.switches === 0) {
    recommended = baseline;
  } else if (planStrict && planStrict.switches === 0 && planStrict.unverifiedOmoRooms.length === 0) {
    recommended = planStrict;
  } else if (planSteady && planSteady.switches <= 1 && planSteady.unverifiedOmoRooms.length === 0) {
    recommended = planSteady;
  } else if (planZeroSafe && planZeroSafe.switches === 0) {
    recommended = planZeroSafe;
  } else {
    recommended = planSteady || planZeroSafe || planStrict || baseline;
  }

  // Also list up to 3 backup all-day-free OMO-verified large rooms in same/nearby zone
  const usedInRec = new Set(recommended.seq);
  const backupRooms = activeRooms
    .filter((rid) => {
      if (usedInRec.has(rid) || labNotes[rid]) return false;
      const r = roomById.get(rid);
      if (!r || r.roomSize !== "large") return false;
      if (physLessons.some((p) => p.needsOmo) && (omoCount.get(rid) || 0) === 0) return false;
      return physLessons.every((p) => isFree(rid, p.startMin, p.endMin));
    })
    .map((rid) => ({
      roomId: rid,
      name: roomById.get(rid)?.name || null,
      omoCount: omoCount.get(rid) || 0,
      groupCount: groupCount.get(rid) || 0,
      distDesk: distDesk(rid),
      allDayFree: !otherBusy.has(rid),
    }))
    .sort((a, b) => a.distDesk - b.distDesk)
    .slice(0, 3);

  baseline.savingsPct = 0;

  return {
    ok: true,
    status: baseline.switches === 0 ? "already_optimal" : "optimized",
    date: dateYmd,
    generatedAt: schedule?.generatedAt || null,
    activeRoomCount: activeRooms.length,
    occupiedRoomCount: Object.keys(rawDaySlots).length,
    dayLessons,
    physLessons,
    lessonDiagnostics,
    baseline,
    recommended,
    plans: rawPlans,
    roomIssue,
    evaluatePlan,
    backupRooms,
  };
}

