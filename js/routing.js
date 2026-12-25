/* suyue-shell-v3.0.1 */
import { navGraph, rooms } from "./floorplan-data.js?v=3.0.1";

export const DESK_ROOM_ID = "DESK";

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

export function isPhysicalRoomId(roomId) {
  return Boolean(roomId && roomId !== DESK_ROOM_ID && navGraph.roomDoorNode[roomId]);
}

export function nodeForRoomId(roomId) {
  if (!roomId || roomId === DESK_ROOM_ID) return navGraph.homeDeskNode;
  return navGraph.roomDoorNode[roomId] || navGraph.homeDeskNode;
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
 * Pure sequence inheritance for online lessons when no occupancy data is provided
 * (also used by Lite edition and fallback views):
 *  - Has preceding physical lesson -> stay in preceding lesson's room
 *  - First lesson(s) online followed by physical lesson -> enter next physical lesson's room early
 *  - All-day online only -> DESK
 */
export function resolveOnlineRoomsBySequence(fullDayLessons) {
  const result = new Map();
  const list = Array.isArray(fullDayLessons) ? fullDayLessons : [];
  let lastRoom = null;

  for (let i = 0; i < list.length; i++) {
    const l = list[i];
    if (l.mode !== "online") {
      const rid = l.roomId || null;
      result.set(l.lessonUid, {
        effectiveRoomId: rid,
        source: "scheduled",
        conflictFrom: null,
      });
      if (rid) lastRoom = rid;
      continue;
    }

    if (l.effectiveRoomId) {
      const rid = l.effectiveRoomId;
      result.set(l.lessonUid, {
        effectiveRoomId: rid,
        source: l.effectiveRoomSource || (rid === DESK_ROOM_ID ? "desk" : "recommended"),
        conflictFrom: l.effectiveRoomConflictFrom || null,
      });
      if (rid !== DESK_ROOM_ID) lastRoom = rid;
      continue;
    }

    if (lastRoom) {
      result.set(l.lessonUid, {
        effectiveRoomId: lastRoom,
        source: "stay_prev",
        conflictFrom: null,
      });
      continue;
    }

    let nextRoom = null;
    for (let j = i + 1; j < list.length; j++) {
      if (list[j].mode !== "online" && list[j].roomId) {
        nextRoom = list[j].roomId;
        break;
      }
    }
    if (nextRoom) {
      result.set(l.lessonUid, {
        effectiveRoomId: nextRoom,
        source: "early_next",
        conflictFrom: null,
      });
      lastRoom = nextRoom;
    } else {
      result.set(l.lessonUid, {
        effectiveRoomId: DESK_ROOM_ID,
        source: "desk",
        conflictFrom: null,
      });
    }
  }
  return result;
}

function getEffectiveInfo(lesson, resolvedMap) {
  const entry = resolvedMap?.get(lesson.lessonUid);
  if (entry) return entry;
  if (lesson.mode !== "online") {
    return { effectiveRoomId: lesson.roomId || null, source: "scheduled", conflictFrom: null };
  }
  const eff = lesson.effectiveRoomId || DESK_ROOM_ID;
  return {
    effectiveRoomId: eff,
    source: lesson.effectiveRoomSource || (eff === DESK_ROOM_ID ? "desk" : "recommended"),
    conflictFrom: lesson.effectiveRoomConflictFrom || null,
  };
}

/**
 * Compute full-day itinerary, sequence numbers, tight transfers,
 * same-room consecutive chains, revisits, and merged overview corridors.
 *
 * Online lessons inherit or use their resolved effectiveRoomId (staying in
 * previous room by default) rather than forcing a return to the workstation.
 *
 * IMPORTANT: Sequence numbers and routes are ALWAYS computed on fullDayLessons
 * (never renumbered when a student filter is active).
 */
export function buildDayItinerary(fullDayLessons, priorityLessonUid = null, effectiveRooms = null) {
  const resolvedMap = effectiveRooms instanceof Map
    ? effectiveRooms
    : resolveOnlineRoomsBySequence(fullDayLessons);

  const lessons = fullDayLessons.map((lesson, idx) => {
    const eff = getEffectiveInfo(lesson, resolvedMap);
    const effectiveRoomId = eff.effectiveRoomId;
    const effectivePhysicalRoomId = isPhysicalRoomId(effectiveRoomId) ? effectiveRoomId : null;
    return {
      lesson,
      seq: idx + 1,
      effectiveRoomId,
      effectivePhysicalRoomId,
      effectiveRoomSource: eff.source,
      effectiveRoomConflictFrom: eff.conflictFrom || null,
      chainedWithPrev: false,
      chainedWithNext: false,
      tightTransferFrom: null,
      incomingLeg: null,
    };
  });

  const byUid = new Map(lessons.map((item) => [item.lesson.lessonUid, item]));

  // Mark consecutive same-room lessons (including online lessons staying in room)
  // and tight transfers (0-15 min cross-zone)
  for (let i = 1; i < lessons.length; i++) {
    const prev = lessons[i - 1];
    const curr = lessons[i];
    const prevRoom = prev.effectiveRoomId;
    const currRoom = curr.effectiveRoomId;

    if (prevRoom && currRoom && prevRoom === currRoom) {
      prev.chainedWithNext = true;
      curr.chainedWithPrev = true;
    } else if (
      prev.effectivePhysicalRoomId &&
      curr.effectivePhysicalRoomId &&
      prev.effectivePhysicalRoomId[0] !== curr.effectivePhysicalRoomId[0]
    ) {
      const gapMs = curr.lesson.startMs - prev.lesson.endMs;
      if (gapMs >= 0 && gapMs <= 15 * 60_000) {
        curr.tightTransferFrom = {
          fromLessonUid: prev.lesson.lessonUid,
          fromRoomId: prev.effectivePhysicalRoomId,
          toRoomId: curr.effectivePhysicalRoomId,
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
      item.effectivePhysicalRoomId &&
      last.roomId === item.effectivePhysicalRoomId &&
      item.chainedWithPrev
    ) {
      last.items.push(item);
    } else {
      visits.push({
        roomId: item.effectivePhysicalRoomId,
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

    if (item.effectiveRoomId === DESK_ROOM_ID || (!item.effectivePhysicalRoomId && lesson.mode === "online")) {
      // Only return to workstation when the online lesson actually takes place at DESK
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

    const rid = item.effectivePhysicalRoomId;
    const targetNode = rid ? navGraph.roomDoorNode[rid] : null;
    if (!targetNode) continue;

    if (item.chainedWithPrev && currentNode === targetNode) {
      // Consecutive same-room lesson (offline or online staying in room): share prior incoming leg
      item.incomingLeg = lessons[i - 1].incomingLeg;
      continue;
    }

    const path = findShortestPath(currentNode, targetNode);
    if (path && path.nodes.length >= 2) {
      const leg = {
        id: `leg-${item.seq}-${rid}`,
        fromNode: currentNode,
        toNode: targetNode,
        fromRoomId: currentRoomId,
        toRoomId: rid,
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
    currentRoomId = rid;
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

  // Build per-room summary for map badges and hit areas (including rooms hosting online lessons)
  const roomSummaries = new Map();
  for (const item of lessons) {
    const rid = item.effectivePhysicalRoomId;
    if (!rid) continue;
    if (!roomSummaries.has(rid)) {
      roomSummaries.set(rid, {
        roomId: rid,
        items: [],
        visits: [],
        hasOmo: false,
        hasOnline: false,
        displaySeq: item.seq,
        displayCount: 1,
      });
    }
    const summary = roomSummaries.get(rid);
    summary.items.push(item);
    if (item.lesson.mode === "omo") summary.hasOmo = true;
    if (item.lesson.mode === "online") summary.hasOnline = true;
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
  const onlineDeskItems = onlineItems.filter((it) => !it.effectivePhysicalRoomId);

  return {
    lessons,
    byUid,
    visits,
    legs,
    overviewSegments,
    roomSummaries,
    onlineItems,
    onlineDeskItems,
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
 * Online lessons participate via their effectiveRoomId:
 * - Online at DESK (only when all-day online or zero rooms available) -> { kind: "online", atDesk: true, label: "工位 · 线上课" }
 * - Same effective room as immediately preceding lesson -> { kind: "same-room", ... }
 * - Preceding lesson had a physical effective room -> route from prev room door
 * - Otherwise (first lesson or preceding was at DESK) -> route from homeDeskNode ("工位")
 */
export function computeSingleRoute(fullDayLessons, targetLessonUid, effectiveRooms = null) {
  if (!fullDayLessons || !fullDayLessons.length || !targetLessonUid) {
    return { kind: "none", targetLesson: null, leg: null, label: "" };
  }
  const idx = fullDayLessons.findIndex((l) => l.lessonUid === targetLessonUid);
  if (idx < 0) {
    return { kind: "none", targetLesson: null, leg: null, label: "" };
  }
  const resolvedMap = effectiveRooms instanceof Map
    ? effectiveRooms
    : resolveOnlineRoomsBySequence(fullDayLessons);

  const target = fullDayLessons[idx];
  const targetEff = getEffectiveInfo(target, resolvedMap);
  const targetRoomId = targetEff.effectiveRoomId;
  const isOnlineTarget = target.mode === "online";

  if (!targetRoomId || targetRoomId === DESK_ROOM_ID) {
    // Only returns to desk if previous lesson was in a physical room
    const prev = idx > 0 ? fullDayLessons[idx - 1] : null;
    const prevEff = prev ? getEffectiveInfo(prev, resolvedMap) : null;
    const prevRoomId = prevEff && isPhysicalRoomId(prevEff.effectiveRoomId) ? prevEff.effectiveRoomId : null;
    if (prevRoomId) {
      const originNode = navGraph.roomDoorNode[prevRoomId];
      const path = findShortestPath(originNode, navGraph.homeDeskNode);
      if (path && path.nodes.length >= 2) {
        const points = simplifyCollinearPoints(path.points);
        const gapMinutes = Math.max(0, Math.round((target.startMs - prev.endMs) / 60_000));
        return {
          kind: "route",
          targetLesson: target,
          isOnline: isOnlineTarget,
          atDesk: true,
          originKind: "room",
          originRoomId: prevRoomId,
          toRoomId: DESK_ROOM_ID,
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
          label: `${prevRoomId} → 工位`,
        };
      }
    }
    return {
      kind: "online",
      targetLesson: target,
      isOnline: true,
      atDesk: true,
      toRoomId: DESK_ROOM_ID,
      leg: null,
      label: "工位 · 线上课",
    };
  }

  if (!isPhysicalRoomId(targetRoomId)) {
    return { kind: "none", targetLesson: target, leg: null, label: "" };
  }

  const prev = idx > 0 ? fullDayLessons[idx - 1] : null;
  const prevEff = prev ? getEffectiveInfo(prev, resolvedMap) : null;
  const prevRoomId = prevEff && isPhysicalRoomId(prevEff.effectiveRoomId) ? prevEff.effectiveRoomId : null;

  if (prevRoomId && prevRoomId === targetRoomId) {
    return {
      kind: "same-room",
      targetLesson: target,
      isOnline: isOnlineTarget,
      fromRoomId: prevRoomId,
      toRoomId: targetRoomId,
      leg: null,
      label: isOnlineTarget ? `${targetRoomId} · 留室线上课` : "原教室上课",
    };
  }

  const hasPrevRoom = Boolean(prevRoomId);
  const originNode = hasPrevRoom
    ? navGraph.roomDoorNode[prevRoomId]
    : navGraph.homeDeskNode;
  const originKind = hasPrevRoom ? "room" : "desk";
  const originRoomId = hasPrevRoom ? prevRoomId : null;
  const targetNode = navGraph.roomDoorNode[targetRoomId];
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
    isOnline: isOnlineTarget,
    atDesk: false,
    originKind,
    originRoomId,
    toRoomId: targetRoomId,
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
    label: originKind === "desk" ? `工位 → ${targetRoomId}` : `${originRoomId} → ${targetRoomId}`,
  };
}

function hhmmToMin(hhmm) {
  if (!hhmm || typeof hhmm !== "string") return 0;
  if (hhmm === "24:00") return 1440;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function formatChain(seq, planLessons = null) {
  if (!seq.length) return "";
  const parts = [];
  let i = 0;
  while (i < seq.length) {
    let j = i + 1;
    while (j < seq.length && seq[j] === seq[i]) j++;
    const count = j - i;
    const raw = seq[i] === DESK_ROOM_ID ? "工位" : seq[i];
    let hasOnline = false;
    let allOnline = false;
    if (Array.isArray(planLessons)) {
      let onlineCnt = 0;
      for (let k = i; k < j; k++) {
        if (planLessons[k]?.isOnline) onlineCnt++;
      }
      hasOnline = onlineCnt > 0;
      allOnline = onlineCnt === count;
    }
    const base = count > 1 ? `${raw}×${count}` : raw;
    if (allOnline && raw !== "工位") {
      parts.push(`${base}(线上)`);
    } else if (hasOnline && raw === "工位") {
      parts.push(`${base}(线上)`);
    } else {
      parts.push(base);
    }
    i = j;
  }
  return parts.join(" → ");
}

/**
 * Deterministic Room-Stay SOP optimizer for a single date (full sequence: physical + online).
 *
 * Confirmed online-lesson rules:
 *  A. Has preceding physical lesson & prev room is free during online slot -> stay in prev room (0 switches, even if small).
 *  B. Prev room is occupied during online slot -> treat online lesson as flexible large-room candidate (needsLarge=true, needsOmo=false)
 *     in full-day DP: prefer merging with next physical room or closest free large room; fallback to small room / DESK only if no large room is free.
 *  C. First lesson of day is online:
 *     - Followed by physical lesson whose room is free -> enter next room early (0 switches).
 *     - Followed by physical lesson whose room is busy -> recommend free large room (joining DP).
 *     - All-day online only -> default DESK, with free large rooms offered in compare plans.
 *  D. Physical -> Online -> Physical sandwich: online lesson participates in full-day DP, switch count, walk distance, and conflict monitoring.
 */
export function computeRoomStayPlans(schedule, dateYmd, options = {}) {
  const { includeLabs = false } = options;
  const allLessons = Array.isArray(schedule?.lessons) ? schedule.lessons : [];
  const occ = schedule?.classroomOccupancy || null;
  const dayLessons = allLessons
    .filter((l) => l.date === dateYmd)
    .slice()
    .sort((a, b) => a.startMs - b.startMs);

  const planLessons = [];
  const physLessons = [];
  for (let i = 0; i < dayLessons.length; i++) {
    const l = dayLessons[i];
    const isOnline = l.mode === "online";
    const isKnownPhys = !isOnline && Boolean(l.roomId && navGraph.roomDoorNode[l.roomId]);
    if (!isOnline && !isKnownPhys) continue;
    const item = {
      dayIdx: i,
      seq: i + 1,
      lesson: l,
      isOnline,
      startMin: hhmmToMin(l.startTime),
      endMin: hhmmToMin(l.endTime),
      needsLarge: isOnline
        ? true
        : (getRoomById(l.roomId)?.roomSize === "large" ||
           Boolean(l.isGroup) ||
           (Array.isArray(l.studentIds) && l.studentIds.length > 1)),
      needsOmo: !isOnline && l.mode === "omo",
    };
    planLessons.push(item);
    if (!isOnline) physLessons.push(item);
  }

  const fallbackEffectiveRooms = resolveOnlineRoomsBySequence(dayLessons);

  if (!occ || !Array.isArray(occ.activeRooms) || !occ.activeRooms.length ||
      (occ.coveredDates && !occ.coveredDates.includes(dateYmd)) ||
      !schedule.windowDays?.some((day) => day.date === dateYmd)) {
    return {
      ok: false,
      reason: "no_occupancy",
      date: dateYmd,
      dayLessons,
      planLessons,
      physLessons,
      effectiveRooms: fallbackEffectiveRooms,
      plans: [],
    };
  }
  if (planLessons.length === 0) {
    return {
      ok: true,
      status: "no_lessons",
      date: dateYmd,
      dayLessons,
      planLessons,
      physLessons,
      effectiveRooms: fallbackEffectiveRooms,
      plans: [],
    };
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
  const distDesk = (rid) =>
    rid === DESK_ROOM_ID ? 0 : distNodes(navGraph.homeDeskNode, navGraph.roomDoorNode[rid]);
  const distRooms = (a, b) => {
    if (a === b) return 0;
    return distNodes(nodeForRoomId(a), nodeForRoomId(b));
  };

  // Historical OMO & group usage evidence across the whole schedule window
  const omoCount = new Map();
  const groupCount = new Map();
  for (const l of allLessons) {
    if (!l.roomId) continue;
    if (l.mode === "omo") omoCount.set(l.roomId, (omoCount.get(l.roomId) || 0) + 1);
    if (l.isGroup && l.mode !== "online") groupCount.set(l.roomId, (groupCount.get(l.roomId) || 0) + 1);
  }

  // Strip owner's own physical bookings on dateYmd to obtain true other-teacher occupancy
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
  const activeSet = new Set(activeRooms);
  const labNotes = occ.labNotes || {};

  const isFree = (rid, sMin, eMin) => {
    if (rid === DESK_ROOM_ID) return true;
    const busy = otherBusy.get(rid);
    if (!busy) return true;
    return !busy.some(([bs, be]) => bs < eMin && sMin < be);
  };

  // Adjacent scheduled rooms for each lesson (online lessons may stay in adjacent small rooms)
  const adjacentScheduledRooms = planLessons.map((p, k) => {
    const s = new Set();
    if (!p.isOnline) return s;
    for (let j = k - 1; j >= 0; j--) {
      if (!planLessons[j].isOnline && planLessons[j].lesson.roomId) {
        s.add(planLessons[j].lesson.roomId);
        break;
      }
    }
    for (let j = k + 1; j < planLessons.length; j++) {
      if (!planLessons[j].isOnline && planLessons[j].lesson.roomId) {
        s.add(planLessons[j].lesson.roomId);
        break;
      }
    }
    return s;
  });

  const roomIssue = (rid, p, idxHint = -1) => {
    if (rid === DESK_ROOM_ID) {
      return p.isOnline ? "" : "线下课不能在工位上课";
    }
    if (!isFree(rid, p.startMin, p.endMin)) return "已被占用";
    if (!activeSet.has(rid)) return "已停用";
    if (!p.isOnline && rid !== p.lesson.roomId && labNotes[rid] && !includeLabs) return "当前不可选";
    if (p.isOnline && labNotes[rid] && !includeLabs) return "当前不可选";
    if (!p.isOnline && p.needsLarge && roomById.get(rid)?.roomSize !== "large") return "不满足大教室要求";
    // For online lessons, staying in an adjacent small room is explicitly allowed; moving to a non-adjacent room still passes if free
    void idxHint;
    return "";
  };

  const fits = (rid, p, { requireOmo = false, allowLabs = includeLabs, allowSmallForOnline = false } = {}) => {
    if (rid === DESK_ROOM_ID) return p.isOnline;
    const r = roomById.get(rid);
    if (!r || !activeSet.has(rid)) return false;
    if (!isFree(rid, p.startMin, p.endMin)) return false;
    if (labNotes[rid] && !allowLabs && p.lesson.roomId !== rid) return false;
    if (p.isOnline) {
      if (allowSmallForOnline) return true;
      return r.roomSize === "large";
    }
    if (p.needsLarge && r.roomSize !== "large") return false;
    if (requireOmo && p.needsOmo && (omoCount.get(rid) || 0) === 0) return false;
    return true;
  };

  const pickBestOnlineFallback = (p, anchorPrevRid, anchorNextRid) => {
    const anchor = anchorPrevRid || anchorNextRid;
    const scoreRoom = (rid) => anchor ? distRooms(anchor, rid) : distDesk(rid);
    const freeLarge = activeRooms
      .filter((rid) => !labNotes[rid] && roomById.get(rid)?.roomSize === "large" && isFree(rid, p.startMin, p.endMin))
      .sort((a, b) => scoreRoom(a) - scoreRoom(b) || distDesk(a) - distDesk(b));
    if (freeLarge.length) return { roomId: freeLarge[0], source: "recommended_large" };

    const freeSmall = activeRooms
      .filter((rid) => !labNotes[rid] && roomById.get(rid)?.roomSize !== "large" && isFree(rid, p.startMin, p.endMin))
      .sort((a, b) => scoreRoom(a) - scoreRoom(b) || distDesk(a) - distDesk(b));
    if (freeSmall.length) return { roomId: freeSmall[0], source: "recommended_small" };

    return { roomId: DESK_ROOM_ID, source: "desk_fallback" };
  };

  // Compute baseline sequence + default effectiveRoom resolution (respecting Scenes A, B, C, D)
  const baselineSeq = [];
  const baselineMeta = new Map();
  const onlineConflicts = [];

  for (let k = 0; k < planLessons.length; k++) {
    const p = planLessons[k];
    if (!p.isOnline) {
      baselineSeq.push(p.lesson.roomId);
      baselineMeta.set(p.lesson.lessonUid, {
        effectiveRoomId: p.lesson.roomId,
        source: "scheduled",
        conflictFrom: null,
      });
      continue;
    }

    // All-day online only -> default DESK (Scene C2)
    if (physLessons.length === 0) {
      baselineSeq.push(DESK_ROOM_ID);
      baselineMeta.set(p.lesson.lessonUid, {
        effectiveRoomId: DESK_ROOM_ID,
        source: "desk",
        conflictFrom: null,
      });
      continue;
    }

    const prevRid = k > 0 && baselineSeq[k - 1] !== DESK_ROOM_ID ? baselineSeq[k - 1] : null;
    let nextPhysRid = null;
    for (let j = k + 1; j < planLessons.length; j++) {
      if (!planLessons[j].isOnline) {
        nextPhysRid = planLessons[j].lesson.roomId;
        break;
      }
    }

    if (prevRid) {
      // Scene A: previous room is free -> stay in previous room (regardless of size)
      if (activeSet.has(prevRid) && isFree(prevRid, p.startMin, p.endMin)) {
        baselineSeq.push(prevRid);
        baselineMeta.set(p.lesson.lessonUid, {
          effectiveRoomId: prevRid,
          source: "stay_prev",
          conflictFrom: null,
        });
        continue;
      }
      // Scene B: previous room is occupied during online slot -> prefer next physical room if free, else recommend best large room
      const busySlots = (otherBusy.get(prevRid) || [])
        .filter(([bs, be]) => bs < p.endMin && p.startMin < be)
        .map(([, , st, et]) => `${st}-${et}`);

      let picked;
      if (getRoomById(nextPhysRid)?.roomSize === "large" && activeSet.has(nextPhysRid) && isFree(nextPhysRid, p.startMin, p.endMin)) {
        picked = { roomId: nextPhysRid, source: "early_next" };
      } else {
        picked = pickBestOnlineFallback(p, prevRid, nextPhysRid);
      }
      baselineSeq.push(picked.roomId);
      baselineMeta.set(p.lesson.lessonUid, {
        effectiveRoomId: picked.roomId,
        source: picked.source,
        conflictFrom: prevRid,
      });
      onlineConflicts.push({
        seq: p.seq,
        lesson: p.lesson,
        wantedRoom: prevRid,
        conflictSlots: busySlots,
        fallbackRoom: picked.roomId,
      });
      continue;
    }

    // Scene C1: first lesson is online, followed by physical lesson
    if (nextPhysRid && activeSet.has(nextPhysRid) && isFree(nextPhysRid, p.startMin, p.endMin)) {
      baselineSeq.push(nextPhysRid);
      baselineMeta.set(p.lesson.lessonUid, {
        effectiveRoomId: nextPhysRid,
        source: "early_next",
        conflictFrom: null,
      });
    } else {
      const busySlots = nextPhysRid
        ? (otherBusy.get(nextPhysRid) || [])
            .filter(([bs, be]) => bs < p.endMin && p.startMin < be)
            .map(([, , st, et]) => `${st}-${et}`)
        : [];
      const picked = pickBestOnlineFallback(p, null, nextPhysRid);
      baselineSeq.push(picked.roomId);
      baselineMeta.set(p.lesson.lessonUid, {
        effectiveRoomId: picked.roomId,
        source: picked.source,
        conflictFrom: nextPhysRid || null,
      });
      if (nextPhysRid) {
        onlineConflicts.push({
          seq: p.seq,
          lesson: p.lesson,
          wantedRoom: nextPhysRid,
          conflictSlots: busySlots,
          fallbackRoom: picked.roomId,
        });
      }
    }
  }

  const stepWalk = (k, prevRid, curRid) => {
    if (k === 0) return distDesk(curRid);
    return distRooms(prevRid, curRid);
  };

  // Conflict diagnosis for each lesson's baseline room
  const lessonDiagnostics = planLessons.map((p, k) => {
    const curRid = baselineSeq[k];
    const next = planLessons[k + 1] || null;
    const conflictsAfter = next && curRid !== DESK_ROOM_ID
      ? (otherBusy.get(curRid) || []).filter(([bs, be]) => bs < next.endMin && next.startMin < be)
      : [];
    const gapToNext = next ? Math.round((next.lesson.startMs - p.lesson.endMs) / 60_000) : null;
    return {
      seq: p.seq,
      lesson: p.lesson,
      isOnline: p.isOnline,
      roomId: curRid,
      roomName: curRid === DESK_ROOM_ID ? "工位" : (getRoomById(curRid)?.name || null),
      roomSize: curRid === DESK_ROOM_ID ? "desk" : (getRoomById(curRid)?.roomSize || "small"),
      canStayForNext: next
        ? (curRid !== DESK_ROOM_ID && isFree(curRid, next.startMin, next.endMin) && (next.isOnline || !next.needsLarge || getRoomById(curRid)?.roomSize === "large"))
        : true,
      nextConflictSlots: conflictsAfter.map(([, , st, et]) => `${st}-${et}`),
      gapToNext,
      otherBusySlots: curRid === DESK_ROOM_ID ? [] : (otherBusy.get(curRid) || []).map(([, , st, et]) => `${st}-${et}`),
    };
  });

  const evalSeq = (seq, meta = {}) => {
    let walk = 0;
    let switches = 0;
    let tightSwitches = 0;
    const unverifiedOmoRooms = new Set();
    const changed = [];
    for (let k = 0; k < planLessons.length; k++) {
      const rid = seq[k];
      walk += stepWalk(k, k > 0 ? seq[k - 1] : null, rid);
      if (k > 0 && rid !== seq[k - 1]) {
        switches++;
        const gapMin = Math.round((planLessons[k].lesson.startMs - planLessons[k - 1].lesson.endMs) / 60_000);
        if (gapMin >= 0 && gapMin <= 15) tightSwitches++;
      }
      if (planLessons[k].needsOmo && rid !== DESK_ROOM_ID && (omoCount.get(rid) || 0) === 0) {
        unverifiedOmoRooms.add(rid);
      }
      const origRid = planLessons[k].isOnline ? baselineSeq[k] : planLessons[k].lesson.roomId;
      if (rid !== origRid) {
        changed.push({
          seq: planLessons[k].seq,
          startTime: planLessons[k].lesson.startTime,
          endTime: planLessons[k].lesson.endTime,
          mode: planLessons[k].lesson.mode,
          displayName: planLessons[k].lesson.displayName,
          courseShort: planLessons[k].lesson.courseShort,
          from: origRid,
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
      chain: formatChain(seq, planLessons),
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
        name: rid === DESK_ROOM_ID ? "工位" : (getRoomById(rid)?.name || null),
        roomSize: rid === DESK_ROOM_ID ? "desk" : (getRoomById(rid)?.roomSize || "small"),
        omoCount: rid === DESK_ROOM_ID ? 0 : (omoCount.get(rid) || 0),
        groupCount: rid === DESK_ROOM_ID ? 0 : (groupCount.get(rid) || 0),
        distDesk: distDesk(rid),
        allDayFree: rid === DESK_ROOM_ID ? true : !otherBusy.has(rid),
      })),
    };
  };

  const baseline = evalSeq(baselineSeq, {
    id: "baseline",
    tag: physLessons.length === 0 ? "默认工位" : "原排课",
    note: physLessons.length === 0 ? "全天仅线上课 · 默认在工位上" : "系统默认教室安排",
  });
  baseline.savingsPct = 0;

  // All-day online only (Scene C2): baseline is DESK, offer top free large rooms as compare options
  if (physLessons.length === 0) {
    const largeCandidates = activeRooms
      .filter((rid) => !labNotes[rid] && roomById.get(rid)?.roomSize === "large" && planLessons.every((p) => isFree(rid, p.startMin, p.endMin)))
      .sort((a, b) => distDesk(a) - distDesk(b))
      .slice(0, 3);
    const onlinePlans = largeCandidates.map((rid, idx) => {
      const seq = planLessons.map(() => rid);
      const ev = evalSeq(seq, {
        id: `online_large_${idx + 1}`,
        tag: idx === 0 ? "最近空大房" : "可选空大房",
        subtitle: "全天仅线上课 · 可去大教室上",
      });
      ev.savingsPct = 0;
      return ev;
    });
    return {
      ok: true,
      status: "online_only",
      date: dateYmd,
      generatedAt: schedule?.generatedAt || null,
      activeRoomCount: activeRooms.length,
      occupiedRoomCount: Object.keys(rawDaySlots).length,
      dayLessons,
      planLessons,
      physLessons,
      effectiveRooms: baselineMeta,
      onlineConflicts,
      lessonDiagnostics,
      baseline,
      recommended: baseline,
      plans: onlinePlans,
      roomIssue,
      evaluatePlan: (seq, meta) => {
        const ev = evalSeq(seq, meta);
        ev.savingsPct = 0;
        return ev;
      },
      backupRooms: largeCandidates.map((rid) => ({
        roomId: rid,
        name: getRoomById(rid)?.name || null,
        omoCount: omoCount.get(rid) || 0,
        groupCount: groupCount.get(rid) || 0,
        distDesk: distDesk(rid),
        allDayFree: !otherBusy.has(rid),
      })),
    };
  }

  if (planLessons.length === 1) {
    return {
      ok: true,
      status: "single_lesson",
      date: dateYmd,
      generatedAt: schedule?.generatedAt || null,
      activeRoomCount: activeRooms.length,
      occupiedRoomCount: Object.keys(rawDaySlots).length,
      dayLessons,
      planLessons,
      physLessons,
      effectiveRooms: baselineMeta,
      onlineConflicts,
      lessonDiagnostics,
      baseline,
      recommended: baseline,
      plans: [baseline],
      roomIssue,
      evaluatePlan: (seq, meta) => {
        const ev = evalSeq(seq, meta);
        ev.savingsPct = 0;
        return ev;
      },
      backupRooms: [],
    };
  }

  // Exact DP optimizer across ALL planLessons (physical + online)
  const solveDp = ({
    fixFirst = true,
    requireOmo = true,
    allowedRoomSet = null,
    preferOwnScore = false,
  }) => {
    const n = planLessons.length;
    const candidates = planLessons.map((p, k) => {
      if (k === 0 && fixFirst) return [baselineSeq[0]];
      const pool = allowedRoomSet ? activeRooms.filter((r) => allowedRoomSet.has(r)) : activeRooms;
      if (p.isOnline) {
        const free = activeRooms.filter(r => !labNotes[r] && isFree(r, p.startMin, p.endMin));
        const large = free.filter(r => roomById.get(r)?.roomSize === "large");
        // A small room is valid for staying put or arriving early, never
        // as a shortcut around a blocked anchor when large rooms exist.
        const candidates = large.length
          ? free.filter(r => large.includes(r) || (adjacentScheduledRooms[k].has(r) && baselineSeq[k] === r))
          : free;
        if (!candidates.length) return allowedRoomSet ? [] : [DESK_ROOM_ID];
        return candidates.filter(r => !allowedRoomSet || allowedRoomSet.has(r));
      }
      const valid = pool.filter((r) => fits(r, p, { requireOmo }));
      return valid.length ? valid : (allowedRoomSet ? [] : [p.lesson.roomId]);
    });
    if (candidates.some((c) => !c.length)) return null;

    // Cost tuple: [switches, tightSwitches, unverifiedOmo, deskPenalty, walk, -evidenceBonus]
    const better = (a, b) => {
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return a[i] < b[i];
      }
      return false;
    };

    let dp = new Map();
    for (const rid of candidates[0]) {
      const unv = planLessons[0].needsOmo && rid !== DESK_ROOM_ID && (omoCount.get(rid) || 0) === 0 ? 1 : 0;
      const deskPen = rid === DESK_ROOM_ID ? 1 : 0;
      const ev = rid === DESK_ROOM_ID ? 0 : (
        (omoCount.get(rid) || 0) * 10 +
        (groupCount.get(rid) || 0) * 15 +
        (preferOwnScore && ownByRoom.has(rid) ? 120 : 0) +
        (planLessons[0].isOnline && roomById.get(rid)?.roomSize === "large" ? 30 : 0)
      );
      dp.set(rid, { cost: [0, 0, unv, deskPen, distDesk(rid), -ev], seq: [rid] });
    }

    for (let k = 1; k < n; k++) {
      const nextDp = new Map();
      const gapMin = Math.round((planLessons[k].lesson.startMs - planLessons[k - 1].lesson.endMs) / 60_000);
      for (const cur of candidates[k]) {
        const unv = planLessons[k].needsOmo && cur !== DESK_ROOM_ID && (omoCount.get(cur) || 0) === 0 ? 1 : 0;
        const deskPen = cur === DESK_ROOM_ID ? 1 : 0;
        const ev = cur === DESK_ROOM_ID ? 0 : (
          (omoCount.get(cur) || 0) * 10 +
          (groupCount.get(cur) || 0) * 15 +
          (preferOwnScore && ownByRoom.has(cur) ? 120 : 0) +
          (planLessons[k].isOnline && roomById.get(cur)?.roomSize === "large" ? 30 : 0)
        );
        let best = null;
        for (const [prev, st] of dp.entries()) {
          const sw = prev === cur ? 0 : 1;
          const tight = sw && gapMin >= 0 && gapMin <= 15 ? 1 : 0;
          const w = stepWalk(k, prev, cur);
          const candCost = [
            st.cost[0] + sw,
            st.cost[1] + tight,
            st.cost[2] + unv,
            st.cost[3] + deskPen,
            st.cost[4] + w,
            st.cost[5] - ev,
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
      const finalCost = [st.cost[0], st.cost[1], st.cost[2], st.cost[3], st.cost[4] + distDesk(lastRid), st.cost[5]];
      if (!bestFinal || better(finalCost, bestFinal.cost)) {
        bestFinal = { cost: finalCost, seq: st.seq };
      }
    }
    return bestFinal ? bestFinal.seq : null;
  };

  // Strict greedy follow-up rule: stay in current room if free & fits, else go to baseline room
  const strictSeq = [baselineSeq[0]];
  for (let k = 1; k < planLessons.length; k++) {
    const prevRid = strictSeq[k - 1];
    const p = planLessons[k];
    if (prevRid !== DESK_ROOM_ID && fits(prevRid, p, { requireOmo: false, allowSmallForOnline: true })) {
      strictSeq.push(prevRid);
    } else {
      strictSeq.push(baselineSeq[k]);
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
    if (!seq || seq.length !== planLessons.length || seq.some((rid, idx) => roomIssue(rid, planLessons[idx], idx))) {
      return null;
    }
    const key = seq.join("|");
    if (seenKeys.has(key)) return null;
    seenKeys.add(key);
    const evaluated = evaluatePlan(seq, meta);
    rawPlans.push(evaluated);
    return evaluated;
  };

  const ownRoomSet = new Set(physLessons.map((p) => p.lesson.roomId));

  // 1. Steady keep-first (OMO-verified, prefers own booked rooms)
  const steadyOwnSeq = solveDp({ fixFirst: true, requireOmo: true, allowedRoomSet: ownRoomSet, preferOwnScore: true });
  const steadyAnySeq = solveDp({ fixFirst: true, requireOmo: true, preferOwnScore: true });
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
    subtitle: "不改第 1 节 · 设备与容量已验证",
  });

  // 2. Keep-first shortest walk (OMO-verified)
  const shortKeepFirstSeq = solveDp({ fixFirst: true, requireOmo: true, preferOwnScore: false });
  addPlan(shortKeepFirstSeq, {
    id: "short_keep_first",
    tag: "不改首节最短",
    subtitle: "不改第 1 节 · 离工位最近且设备已验证",
  });

  // 3. Strict greedy stay-in-place
  const planStrict = addPlan(strictSeq, {
    id: "strict",
    tag: "严格顺延",
    subtitle: "仅在冲突时换室，其余原地留堂",
  });

  // 4. Zero-switch OMO-safe (can change lesson #1)
  const zeroSafeSeq = solveDp({ fixFirst: false, requireOmo: true, preferOwnScore: false });
  const planZeroSafe = addPlan(zeroSafeSeq, {
    id: "zero_safe",
    tag: zeroSafeSeq && new Set(zeroSafeSeq).size === 1 ? "零换房最稳" : "全局最稳",
    subtitle: "可调第 1 节 · 设备与容量已验证",
  });

  // 5. Zero-switch shortest walk (unrestricted OMO)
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

  // 6. Conservative own-rooms-only OMO-safe fallback
  if (planStrict && planStrict.unverifiedOmoRooms.length > 0) {
    const conservativeSeq = solveDp({ fixFirst: true, requireOmo: true, allowedRoomSet: ownRoomSet });
    addPlan(conservativeSeq, {
      id: "own_safe",
      tag: "仅用原订教室",
      subtitle: "不新借教室 · 规避设备未验证的教室",
    });
  }

  // Deterministic Primary Recommendation
  let recommended = baseline;
  if (baseline.switches === 0 && onlineConflicts.length === 0) {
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

  // Backup all-day-free OMO-verified large rooms
  const usedInRec = new Set(recommended.seq);
  const backupRooms = activeRooms
    .filter((rid) => {
      if (usedInRec.has(rid) || labNotes[rid]) return false;
      const r = roomById.get(rid);
      if (!r || r.roomSize !== "large") return false;
      if (planLessons.some((p) => p.needsOmo) && (omoCount.get(rid) || 0) === 0) return false;
      return planLessons.every((p) => isFree(rid, p.startMin, p.endMin));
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

  return {
    ok: true,
    status: baseline.switches === 0 && onlineConflicts.length === 0 ? "already_optimal" : "optimized",
    date: dateYmd,
    generatedAt: schedule?.generatedAt || null,
    activeRoomCount: activeRooms.length,
    occupiedRoomCount: Object.keys(rawDaySlots).length,
    dayLessons,
    planLessons,
    physLessons,
    effectiveRooms: baselineMeta,
    onlineConflicts,
    lessonDiagnostics,
    baseline,
    recommended,
    plans: rawPlans,
    roomIssue,
    evaluatePlan,
    backupRooms,
  };
}
