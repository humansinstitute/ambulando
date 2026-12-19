// Date-only values represent local calendar days. UTC arithmetic avoids DST gaps.
export function streak(dates, today) {
  const ordinal = (date) => Date.parse(date + "T00:00:00Z") / 86400000;
  let previous = -Infinity, run = 0, best = 0;
  for (const date of [...new Set(dates)].sort()) {
    if (date > today) break;
    const next = ordinal(date);
    run = next === previous + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    previous = next;
  }
  return { current: previous >= ordinal(today) - 1 ? run : 0, best };
}

export function checkin(doc, date, today) {
  const measures = doc.measures.filter((m) => m.type !== "time");
  const days = new Map(measures.map((m) => [m.id, []]));
  const answers = new Map();
  const logged = new Set();
  for (const entry of doc.entries) {
    const history = days.get(entry.measure);
    if (!history) continue;
    if (entry.date === date) answers.set(entry.measure, entry);
    if (!entry.value.trim()) continue;
    history.push(entry.date);
    logged.add(entry.date);
  }
  const items = measures.map((m) => ({
    m, entry: answers.get(m.id), stats: streak(days.get(m.id), today),
  }));
  const missing = items.filter(({ entry }) => !entry?.value.trim());
  return { items, missing, stats: streak(logged, today) };
}
