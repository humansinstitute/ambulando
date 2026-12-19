import { expect, test } from "bun:test";
import { legacy } from "./import.js";
import { validate } from "./vault.js";

test("legacy import checks ownership and rejects duplicate days", async () => {
  const input = {
    format: "tracker-legacy-1",
    owner: "A",
    measures: [
      { owner: "A", id: 2, type: "goodfine", name: "sealed", encrypted: 0 },
    ],
    entries: [
      {
        owner: "A",
        id: 1,
        measure_id: 2,
        recorded_at: "2026-05-05T12:00:00Z",
        value: "fine",
      },
    ],
  };
  const vault = { owner: "A", identity: () => {} };
  const signer = { nip44: { decrypt: () => "Sleep" } };
  const doc = await legacy(input, vault, signer);
  expect(doc.measures[0].name).toBe("Sleep");
  doc.entries.push({ ...doc.entries[0], id: "2" });
  expect(() => validate(doc)).toThrow();
  input.entries[0].owner = "B";
  await expect(legacy(input, vault, signer)).rejects.toThrow();
});
