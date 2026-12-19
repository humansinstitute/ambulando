import { check, day, validate } from "./vault.js";

export async function legacy(input, vault, signer) {
  check(input.format === "tracker-legacy-1" && input.owner === vault.owner);
  const decrypt = async (value) => {
    await vault.identity();
    return signer.nip44.decrypt(vault.pub, value);
  };
  const doc = { version: 1, measures: [], entries: [] };
  for (const m of input.measures) {
    check(m.owner === vault.owner);
    const name = await decrypt(m.name);
    const options = m.config ? JSON.parse(await decrypt(m.config)) : [];
    doc.measures.push({ id: String(m.id), name, type: m.type, options });
  }
  for (const e of input.entries) {
    const m = input.measures.find((item) => item.id === e.measure_id);
    check(e.owner === vault.owner && m && [0, 1].includes(m.encrypted));
    let value = m.encrypted ? await decrypt(e.value) : e.value;
    if (m.type === "time") value = JSON.parse(value);
    doc.entries.push({
      id: String(e.id),
      measure: String(m.id),
      date: day(new Date(e.recorded_at)),
      value,
    });
  }
  return validate(doc);
}
