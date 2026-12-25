/* suyue-shell-v2.6.0 */
// The full unlocked window is the source of truth. Filtering the UI never
// changes a student's sequence, including group, online and OMO lessons.
const warningMinutes = new Set([600, 480, 360, 240, 120]);

export function buildMilestones(lessons) {
  const byStudent = new Map();
  const result = new Map();
  for (const lesson of lessons) {
    result.set(lesson.lessonUid, new Map());
    for (const id of new Set(lesson.studentIds)) {
      if (!byStudent.has(id)) byStudent.set(id, []);
      byStudent.get(id).push(lesson);
    }
  }

  for (const [id, series] of byStudent) {
    series.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs ||
      a.lessonUid.localeCompare(b.lessonUid));
    let remaining = 0;
    for (let i = series.length - 1; i >= 0; i--) {
      const lesson = series[i];
      const labels = [];
      if (i === 0) labels.push("首课");
      if (warningMinutes.has(remaining)) labels.push(`剩余${remaining / 60}h`);
      if (i === series.length - 1) labels.push("末课");
      result.get(lesson.lessonUid).set(id, { labels, remaining });
      remaining += Math.round((lesson.endMs - lesson.startMs) / 60000);
    }
  }
  return result;
}
