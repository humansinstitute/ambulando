import Dexie from "dexie";
import * as nip19 from "nostr-tools/nip19";

export class TransientError extends Error {}
export class AccountChanged extends Error {}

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
export async function openVault(app, signer, deployFor = "") {
  if (!app || app === routing || nip19.decode(app).type !== "npub")
    throw Error("Tracker namespace is not configured.");
  if (!signer?.nip44?.encrypt || !signer.nip44.decrypt || !signer.signEvent)
    throw Error("Allow NIP-07 signing and NIP-44 in Ambulando.");
  const pub = await signer.getPublicKey();
  check(/^[a-f0-9]{64}$/.test(pub));
  const owner = nip19.npubEncode(pub);
  const id = pub + ".tracker";
  const root =
    "https://sb4.otherstuff.studio/api/v4/flightdeck-pg/workspaces/" +
    workspace;
  const namespace = root + "/apps/" + app;
  const base = namespace + "/rows-v1/records/";
  const identity = async () => {
    if ((await signer.getPublicKey()) !== pub)
      throw new AccountChanged("Signer changed. Lock and reopen Tracker.");
  };
  async function signed(url, fields = undefined) {
    await identity();
    if (!navigator.onLine) throw new TransientError("Offline.");
    const body = JSON.stringify(fields);
    const method = body ? "POST" : "GET";
    const tags = [
      ["u", url],
      ["method", method],
    ];
    if (body) {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(body),
      );
      tags.push([
        "payload",
        Array.from(new Uint8Array(digest), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join(""),
      ]);
    }
    const event = await signer.signEvent({
      kind: 27235,
      created_at: Math.floor(Date.now() / 1000),
      content: "",
      tags,
    });
    check(event.pubkey === pub);
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20000),
      body,
      method,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "x-flightdeck-pg-app-npub": routing,
        Authorization: "Nostr " + btoa(JSON.stringify(event)),
      },
    }).catch(() => {
      throw new TransientError("Connection interrupted.");
    });
    await identity();
    if ([408, 429].includes(response.status) || response.status >= 500)
      throw new TransientError("NStack temporarily unavailable.");
    if (
      url === base + "status" &&
      response.status === 404 &&
      (
        await response
          .clone()
          .json()
          .catch(() => null)
      )?.code === "policy_not_found"
    )
      return null;
    const action = url.split("/").pop();
    if (!response.ok)
      throw Error(
        response.status === 409 && action === "mutate"
          ? "Conflict. Export your draft before reloading remote data."
          : "NStack refused " + action + " (" + response.status + ").",
      );
    const json = JSON.parse(await response.text().catch(() => {
      throw new TransientError("Connection interrupted.");
    }));
    await identity();
    check(json && typeof json === "object");
    return json;
  }
  async function request(action, fields = {}) {
    const result = await signed(base + action, { version: 1, ...fields });
    check(result?.version === 1);
    return result;
  }
  const me = await signed(root + "/me");
  check(
    me.identity.workspace_id === workspace &&
      me.identity.app_npub === routing &&
      me.actor.npub === owner &&
      Array.isArray(me.permissions),
  );
  const admin = me.permissions.includes("workspace.manage");
  if (deployFor) check(admin && deployFor === owner);
  async function registration(fields = undefined) {
    const { registration: r, identity: scope } = await signed(
      namespace + "/registration",
      fields,
    );
    check(
      scope.workspace_id === workspace &&
        scope.app_npub === routing &&
        r.app_npub === app &&
        typeof r.installed === "boolean",
    );
    if (
      r.installed &&
      (r.enabled !== true ||
        r.app_name !== "Tracker" ||
        !Array.isArray(r.capabilities) ||
        !r.capabilities.includes("app_rows.private_only"))
    )
      throw Error(
        "Tracker registration is disabled or incompatible. Contact your workspace manager.",
      );
    return r.installed;
  }
  let installed = await registration();
  if (!installed && deployFor) {
    installed = await registration({
      app_name: "Tracker",
      capabilities: ["app_rows.private_only"],
    });
    check(installed);
  }
  const status = installed
    ? await signed(base + "status", { version: 1 })
    : null;
  if (status === null) {
    if (!admin)
      throw Error(
        "Signed in. Ask a workspace manager to deploy the Tracker schema, then sign in again.",
      );
    if (!deployFor) return { setup: owner };
    await request("policy", { append_only: false });
  } else
    check(
      status?.version === 1 &&
        status.available === true &&
        status.append_only === false,
    );
  const db = new Dexie(base + id);
  db.version(1).stores({ vault: "key" });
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
  let decoded;
  async function decode(row) {
    await identity();
    if (!row.content) return { version: 1, measures: [], entries: [] };
    check(
      typeof row.content === "string" &&
        row.content.length >= 132 &&
        row.content.length <= 90000,
    );
    if (decoded?.content === row.content) return decoded.doc;
    const doc = await unpack(await signer.nip44.decrypt(pub, row.content));
    check(doc.scope === base + id);
    await identity();
    decoded = { content: row.content, doc: validate(doc) };
    return doc;
  }
  async function refresh(discard = false) {
    const current = await request("status");
    check(current.available === true && current.append_only === false);
    await pull(discard);
  }
  async function pull(discard = false) {
    const old = await db.table("vault").get(id);
    if (old?.pending && !discard) return;
    const result = await request("query", { owner_npub: owner, limit: 2 });
    check(result.has_more === false && result.rows.length <= 1);
    const row = result.rows.length
      ? record(result.rows[0])
      : { key: id, revision: "0", syncedAt: Date.now() };
    check(!old || BigInt(row.revision) >= BigInt(old.revision));
    if (old && !old.pending && old.revision === row.revision) {
      check(old.content === row.content);
      return;
    }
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
  async function save(old, doc, onStored) {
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
    onStored?.();
    await flush();
  }
  if (status === null) await refresh();
  else await pull();
  // Serialize remote reads with local saves. replace also guards other tabs.
  let tail = Promise.resolve();
  function enqueue(work) {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  }
  return {
    db, id, owner, pub, decode, identity,
    save: (previous, draft, onStored = undefined) =>
      enqueue(() => save(previous, draft, onStored)),
    refresh: (discard = false) => enqueue(async () => {
      if (!discard) await flush();
      await pull(discard);
    }),
  };
}
