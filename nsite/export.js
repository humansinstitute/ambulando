import { Database } from "bun:sqlite";
import { writeFileSync } from "node:fs";
import { decode } from "nostr-tools/nip19";

const [path, owner, out] = Bun.argv.slice(2);
if (!path || !owner || !out || decode(owner).type !== "npub")
  throw Error("Supply a SQLite snapshot, owner npub and new output path.");
const db = new Database(path, { readonly: true });
try {
  const snapshot = db.transaction(() => ({
    format: "tracker-legacy-1",
    owner,
    measures: db
      .query(
        "SELECT id, owner, name, type, config, encrypted FROM measures WHERE owner=? ORDER BY sort_order,id",
      )
      .all(owner),
    entries: db
      .query(
        "SELECT id, owner, measure_id, recorded_at, value FROM tracking_data WHERE owner=? ORDER BY recorded_at,id",
      )
      .all(owner),
  }))();
  writeFileSync(out, JSON.stringify(snapshot), { flag: "wx", mode: 0o600 });
} finally {
  db.close();
}
