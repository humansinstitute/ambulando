import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { npubEncode } from "nostr-tools/nip19";
import { page, trackerApp } from "./build.js";
import { routing, workspace } from "./vault.js";

const app = trackerApp,
  html = await page();
if (Bun.argv[2])
  assert.equal(
    Bun.spawnSync(["unzip", "-p", Bun.argv[2], "index.html"]).stdout.toString(),
    html,
  );
// Optional previous package for an in-place update with an existing journal.
let served = Bun.argv[3]
  ? Bun.spawnSync(["unzip", "-p", Bun.argv[3], "index.html"]).stdout.toString()
  : html;
let manager = false,
  installed = false,
  ready = false,
  disabled = false;
const writes = [];
const identity = { workspace_id: workspace, app_npub: routing };
const browser = await chromium.launch({ executablePath: Bun.env.CHROMIUM });
const rows = new Map(),
  errors = [];
let denied = false,
  wrong = false,
  lose = false,
  last;
const mobile = Bun.env.DEVICE !== "desktop";
const width = mobile ? 320 : 1280;
const press = mobile ? "tap" : "click";
try {
  async function device() {
  const context = await browser.newContext({ acceptDownloads: false, isMobile: mobile, hasTouch: mobile, viewport: { width, height: 800 } });
  context.setDefaultTimeout(3000);
  context.on("weberror", (event) => {
    const e = event.error();
    errors.push(e.message);
    console.error(e.message);
  });
  context.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 180));
  });
  context.on("dialog", (d) => d.accept());
  await context.addInitScript(() => {
    const pub = () => localStorage.actor || "11".repeat(32);
    window.nostr = {
      getPublicKey: pub,
      signEvent: (e) => ({ ...e, pubkey: pub() }),
      nip44: {
        encrypt: (key, msg) =>
          "Ag" +
          "A".repeat(130) +
          btoa(unescape(encodeURIComponent(key + msg))),
        decrypt: (key, msg) => {
          const data = decodeURIComponent(escape(atob(msg.slice(132))));
          if (!data.startsWith(key)) throw Error("wrong recipient");
          return data.slice(64);
        },
      },
    };
  });
  const locked = await page("");
  assert(!/credits|invoice|lightning/i.test(locked));
  await context.route("https://locked.invalid/**", (r) =>
    r.fulfill({ contentType: "text/html", body: locked }),
  );
  await context.route("https://tracker.ambulando/**", (r) =>
    r.fulfill({ contentType: "text/html", body: served }),
  );
  await context.route("https://sb4.otherstuff.studio/**", async (r) => {
    const req = r.request(),
      body = req.postData() ? req.postDataJSON() : null,
      action = req.url().split("/").pop();
    const root =
      "https://sb4.otherstuff.studio/api/v4/flightdeck-pg/workspaces/" +
      workspace;
    assert.equal(
      req.url(),
      root +
        (action === "me"
          ? "/me"
          : "/apps/" +
            app +
            (action === "registration"
              ? "/registration"
              : "/rows-v1/records/" + action)),
    );
    assert.equal(req.headers()["x-flightdeck-pg-app-npub"], routing);
    const event = JSON.parse(atob(req.headers().authorization.slice(6)));
    assert.equal(event.kind, 27235);
    assert.deepEqual(event.tags, [
      ["u", req.url()],
      ["method", req.method()],
      ...(body
        ? [
            [
              "payload",
              new Bun.CryptoHasher("sha256")
                .update(req.postData())
                .digest("hex"),
            ],
          ]
        : []),
    ]);
    const owner = npubEncode(event.pubkey);
    const send = (json) => r.fulfill({ json: { version: 1, ...json } });
    if (denied) return r.fulfill({ status: 403 });
    if (action === "me")
      return r.fulfill({
        json: {
          identity,
          actor: { npub: owner },
          permissions: manager ? ["workspace.manage"] : [],
        },
      });
    if (action === "registration") {
      if (body) {
        assert(manager);
        assert.deepEqual(body, {
          app_name: "Tracker",
          capabilities: ["app_rows.private_only"],
        });
        writes.push(action);
        installed = true;
      }
      return r.fulfill({
        json: {
          identity,
          registration: {
            app_npub: app,
            installed,
            enabled: installed && !disabled,
            app_name: "Tracker",
            capabilities: ["app_rows.private_only"],
          },
        },
      });
    }
    assert(installed);
    if (action === "policy") {
      assert(manager);
      assert.deepEqual(body, { version: 1, append_only: false });
      writes.push(action);
      ready = true;
      return send({ available: true, append_only: false });
    }
    if (action === "status" && !ready)
      return r.fulfill({ status: 404, json: { code: "policy_not_found" } });
    if (action === "status")
      return send({ available: true, append_only: false });
    assert.equal(body.owner_npub, owner);
    const old = rows.get(owner);
    if (action === "query")
      return send({
        rows: wrong ? [...rows.values()] : old ? [old] : [],
        has_more: false,
        next_after: null,
      });
    assert.equal(action, "mutate");
    const op = body.operations[0];
    assert.equal(op.row_id, event.pubkey + ".tracker");
    assert(!req.postData().includes("Sleep"));
    if (last?.operation_id === body.operation_id) {
      assert.deepEqual(body, last);
      return send({ operation_id: body.operation_id, results: [old] });
    }
    if ((old?.revision || "0") !== op.expected_revision)
      return r.fulfill({ status: 409 });
    const saved = {
      owner_npub: owner,
      row_id: op.row_id,
      revision: String(Number(op.expected_revision) + 1),
      data: op.data,
      deleted: false,
    };
    rows.set(owner, saved);
    last = body;
    if (lose) {
      lose = false;
      return r.abort();
    }
    return send({ operation_id: body.operation_id, results: [saved] });
  });
  return context;
  }
  const context = await device();
  let p = await context.newPage();
  const restart = async () => {
    await p.close();
    p = await context.newPage();
    await p.goto("https://tracker.ambulando/");
    await open();
  };
  const menu = async (page) => {
    if (await page.locator("#avatar").count() && !await page.locator("#account").isVisible())
      await page.locator("#avatar")[press]();
  };
  const click = async (name) => {
    if (["Daily", "Measures", "Timers", "Results", "Discard draft"].includes(name)) await menu(p);
    const label = name === "Measures" && served.includes("Manage measures") ? "Manage measures" : name;
    await p.getByRole("button", { name: label, exact: true })[press]();
  };
  const wait = (text) => p.getByText(text, { exact: false }).first().waitFor();
  const saved = (n) => wait("Saved · Revision " + n);
  const open = () => click("Sign in with Ambulando");
  await p.goto("https://locked.invalid/");
  await open();
  await wait("namespace is not configured");
  await p.goto("https://tracker.ambulando/");
  await open();
  await wait("Ask a workspace manager");
  assert.equal(await p.getByText("Deploy Schema").count(), 0);
  manager = true;
  await open();
  await wait("Deploy Schema");
  manager = false;
  await click("Deploy Schema");
  await wait("Invalid Tracker");
  assert.deepEqual(writes, []);
  manager = true;
  await open();
  await click("Deploy Schema");
  await saved(0);
  assert.deepEqual(writes, ["registration", "policy"]);
  manager = false;
  await p.reload();
  disabled = true;
  await open();
  await wait("disabled or incompatible");
  disabled = false;
  await open();
  await saved(0);
  await click("Measures");

  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
  const add = async (name, type) => {
    await p.getByPlaceholder("Measure name").fill(name);
    if (await p.locator("select").count()) await p.locator("select").selectOption(type);
    else {
      const label = { number: "Number", boolean: "True/False", fasting: "Fasting" }[type];
      const radio = label
        ? p.getByRole("radio", { name: label, exact: true })
        : p.locator('input[type=radio][value="' + type + '"]');
      await radio[press]();
      assert.ok(await radio.isChecked());
      assert.equal(await p.getByPlaceholder("Measure name").inputValue(), name);
    }
    if (type === "options")
      await p
        .getByPlaceholder("2–5 choices, comma separated")
        .fill("Tea, A very long answer with several words, Coffee");
    await click("Add measure");
  };
  await add("Sleep", "goodfine");
  await saved(1);
  await click("Daily");
  await click("fine");
  await saved(2);
  served = html;
  await p.reload();
  const logo = p.locator("h1 img");
  assert.equal(await logo.evaluate((img) => img instanceof HTMLImageElement && img.naturalWidth), 512);
  assert.equal(await logo.getAttribute("src"), await p.locator('link[rel="icon"]').getAttribute("href"));
  await open();
  await saved(2);
  assert.equal(
    await p.getByRole("button", { name: "fine" }).getAttribute("aria-pressed"),
    "true",
  );
  if (Bun.env.PREVIEW) {
    await menu(p);
    await p.screenshot({ path: Bun.env.PREVIEW + "-menu.png" });
  }
  await click("Measures");
  assert.equal(await p.getByRole("radio").count(), 9);
  await add("Overnight fast", "fasting");
  await saved(3);
  await click("Timers");
  await click("Start");
  await saved(4);
  await restart();
  await saved(4);
  await click("Timers");
  await click("Stop");
  await saved(5);
  await click("Results");
  await wait("30-Day Streak");
  await click("Measures");
  let rev = 5;
  for (const type of ["number", "text", "rating", "options", "goodbad"]) {
    await add(type, type);
    await saved(++rev);
  }
  await add("Did I walk?", "boolean");
  await saved(++rev);
  await click("Daily");
  await click("+");
  await saved(++rev);
  await p.locator("textarea").fill("<img onerror=alert(1)>");
  await p
    .locator("section")
    .filter({ has: p.locator("textarea") })
    .getByText("Save")
    .click();
  await saved(++rev);
  await wait("3 of 7 logged");
  assert.equal(await p.locator("progress").getAttribute("value"), "3");
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
  assert.ok(await p.locator(".answers button").evaluateAll((buttons) =>
    buttons.every((button) => button.getBoundingClientRect().height >= 48)));
  assert.ok(await p.locator(".answers").evaluateAll(groups => groups.every(group =>
    new Set(Array.from(group.children, el => el.getBoundingClientRect().top)).size === 1 &&
    Array.from(group.children).every(el => getComputedStyle(el).whiteSpace === "nowrap"))));
  await click("9");
  await saved(++rev);
  await wait("4 of 7 logged");
  assert.equal(await p.locator("section:focus").getAttribute("aria-label"), "options");
  if (Bun.env.PREVIEW) await p.screenshot({ path: Bun.env.PREVIEW + "-all.png", fullPage: true });
  if (mobile) await p.locator(".metric[aria-label=options] .scroll-hint").waitFor();
  await click("Coffee");
  await saved(++rev);
  await click("True");
  await saved(++rev);
  await wait("6 of 7 logged");
  await click("False");
  await saved(++rev);
  await p.getByRole("button", { name: "bad", exact: true }).last().click();
  await saved(++rev);
  await wait("7 of 7 logged · Complete");
  await wait("Daily streak · 1 day · Best 1");
  await click("‹");
  await wait("0 of 7 logged");
  await click("Today");
  await wait("7 of 7 logged");
  await restart();
  await saved(rev);
  await wait("Did I walk?");
  assert.equal(await p.locator('input[type="number"]').inputValue(), "1");
  assert.equal(await p.locator("textarea").inputValue(), "<img onerror=alert(1)>");
  for (const name of ["fine", "bad", "False", "Coffee", "9"])
    assert.equal(await p.getByRole("button", {name, exact: true}).last().getAttribute("aria-pressed"), "true");
  await click("Timers");
  await wait("Overnight fast");
  await p.getByRole("button", {name: "Start", exact: true}).waitFor();
  await p.locator("section strong").waitFor();
  await click("Results");
  await wait("Frequency");
  assert.equal(await p.locator("img").count(), 0);
  await click("Daily");
  const second = await device();
  const other = await second.newPage();
  await other.clock.install();
  await other.goto("https://tracker.ambulando/");
  await other.locator("#open")[press]();
  const number = other.locator('input[type="number"]');
  await number.waitFor();
  await click("+");
  await saved(++rev);
  await other.clock.fastForward(31000);
  await other.getByText("Saved · Revision " + rev).waitFor();
  assert.equal(await number.inputValue(), "2");
  const note = other.locator("textarea");
  await note.fill("unfinished");
  await click("+");
  await saved(++rev);
  await other.evaluate(() => window.dispatchEvent(new Event("focus")));
  await other.getByText("New data available", {exact: false}).waitFor();
  assert.equal(await note.inputValue(), "unfinished");
  assert(await note.evaluate(el => el === document.activeElement));
  await menu(other);
  await other.getByText("Results", { exact: true })[press]();
  await other.getByText("Saved · Revision " + rev).waitFor();
  await menu(other);
  await other.getByText("Daily", { exact: true })[press]();
  assert.equal(await number.inputValue(), "3");

  lose = true;
  await click("+");
  await wait("Encrypted draft pending");
  await p.reload();
  await open();
  await saved(++rev);
  lose = true;
  await click("+");
  await wait("Retrying automatically");
  await saved(++rev);
  await context.setOffline(true);
  await click("+");
  await wait("Encrypted draft pending");
  await context.setOffline(false);
  await saved(++rev);
  await other.getByRole("button", {name: "+", exact: true})[press]();
  await other.getByText("Conflict.", {exact: false}).waitFor();
  await other.clock.fastForward(61000);
  await other.getByText("Conflict.", {exact: false}).waitFor();
  await menu(other);
  await other.getByText("Discard draft")[press]();
  await other.getByText("Saved · Revision " + rev).waitFor();
  denied = true;
  await menu(other);
  await other.locator("#sync")[press]();
  await other.getByText("Automatic sync paused", {exact: false}).waitFor();
  denied = false;
  await other.clock.fastForward(61000);
  await other.getByText("Automatic sync paused", {exact: false}).waitFor();
  await menu(other);
  await other.locator("#sync")[press]();
  await other.locator("#error").waitFor({state:"hidden"});
  await other.evaluate(() => {
    localStorage.actor = "22".repeat(32);
    window.dispatchEvent(new Event("focus"));
  });
  await other.locator("#open").waitFor();
  assert.equal(await other.getByText("Sleep").count(), 0);
  await second.close();
  rows.values().next().value.revision = String(++rev);
  await click("+");
  await wait("Conflict.");
  await click("Discard draft");
  await saved(rev);
  await p.evaluate(() => (localStorage.actor = "22".repeat(32)));
  await p.reload();
  wrong = true;
  await open();
  await wait("Invalid Tracker");
  wrong = false;
  denied = true;
  await open();
  await wait("403");
  denied = false;
  await open();
  await saved(0);
  await wait("Start by adding");
  assert.equal(await p.getByText("Sleep").count(), 0);
  if (Bun.env.PREVIEW) {
    await click("Measures");
    for (const [i, name] of ["Booze", "Sleep", "Energy"].entries()) {
      await add(name, "goodfine");
      await saved(i + 1);
    }
    await click("Daily");
    await p.locator(".bad").first()[press]();
    await saved(4);
    await p.locator(".good").nth(1)[press]();
    await saved(5);
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.waitForTimeout(200);
    await p.screenshot({ path: Bun.env.PREVIEW + ".png" });
  }
  assert.deepEqual(errors, []);
  console.log("Tracker browser workflows passed");
} finally {
  await browser.close();
}
