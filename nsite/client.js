import Alpine from "@alpinejs/csp";
import { liveQuery } from "dexie";
import { renderChartCard, formatDuration } from "../public/charts.js";
import { checkin } from "./checkin.js";
import { legacy } from "./import.js";
import { AccountChanged, TransientError, openVault, day, types, check } from "./vault.js";

const $ = (s) => document.querySelector(s);
const panel = $("#panel");
const labels = [
  "Number",
  "Text",
  "Good / Bad",
  "Good / Fine / Bad",
  "Multiple choice",
  "Rating",
  "Time",
];
const tabs = ["Daily", "Timers", "Measures", "Results"];
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
function node(tag, text = "", cls = "") {
  const n = document.createElement(tag);
  n.textContent = text;
  n.className = cls;
  return n;
}
function input(type, value = "") {
  const n = node("input");
  n.type = type;
  n.value = value;
  return n;
}
function button(text, click, selected = false) {
  const n = node("button", text);
  n.type = "button";
  n.onclick = click;
  n.setAttribute("aria-pressed", String(selected));
  return n;
}
Alpine.store("tracker", { status: "" });
Alpine.start();
const store = Alpine.store("tracker");
let vault,
  row,
  doc,
  busy = false,
  tab = "Daily",
  date = day(new Date()),
  generation = 0;
let timer, syncing = false, paused = false, failures = 0, retryAt = 0;
let editing = false, deferred;
panel.addEventListener("input", () => { editing = true; });
panel.addEventListener("focusout", () => {
  setTimeout(() => {
    if (deferred && !editing && !panel.contains(document.activeElement)) refreshUI();
  }, 0);
});

function schedule(delay = 30000) {
  clearTimeout(timer);
  if (paused || document.hidden || !navigator.onLine) return;
  timer = setTimeout(() => void sync(), Math.max(delay, retryAt - Date.now()));
}
function recovered() {
  failures = retryAt = 0;
  paused = false;
  schedule();
}
function failure(e) {
  if (e instanceof AccountChanged) return lock();
  if (e instanceof TransientError) {
    retryAt = Date.now() + Math.min(300000, 2000 * 2 ** failures++);
    schedule(0);
    $("#error").textContent = e.message + " Retrying automatically.";
  } else {
    paused = true;
    clearTimeout(timer);
    $("#error").textContent = e.message + " Automatic sync paused. Use Sync to retry.";
  }
}
async function sync(manual = false) {
  if (!doc || syncing || (!manual && (paused || document.hidden))) return;
  if (busy) return schedule(500);
  syncing = true;
  try {
    await vault.refresh();
    if (failures || paused || manual) $("#error").textContent = "";
    recovered();
  } catch (e) {
    failure(e);
  } finally {
    syncing = false;
  }
}
function resume() {
  if (!doc || document.hidden || syncing) return;
  if (paused || !navigator.onLine || retryAt > Date.now()) {
    void vault.identity().catch(lock);
    if (paused || !navigator.onLine) return;
  }
  schedule(300);
}
window.addEventListener("focus", resume);
window.addEventListener("pageshow", resume);
window.addEventListener("online", () => {
  retryAt = 0;
  resume();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(timer);
  else resume();
});

async function run(fn) {
  if (busy) return;
  busy = true;
  $("#error").textContent = "";
  panel.disabled = true;
  try {
    await fn();
  } catch (e) {
    $("#error").textContent = e.message;
  } finally {
    busy = false;
    panel.disabled = !doc || !!row?.pending;
  }
}
let advanceFrom;
function mutate(change, advance = undefined) {
  if (deferred) {
    $("#error").textContent = "Another device saved changes. Copy your edit before switching tabs to load the new data.";
    return;
  }
  return run(async () => {
    const draft = structuredClone(doc);
    change(draft);
    try {
      await vault.save(row, draft, () => { editing = false; advanceFrom = advance; });
      recovered();
    } catch (e) {
      failure(e);
    }
  });
}
function drawAvatar(owner) {
  const ctx = $("#avatar canvas").getContext("2d");
  ctx.clearRect(0, 0, 100, 100);
  for (let i = 0; i < 15; i++) {
    const seed = owner.charCodeAt(i + 5);
    if (seed % 3 === 0 && i !== 8) continue;
    ctx.fillStyle = seed % 2 ? "#f5d193" : "#acedd1";
    const x = (i % 3) * 20;
    const y = Math.floor(i / 3) * 20;
    ctx.fillRect(x + 2, y + 2, 16, 16);
    ctx.fillRect(82 - x, y + 2, 16, 16);
  }
}
function refreshUI() {
  editing = false;
  if (deferred) {
    ({ row, doc } = deferred);
    deferred = null;
  }
  $("main").hidden = !doc;
  $("#open").hidden = !!doc;
  $("#avatar").hidden = !doc;
  $("#owner").hidden = !!doc;
  if (!doc) return;
  $("h1").textContent = tab === "Daily" ? "Tracker" : tab;
  store.status = row.pending
    ? "Encrypted draft pending. Sync to retry now."
    : "Saved · Revision " + row.revision;
  $("#discard").hidden = !row.pending;
  $("#restore").hidden = !!doc.measures.length || !!row.pending;
  panel.disabled = busy || !!row.pending;
  $("nav").replaceChildren(
    ...tabs.map((t) =>
      button(
        t === "Measures" ? "Manage measures" : t,
        () => {
          $("#account").hidePopover();
          tab = t;
          window.scrollTo(0, 0);
          refreshUI();
        },
        t === tab,
      ),
    ),
  );
  overflowObserver.disconnect();
  panel.replaceChildren();
  if (tab !== "Daily") advanceFrom = undefined;
  if (tab === "Measures") return measures();
  if (!doc.measures.length) {
    panel.append(
      node("p", "Start by adding a measure."),
      button("Add measure", () => {
        tab = "Measures";
        refreshUI();
      }),
    );
    return;
  }
  if (tab === "Daily") daily();
  if (tab === "Timers") timers();
  if (tab === "Results") results();
}
function card(title) {
  const section = node("section");
  section.append(node("h2", title));
  panel.append(section);
  return section;
}
function measures() {
  function edit(m) {
    const form = node("form"),
      name = input("text", m?.name),
      group = node("fieldset", "", "types"),
      options = input("text", m?.options?.join(", "));
    name.placeholder = "Measure name";
    name.required = true;
    name.maxLength = 256;
    options.placeholder = "2–5 choices, comma separated";
    group.append(node("legend", "Measure type"));
    group.disabled = !!m && doc.entries.some((e) => e.measure === m.id);
    options.hidden = m?.type !== "options";
    const choices = types.map((type, i) => [type, labels[i]]);
    if (!m) choices.splice(1, 0, ["boolean", "True/False"], ["fasting", "Fasting"]);
    choices.forEach(([type, title]) => {
      const label = node("label");
      const radio = input("radio", type);
      radio.name = "measureType";
      radio.checked = type === (m?.type || "number");
      radio.onchange = () => {
        options.hidden = type !== "options";
      };
      label.append(radio, title);
      group.append(label);
    });
    group.append(node("small", group.disabled
      ? "Type is locked because this measure has entries."
      : "Log choices in Daily. Start and stop timers in Timers."));
    form.append(
      name,
      group,
      options,
      node("button", m ? "Save changes" : "Add measure", "primary"),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      void mutate((d) => {
        const selection = form.elements.namedItem("measureType").value;
        const type = selection === "boolean" ? "options" : selection === "fasting" ? "time" : selection;
        const item = {
          ...m,
          id: m?.id || uuid(),
          name: name.value.trim(),
          type,
          options: selection === "boolean"
            ? ["True", "False"]
            : type === "options"
              ? options.value.split(",").map((x) => x.trim())
              : [],
        };
        if (m) d.measures[d.measures.findIndex((x) => x.id === m.id)] = item;
        else d.measures.push(item);
      });
    };
    return form;
  }
  card("New measure").append(edit());
  doc.measures.forEach((m, i) => {
    const s = card(m.name);
    s.append(
      node("p", labels[types.indexOf(m.type)]),
      button("Edit", () => { editing = true; s.replaceChildren(edit(m)); }),
    );
    for (const delta of [-1, 1])
      if (doc.measures[i + delta])
        s.append(
          button(delta < 0 ? "Move up" : "Move down", () =>
            mutate((d) => {
              d.measures.splice(i + delta, 0, ...d.measures.splice(i, 1));
            }),
          ),
        );
    s.append(
      button("Delete", () => {
        if (confirm("Delete this measure and all its entries?"))
          void mutate((d) => {
            d.measures.splice(i, 1);
            d.entries = d.entries.filter((e) => e.measure !== m.id);
          });
      }),
    );
  });
}
const overflowObserver = new ResizeObserver((entries) => {
  for (const { target } of entries)
    target.nextElementSibling.toggleAttribute("hidden", target.scrollWidth <= target.clientWidth);
});
function daily() {
  const picker = input("date", date);
  picker.onchange = () => {
    if (picker.value) {
      date = picker.value;
      refreshUI();
    }
  };
  function shift(n) {
    const d = new Date(date + "T12:00");
    d.setDate(d.getDate() + n);
    date = day(d);
    refreshUI();
  }
  const calendar = node("div", "", "calendar");
  panel.append(calendar);
  picker.setAttribute("aria-label", "Check-in date");
  calendar.append(
    button("‹", () => shift(-1)),
    picker,
    button("›", () => shift(1)),
    button("Today", () => {
      date = day(new Date());
      refreshUI();
    }),
  );
  const { items, missing, stats } = checkin(doc, date, day(new Date()));
  if (!items.length) {
    panel.append(node("p", "Use Timers for fasting or add a daily measure."));
    return;
  }
  const summary = node("div", "", "checkin");
  const count = items.length - missing.length;
  const progress = document.createElement("progress");
  progress.max = items.length;
  progress.value = count;
  progress.setAttribute("aria-label", "Daily check-in");
  const streakText = ({ current, best }) =>
    `${current} day${current === 1 ? "" : "s"} · Best ${best}`;
  summary.tabIndex = -1;
  summary.append(
    node("strong", `${count} of ${items.length} logged` + (missing.length ? "" : " · Complete")),
    progress,
    node("span", "Daily streak · " + streakText(stats)),
  );
  panel.append(summary);
  let target;
  if (advanceFrom && !row.pending) {
    const index = items.findIndex(({ m }) => m.id === advanceFrom.id);
    if (index >= 0 && advanceFrom.date === date) {
      const next = items.slice(index + 1).find((item) => missing.includes(item)) ?? missing[0];
      target = next?.m.id ?? summary;
    }
    advanceFrom = undefined;
  }
  let focus = target === summary ? summary : null;
  for (const { m, entry, stats: metric } of items) {
    const s = card(m.name);
    s.classList.add("metric");
    if (m.id === (target ?? missing[0]?.m.id)) s.classList.add("current");
    s.tabIndex = -1;
    s.setAttribute("aria-label", m.name);
    if (target === m.id) focus = s;
    const heading = node("div", "", "metric-heading");
    const streak = node("small", streakText(metric));
    streak.setAttribute("role", "img");
    streak.setAttribute("aria-label", "Current streak " + streakText(metric));
    heading.append(s.firstChild, streak);
    s.append(heading);
    const save = (value, advance = false) =>
      mutate((d) => {
        if (entry) d.entries.find((e) => e.id === entry.id).value = value;
        else d.entries.push({ id: uuid(), measure: m.id, date, value });
      }, advance ? { id: m.id, date } : undefined);
    if (["text", "number"].includes(m.type)) {
      const field = m.type === "text" ? node("textarea") : input("number");
      const controls = node("div", "", "entry");
      s.append(controls);
      field.value = entry?.value ?? "";
      if (m.type === "number") {
        field.step = "any";
        controls.append(
          button("−", () => save(String(Number(field.value) - 1))),
          field,
          button("+", () => save(String(Number(field.value) + 1))),
        );
      } else controls.append(field);
      controls.append(button("Save", () => save(field.value, true)));
    } else {
      const choices = {
        rating: Array.from({ length: 10 }, (_, i) => String(i + 1)),
        goodbad: ["good", "bad"],
        goodfine: ["good", "fine", "bad"],
        options: m.options,
      };
      const rating = m.type === "rating";
      const group = node("div", "", rating ? "answers rating" : "answers");
      if (rating) s.append(node("p", "1 · Lowest  →  10 · Highest"));
      for (const v of choices[m.type]) {
        const choice = button(v, () => save(v, true), entry?.value === v);
        if (m.type === "goodbad" || m.type === "goodfine") {
          choice.classList.add(v);
          choice.textContent = { good: "Good", fine: "Fine", bad: "Bad" }[v];
          choice.setAttribute("aria-label", v);
        }
        group.append(choice);
      }
      s.append(group);
      if (rating || m.type === "options") {
        const hint = node("small", "Scroll for more ↔", "scroll-hint");
        s.append(hint);
        overflowObserver.observe(group);
      }
      const selected = group.querySelector('[aria-pressed="true"]');
      if (selected && group.scrollWidth > group.clientWidth)
        group.scrollLeft = selected.offsetLeft - group.offsetLeft - (group.clientWidth - selected.offsetWidth) / 2;
    }
  }
  if (focus) {
    focus.focus({ preventScroll: true });
    focus.scrollIntoView({ block: focus === summary ? "start" : "center" });
  }
}
function local(value) {
  const d = new Date(value);
  return day(d) + "T" + d.toTimeString().slice(0, 8);
}
function timers() {
  const list = doc.measures.filter((m) => m.type === "time");
  if (!list.length)
    panel.append(node("p", "Add a Time measure to start a timer."));
  for (const m of list) {
    const s = card(m.name),
      entries = doc.entries
        .filter((e) => e.measure === m.id)
        .sort((a, b) => b.value.start.localeCompare(a.value.start));
    const active = entries.find((e) => !e.value.end);
    s.append(
      button(active ? "Stop" : "Start", () =>
        mutate((d) => {
          if (active)
            d.entries.find((e) => e.id === active.id).value.end = now();
          else
            d.entries.push({
              id: uuid(),
              measure: m.id,
              date: day(new Date()),
              value: { start: now() },
            });
        }),
      ),
    );
    for (const e of entries) {
      const line = node("p", "", "line"),
        duration = node("strong");
      if (!e.value.end) duration.dataset.start = e.value.start;
      duration.textContent = formatDuration(
        Math.floor(
          (Date.parse(e.value.end || now()) - Date.parse(e.value.start)) / 1000,
        ),
      );
      line.append(
        node("span", local(e.value.start).replace("T", " ")),
        duration,
        button("Edit", () => {
          editing = true;
          const start = input("datetime-local", local(e.value.start)),
            end = input(
              "datetime-local",
              e.value.end ? local(e.value.end) : "",
            );
          line.replaceChildren(
            start,
            end,
            button("Save", () =>
              mutate((d) => {
                const item = d.entries.find((x) => x.id === e.id);
                item.date = start.value.slice(0, 10);
                item.value = {
                  start: new Date(start.value).toISOString(),
                  end: end.value ? new Date(end.value).toISOString() : null,
                };
              }),
            ),
          );
        }),
        button("Delete", () => {
          if (confirm("Delete session?"))
            void mutate((d) => {
              d.entries = d.entries.filter((x) => x.id !== e.id);
            });
        }),
      );
      s.append(line);
    }
  }
}
setInterval(
  () =>
    document.querySelectorAll("[data-start]").forEach((n) => {
      n.textContent = formatDuration(
        Math.floor(
          (Date.now() - Date.parse(n.getAttribute("data-start"))) / 1000,
        ),
      );
    }),
  1000,
);
function results() {
  const from = new Date();
  from.setDate(from.getDate() - 29);
  panel.append(node("h2", "Last 30 days"));
  for (const m of doc.measures) {
    const rows = doc.entries
      .filter(
        (e) =>
          e.measure === m.id &&
          e.date >= day(from) &&
          e.date <= day(new Date()),
      )
      .map((e) => ({ recorded_at: e.date, decryptedValue: e.value }));
    panel.insertAdjacentHTML(
      "beforeend",
      renderChartCard({ ...m, config: JSON.stringify(m.options) }, rows),
    );
  }
  const history = card("History");
  for (const e of [...doc.entries].sort((a, b) =>
    b.date.localeCompare(a.date),
  )) {
    const m = doc.measures.find((x) => x.id === e.measure);
    history.append(
      node(
        "p",
        e.date +
          " · " +
          m.name +
          " · " +
          (m.type === "time"
            ? local(e.value.start) +
              " – " +
              (e.value.end ? local(e.value.end) : "running")
            : e.value),
      ),
    );
  }
}
function lock() {
  location.reload();
}
$("#lock").onclick = lock;
$("#open").onclick = () => login();
function login(deployFor = "") {
  return run(async () => {
    $("#setup").replaceChildren();
    if (vault) return;
    const session = await openVault(TRACKER_APP, window.nostr, deployFor);
    if ("setup" in session) {
      $("#setup").append(
        node(
          "p",
          "Register Tracker and create its private records collection in this workspace.",
        ),
        button("Deploy Schema", () => login(session.setup)),
      );
      return;
    }
    vault = session;
    drawAvatar(vault.owner);
    liveQuery(() => vault.db.table("vault").get(vault.id)).subscribe({
      next: async (item) => {
        const token = ++generation;
        try {
          const snapshot = await vault.decode(item);
          if (token !== generation) return;
          const first = !doc;
          if (!first && !row.pending && !item.pending &&
              (editing || panel.querySelector("input:focus, textarea:focus"))) {
            deferred = { row: item, doc: snapshot };
            store.status = "New data available. Copy unsaved edits before changing tabs.";
            return;
          }
          deferred = null;
          row = item;
          doc = snapshot;
          refreshUI();
          if (first) schedule(item.pending ? 300 : 30000);
        } catch {
          if (token !== generation) return;
          deferred = null;
          clearTimeout(timer);
          lock();
        }
      },
      error: lock,
    });
  });
}
$("#sync").onclick = () => void sync(true);
$("#discard").onclick = () => {
  if (confirm("Discard your unsynced changes and load the saved copy?"))
    void run(async () => { await vault.refresh(true); recovered(); });
};
$("#export").onclick = () =>
  run(async () => {
    await vault.identity();
    check(row.content);
    const a = node("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify({ owner: vault.owner, content: row.content })], {
        type: "application/json",
      }),
    );
    a.download = "tracker-" + day(new Date()) + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
$("#restore input").onchange = (e) =>
  run(async () => {
    const original = row;
    const file = e.target.files[0];
    e.target.value = "";
    check(file.size <= 1000000 && !doc.measures.length);
    const input = JSON.parse(await file.text());
    check(input.owner === vault.owner);
    const draft =
      input.format === "tracker-legacy-1"
        ? await legacy(input, vault, window.nostr)
        : await vault.decode(input);
    check(draft.measures.length);
    if (
      confirm(
        "Import " +
          draft.measures.length +
          " measures and " +
          draft.entries.length +
          " entries?",
      )
    ) {
      try {
        await vault.save(original, draft);
        recovered();
      } catch (err) {
        failure(err);
      }
    }
  });
