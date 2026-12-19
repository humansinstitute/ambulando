import Dexie from "dexie";
import * as nip19 from "nostr-tools/nip19";

export const types = [
  "number",
  "text",
  "goodbad",
  "goodfine",
  "options",
  "rating",
  "time",
];
export const day = (d) =>
  [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
export function check(ok) {
  if (!ok)
    throw Error(
      "Invalid Tracker data or unexpected NStack response. No changes applied.",
    );
}
export function validate(doc) {
  check(
    doc.version === 1 &&
      Array.isArray(doc.measures) &&
      Array.isArray(doc.entries),
  );
  const ids = new Map(),
    seen = new Set();
  for (const m of doc.measures) {
    check(
      typeof m.id === "string" &&
        m.id &&
        !ids.has(m.id) &&
        types.includes(m.type),
    );
    check(typeof m.name === "string" && m.name.trim() && m.name.length <= 256);
    if (m.type === "options")
      check(
        Array.isArray(m.options) &&
          m.options.length >= 2 &&
          m.options.length <= 5 &&
          m.options.every(
            (o) => typeof o === "string" && o.trim() && o.length <= 256,
          ),
      );
    ids.set(m.id, m);
  }
  const daily = new Set();
  for (const { id, measure, date, value } of doc.entries) {
    const m = ids.get(measure);
    check(
      m &&
        typeof id === "string" &&
        id &&
        !seen.has(id) &&
        /^\d{4}-\d\d-\d\d$/.test(date) &&
        day(new Date(date + "T12:00")) === date,
    );
    seen.add(id);
    if (m.type === "time") {
      check(
        typeof value.start === "string" &&
          Number.isFinite(Date.parse(value.start)),
      );
      if (value.end)
        check(
          typeof value.end === "string" &&
            Date.parse(value.end) >= Date.parse(value.start),
        );
      else {
        check(!daily.has("running:" + measure));
        daily.add("running:" + measure);
      }
      continue;
    }
    const key = date + ":" + measure;
    check(!daily.has(key) && typeof value === "string");
    daily.add(key);
    if (m.type === "number")
      check(value.trim() && Number.isFinite(Number(value)));
    if (m.type === "rating") check(/^([1-9]|10)$/.test(value));
    if (m.type === "goodbad") check(["good", "bad"].includes(value));
    if (m.type === "goodfine") check(["good", "fine", "bad"].includes(value));
    if (m.type === "options") check(m.options.includes(value));
  }
  return doc;
}

// Keep a single atomic CAS even when the history exceeds a NIP-44 message.
async function pack(doc) {
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  if (bytes.length > 1000000)
    throw Error("Tracker exceeds the 1 MB history limit.");
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new CompressionStream("gzip"));
  const packed = new Uint8Array(await new Response(stream).arrayBuffer());
  if (packed.length > 48000)
    throw Error("Tracker exceeds the 48 KB compressed history limit.");
  return "tracker1." + btoa(String.fromCharCode(...packed));
}

async function unpack(text) {
  check(text.startsWith("tracker1.") && text.length <= 64009);
  const bytes = Uint8Array.from(atob(text.slice(9)), (ch) => ch.charCodeAt(0));
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      check(length <= 1000000);
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return JSON.parse(await new Blob(chunks).text());
}

export const workspace = "2e5caefd-dd65-45d2-b747-ee874e8e5fc9";
export const routing =
  "npub1hd37reqgfcnz3pvzj4grknd2nkzc94p9ercmunrxx22razr2rfxsw6dns5";
export async function openVault(app, signer) {
  if (!app || app === routing || nip19.decode(app).type !== "npub")
    throw Error("Tracker namespace is not configured.");
  if (!signer?.nip44?.encrypt || !signer.nip44.decrypt || !signer.signEvent)
    throw Error("Allow NIP-07 signing and NIP-44 in Ambulando.");
  const pub = await signer.getPublicKey();
  check(/^[a-f0-9]{64}$/.test(pub));
  const owner = nip19.npubEncode(pub);
  const id = pub + ".tracker";
  const base =
    "https://sb4.otherstuff.studio/api/v4/flightdeck-pg/workspaces/" +
    workspace +
    "/apps/" +
    app +
    "/rows-v1/records/";
  const db = new Dexie(base + id);
  db.version(1).stores({ vault: "key" });
  const identity = async () => {
    if ((await signer.getPublicKey()) !== pub)
      throw Error("Signer changed. Lock and reopen Tracker.");
  };
  async function request(action, fields = {}) {
    await identity();
    const url = base + action,
      body = JSON.stringify({ version: 1, ...fields });
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(body),
    );
    const hash = Array.from(new Uint8Array(digest), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const event = await signer.signEvent({
      kind: 27235,
      created_at: Math.floor(Date.now() / 1000),
      content: "",
      tags: [
        ["u", url],
        ["method", "POST"],
        ["payload", hash],
      ],
    });
    check(event.pubkey === pub);
    const response = await fetch(url, {
      method: "POST",
      body,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "x-flightdeck-pg-app-npub": routing,
        Authorization: "Nostr " + btoa(JSON.stringify(event)),
      },
    });
    if (!response.ok)
      throw Error(
        response.status === 409
          ? "Conflict. Export your draft before reloading remote data."
          : "NStack refused " + action + " (" + response.status + ").",
      );
    const result = await response.json();
    check(result.version === 1);
    await identity();
    return result;
  }
  function record(row) {
    check(
      row.row_id === id &&
        row.owner_npub === owner &&
        !row.deleted &&
        typeof row.revision === "string" &&
        /^[1-9]\d*$/.test(row.revision) &&
        typeof row.data.content === "string",
    );
    return {
      key: id,
      revision: row.revision,
      content: row.data.content,
      syncedAt: Date.now(),
    };
  }
  async function decode(row) {
    await identity();
    if (!row.content) return { version: 1, measures: [], entries: [] };
    check(
      typeof row.content === "string" &&
        row.content.length >= 132 &&
        row.content.length <= 90000,
    );
    const doc = await unpack(await signer.nip44.decrypt(pub, row.content));
    check(doc.scope === base + id);
    await identity();
    return validate(doc);
  }
  async function refresh(discard = false) {
    const old = await db.table("vault").get(id);
    const status = await request("status");
    check(status.available === true && status.append_only === false);
    if (old?.pending && !discard) return;
    const result = await request("query", { owner_npub: owner, limit: 2 });
    check(result.has_more === false && result.rows.length <= 1);
    const row = result.rows.length
      ? record(result.rows[0])
      : { key: id, revision: "0", syncedAt: Date.now() };
    check(!old || BigInt(row.revision) >= BigInt(old.revision));
    if (row.content) await decode(row);
    await replace(old, row);
  }
  async function replace(old, row) {
    await db.transaction("rw", db.table("vault"), async () => {
      const latest = await db.table("vault").get(id);
      check(
        old?.revision === latest?.revision && old?.pending === latest?.pending,
      );
      await db.table("vault").put(row);
    });
  }
  async function flush() {
    const row = await db.table("vault").get(id);
    if (!row.pending) return;
    const result = await request("mutate", {
      operation_id: row.pending,
      owner_npub: owner,
      operations: [
        {
          kind: "put",
          row_id: id,
          expected_revision: row.revision,
          data: { content: row.content },
        },
      ],
    });
    check(result.operation_id === row.pending && result.results.length === 1);
    const saved = record(result.results[0]);
    check(
      saved.content === row.content &&
        BigInt(saved.revision) > BigInt(row.revision),
    );
    await replace(row, saved);
  }
  async function save(old, doc) {
    await identity();
    check(!old.pending);
    const plain = await pack({ ...validate(doc), scope: base + id });
    const content = await signer.nip44.encrypt(pub, plain);
    check(
      typeof content === "string" &&
        /^A[g-v][A-Za-z0-9+/]+=*$/.test(content) &&
        content.length >= 132 &&
        content.length <= 90000,
    );
    await identity();
    await replace(old, { ...old, content, pending: crypto.randomUUID() });
    await flush();
  }
  await refresh();
  return { db, id, owner, pub, decode, save, refresh, flush, identity };
}
