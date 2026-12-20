import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, utimesSync, chmodSync } from "node:fs";
import { decode, npubEncode } from "nostr-tools/nip19";
import { routing } from "./vault.js";

// Public namespace only. SHA-256 of tracker.ambulando/records/v1/1
export const trackerApp =
  "npub18f7pf305wgm0q6w3w98v7h3yp6tkgav0jg89a8rg2zkd5ujee84stqcq5d";
const icon = "data:image/png;base64," + (await Bun.file("nsite/icon.png").bytes()).toBase64();
export async function page(app = trackerApp) {
  const decoded = app ? decode(app) : null;
  if (
    decoded &&
    (app === routing ||
      decoded.type !== "npub" ||
      npubEncode(decoded.data) !== app)
  )
    throw Error("Expected a separate Tracker npub");
  const bundle = await Bun.build({
    entrypoints: ["nsite/client.js"],
    target: "browser",
    format: "iife",
    minify: true,
    define: { TRACKER_APP: JSON.stringify(app) },
  });
  if (!bundle.success) throw new AggregateError(bundle.logs);
  const script = (await bundle.outputs[0].text())
    .replace(/<\/script/gi, "<\\/script")
    .replace(/\r\n?/g, "\n");
  const css = await Bun.file("public/app.css").text();
  const style =
    css.slice(0, css.indexOf("/* Base elements")) +
    css.slice(
      css.indexOf("/* Charts View"),
      css.indexOf("/* ===", css.indexOf("/* Charts View")),
    );
  return (await Bun.file("nsite/index.html").text())
    .replaceAll("TRACKER_ICON", icon)
    .replace("THEME", () => style)
    .replace("HASH", createHash("sha256").update(script).digest("base64"))
    .replace("CODE", () => script);
}
if (import.meta.main) {
  const app = Bun.env.TRACKER_DATA_NPUB || trackerApp;
  const html = await page(app);
  const dir =
    "tmp/docs/handoffs/tracker-" +
    createHash("sha256").update(html).digest("hex").slice(0, 12);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(dir + "/index.html", html, { mode: 0o600 });
  utimesSync(dir + "/index.html", 946684800, 946684800);
  const manifest = JSON.stringify({
    version: 1,
    name: "Tracker",
    alias: "tracker.ambulando",
    icon,
    origins: ["https://sb4.otherstuff.studio"],
  });
  if (Buffer.byteLength(manifest) > 16384) throw Error("Private NSite manifest exceeds 16 KiB");
  writeFileSync(dir + "/nsite.json", manifest, { mode: 0o600 });
  utimesSync(dir + "/nsite.json", 946684800, 946684800);
  const zip = Bun.spawnSync(["zip", "-Xq", "-", "index.html", "nsite.json"], {
    cwd: dir,
    env: { ...process.env, TZ: "UTC" },
  });
  if (zip.exitCode) throw Error(zip.stderr.toString());
  writeFileSync(dir + "/tracker.zip", zip.stdout, { mode: 0o600 });
  chmodSync(dir + "/tracker.zip", 0o600);
  const result = Bun.spawnSync(["unzip", "-p", "tracker.zip", "index.html"], {
    cwd: dir,
  });
  if (
    result.stdout.toString() !== html ||
    Bun.spawnSync(["unzip", "-p", "tracker.zip", "nsite.json"], {
      cwd: dir,
    }).stdout.toString() !== manifest
  )
    throw Error("Archive verification failed");
  console.log(
    dir,
    app || "LOCKED",
    zip.stdout.length,
    createHash("sha256").update(zip.stdout).digest("hex"),
  );
}
