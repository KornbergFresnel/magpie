// Run with Node's test runner and Playwright on the module path; see README.md.
// The usage widget's page (widget.html): a small window that stays on the
// desktop and shows what every account has left and what today has cost.
// The cards are the tray panel's compact ones at the widget's 320px, in the
// order the user dragged them to; what the panel's Allowances tab leaves out
// and an account turned off are left out here too, and Hide accounts keeps an
// account's own name out. The window is asked to be as tall as what the page
// holds. It reads while it is up and not while it is down, the refresh
// button asks the vendors, and an answer read while the accounts are read
// again is followed by the new one. Both engines, every language; the API is
// faked.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { chromium, webkit } = require("playwright");

const assets = process.env.MAGPIE_QUOTA_ASSETS || path.resolve(__dirname, "../assets");
const iso = (n) => new Date(n).toISOString();
const words = {
  en: { usage: "Usage", refresh: "Refresh now", close: "Close", updated: "Updated just now", today: "Today", requests: "Requests", tokens: "Tokens", cost: "Cost", failed: "2 failed", none: "No accounts yet", add: "Add an account in magpie to see its usage here", readFailed: "Couldn't read usage", noRequests: "No requests today", unlimited: "Unlimited", balance: "Balance", h: "in 2h", d: "in 3d" },
  zh: { usage: "用量", refresh: "立即刷新", close: "关闭", updated: "刚刚更新", today: "今天", requests: "请求", tokens: "Token", cost: "费用", failed: "2 次失败", none: "还没有账号", add: "在 magpie 里添加账号后，这里会显示它的用量", readFailed: "无法读取用量", noRequests: "今天还没有请求", unlimited: "无限", balance: "余额", h: "2 小时后", d: "3 天后" },
  "zh-TW": { usage: "用量", refresh: "立即重新整理", close: "關閉", updated: "剛剛更新", today: "今天", requests: "請求", tokens: "Token", cost: "費用", failed: "2 次失敗", none: "還沒有帳號", add: "在 magpie 裡新增帳號後，這裡會顯示它的用量", readFailed: "無法讀取用量", noRequests: "今天還沒有請求", unlimited: "無限", balance: "餘額", h: "2 小時後", d: "3 天後" },
  ja: { usage: "使用量", refresh: "今すぐ更新", close: "閉じる", updated: "たった今に更新", today: "今日", requests: "リクエスト", tokens: "トークン", cost: "費用", failed: "2 件が失敗", none: "アカウントがまだありません", add: "magpie でアカウントを追加すると、ここに使用量が表示されます", readFailed: "使用量を読み取れません", noRequests: "今日のリクエストはまだありません", unlimited: "無制限", balance: "残高", h: "2 時間後", d: "3 日後" },
  de: { usage: "Nutzung", refresh: "Jetzt aktualisieren", close: "Schließen", updated: "Aktualisiert gerade eben", today: "Heute", requests: "Anfragen", tokens: "Token", cost: "Kosten", failed: "2 fehlgeschlagen", none: "Noch keine Konten", add: "Füge in magpie ein Konto hinzu, um dessen Nutzung hier zu sehen", readFailed: "Nutzung konnte nicht gelesen werden", noRequests: "Heute keine Anfragen", unlimited: "Unbegrenzt", balance: "Guthaben", h: "in 2 Std.", d: "in 3 T." },
};

// the accounts: one with three windows, one with a pool and a family, one
// whose read failed, one with an unlimited window, one with a balance, one
// left out of the panel's Allowances tab and one turned off
function fixtures() {
  const now = Date.now(), H = 3600000;
  const win = (name, used, hours, gone, more = {}) => ({ name, used, period: hours * 3600, startsAt: iso(now - gone * H), resetsAt: iso(now - gone * H + hours * H + 10000), ...more });
  return [
    { provider: "claude", name: "Claude Code", user: "a@example.com", plan: "Pro", readAt: iso(now), windows: [
      win("5 hours", 28, 5, 3),
      win("7 days", 64, 7 * 24, 4 * 24),
      win("7 days · Opus", 92, 7 * 24, 4 * 24),
    ] },
    { provider: "antigravity", name: "Antigravity", user: "b@example.com", alias: "Work", named: true, plan: "Pro", readAt: iso(now), windows: [
      win("5 hours", 40, 5, 3, { pool: "Gemini" }),
      win("Gemini 3 Flash", 40, 5, 3, { pool: "Gemini", family: "Gemini" }),
      win("Claude Opus 4.6", 30, 5, 3, { family: "Claude" }),
      win("Claude Sonnet 4.6", 20, 5, 3, { family: "Claude" }),
    ] },
    { provider: "kimi", name: "Kimi", user: "c@example.com", error: "HTTP 503", windows: [] },
    { provider: "unlimited", name: "Unlimited plan", user: "d@example.com", readAt: iso(now), windows: [{ name: "Requests", unlimited: true }] },
    { provider: "deepseek", name: "DeepSeek", user: "e@example.com", readAt: iso(now), windows: [], balance: "¥12.50" },
    { provider: "hidden", name: "Hidden", user: "f@example.com", readAt: iso(now), windows: [win("5 hours", 10, 5, 1)] },
    { provider: "off", name: "Off", user: "g@example.com", off: true, readAt: iso(now), windows: [win("5 hours", 10, 5, 1)] },
  ];
}
// today's ledger: 1,234 calls (2 of them failed), 126,000 tokens, $1.50
const ledger = () => ({ total: 1234, day: iso(Date.now()).slice(0, 10), calls: 1234, errors: 2, retried: 0, input: 100000, output: 20000, cache_read: 5000, cache_write: 1000, cost: 1.5, unpriced: 0, provider: "" });

function serve(data) {
  return async (route) => {
    const url = new URL(route.request().url()), json = (body, headers) => route.fulfill({ json: body, headers });
    if (url.pathname === "/boot.js") return route.fulfill({ contentType: "text/javascript", body: `window.bootPrefs = ${JSON.stringify({ lang: data.settings.lang, theme: data.settings.theme })};` });
    if (url.pathname === "/api/settings") return json(data.settings);
    if (url.pathname === "/api/usage/quotas") {
      if (data.fail) return route.fulfill({ status: 500, json: { error: "read failed" } });
      // the first `stale` answers are the kept copy, said to be read while a
      // new one is on its way
      const headers = {};
      if (data.stale > 0) { data.stale--; headers["X-Magpie-Reading"] = "1"; }
      return json(data.quotas, headers);
    }
    if (url.pathname === "/api/usage/requests") { data.periods.push(url.searchParams.get("period")); return json(data.ledger); }
    if (url.pathname === "/api/window/widget-fit") { data.fits.push(Number(url.searchParams.get("h"))); return json({}); }
    if (url.pathname === "/api/window/widget") { data.closed.push(url.search); return json({}); }
    if (url.pathname.startsWith("/api/")) return json({});
    const file = path.join(assets, url.pathname);
    const contentType = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" }[path.extname(file)];
    try { await route.fulfill({ body: await fs.readFile(file), contentType }); }
    catch { await route.fulfill({ status: 404, body: "" }); }
  };
}

async function open(t, engine, lang, more = {}) {
  const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chromium" }));
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, reducedMotion: "reduce", colorScheme: "light" });
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(60000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const data = {
    quotas: more.quotas || fixtures(),
    ledger: more.ledger || ledger(),
    settings: { theme: "light", lang, quotaLeft: false, currency: "usd", usageOrder: ["antigravity", "claude"], panelUsageHidden: ["hidden"], ...more.settings },
    fail: false, stale: 0, fits: [], closed: [], periods: [],
  };
  // every request the page makes is written down, with how many are out
  await page.addInitScript(() => {
    const real = window.fetch;
    window.__reads = [];
    window.__out = 0;
    window.fetch = function (input) {
      window.__reads.push(String(input));
      window.__out++;
      return real.apply(window, arguments).finally(() => { window.__out--; });
    };
  });
  if (more.clock) await page.clock.install();
  await page.route("**/*", serve(data));
  await page.goto("http://magpie.test/widget.html?mode=widget");
  return { page, data, errors };
}

// each line of a card: its cells' texts, and where its meter sits
const lines = (card) => card.evaluate((c) => [...c.querySelectorAll(".pc-name")].map((n) => {
  const cells = [n];
  for (let x = n.nextElementSibling; x && !x.matches(".pc-name, .pq-sub, .quota-balance"); x = x.nextElementSibling) cells.push(x);
  const track = cells.find((x) => x.matches(".pc-track")), r = track?.getBoundingClientRect(), fill = track?.querySelector("i");
  return {
    name: n.textContent, top: Math.round(n.getBoundingClientRect().top),
    tops: cells.map((x) => Math.round(x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2)),
    pct: cells.find((x) => x.matches(".pc-pct"))?.textContent, reset: cells.find((x) => x.matches(".pc-reset"))?.textContent,
    text: cells.find((x) => x.matches(".pc-text"))?.textContent,
    full: !!track?.classList.contains("full"), tick: !!track?.querySelector(".q-elapsed"),
    left: r && Math.round(r.left), right: r && Math.round(r.right), width: r && Math.round(r.width),
    fill: fill && Math.round((100 * fill.getBoundingClientRect().width) / r.width),
  };
}));
const quotasRead = (page) => page.evaluate(() => window.__reads.filter((u) => u.startsWith("api/usage/quotas")).length);
const askedRead = (page) => page.evaluate(() => window.__reads.filter((u) => u.startsWith("api/usage/quotas?asked=1")).length);
const untilRead = (page, n) => page.waitForFunction((k) => window.__reads.filter((u) => u.startsWith("api/usage/quotas")).length >= k, n);
// nothing on its way, and whatever it drew has asked for what it asks for
const settled = (page) => page.waitForFunction(() => window.__out === 0);

for (const engine of (process.env.BROWSER ? [process.env.BROWSER] : ["chromium", "webkit"])) {
  for (const [lang, w] of Object.entries(words)) {
    test(`${engine} ${lang} 320px: every account's windows, today's totals, and a window as tall as they are`, async (t) => {
      const { page, data, errors } = await open(t, engine, lang);
      await page.locator("#wgCards .pq-compact-card").first().waitFor();
      // the header: the title, when the cards were read, and the two buttons
      assert.equal(await page.locator("#wgTitle").textContent(), w.usage);
      assert.equal(await page.locator("#wgWhen").textContent(), w.updated);
      assert.equal(await page.locator("#wgRefresh").getAttribute("aria-label"), w.refresh);
      assert.equal(await page.locator("#wgClose").getAttribute("aria-label"), w.close);
      assert.equal(await page.evaluate(() => document.body.classList.contains("widget")), true);

      // the cards: in the order they were dragged to, then as they came. An
      // account left out of the panel's Allowances tab, and one turned off,
      // aren't there
      assert.deepEqual(await page.locator("#wgCards .wg-prov").allTextContents(), ["Antigravity", "Claude Code", "Kimi", "Unlimited plan", "DeepSeek"]);
      assert.deepEqual(await page.locator("#wgCards .pq-user").allTextContents(), ["Work", "a@example.com", "c@example.com", "d@example.com", "e@example.com"]);
      const [agy, claude, kimi, unlimited, deepseek] = await page.locator("#wgCards .pq-compact-card").all();

      const cl = await lines(claude);
      assert.deepEqual(cl.map((l) => l.name), ["5h", "7d", "Opus · 7d"], "a line a window");
      assert.deepEqual(cl.map((l) => l.pct), ["28%", "64%", "92%"]);
      assert.deepEqual(cl.map((l) => l.fill), [28, 64, 92], "each meter filled to its share");
      assert.deepEqual(cl.map((l) => l.full), [false, false, true], "a window almost used up in amber");
      assert.ok(cl.every((l) => l.tick), "each meter has the window's time gone by on it");
      assert.ok(cl[0].reset.endsWith(" · " + w.h), `the 5 hours resets ${w.h}, got ${cl[0].reset}`);
      assert.ok(cl[1].reset.endsWith(" · " + w.d), `the week resets ${w.d}, got ${cl[1].reset}`);
      for (const l of cl) {
        assert.ok(Math.max(...l.tops) - Math.min(...l.tops) <= 2, `${l.name}: its name, meter, share and reset on one line (${l.tops})`);
        assert.equal(l.left, cl[0].left, "the meters start together");
        assert.equal(l.right, cl[0].right, "and end together");
        assert.ok(l.width >= 28, `${l.name}'s meter has room (${l.width}px)`);
      }
      assert.ok(cl[0].top < cl[1].top && cl[1].top < cl[2].top, "in the account's order");

      const ag = await lines(agy);
      assert.deepEqual(ag.map((l) => l.name), ["Gemini · 5h", "Claude Opus 4.6 · 5h", "Claude Sonnet 4.6 · 5h"], "a pool one line, a family's models a line each");
      assert.deepEqual(ag.map((l) => l.pct), ["40%", "30%", "20%"]);
      assert.equal(await kimi.locator(".pq-sub.err").textContent(), "HTTP 503", "a failed read is said as it came");
      assert.deepEqual((await lines(unlimited)).map((l) => [l.name, l.text, l.pct]), [["Requests", w.unlimited, undefined]], "an unlimited window says so, with no meter");
      assert.equal(await deepseek.locator(".quota-balance").textContent(), w.balance + "¥12.50");

      // today's totals
      await page.locator("#wgFoot .wg-stat").first().waitFor();
      assert.equal(await page.locator("#wgFoot .wg-today").textContent(), w.today);
      assert.deepEqual(await page.locator("#wgFoot .wg-stat").allTextContents(), [w.requests + "1.2K", w.tokens + "126K", w.cost + "$1.50"]);
      assert.equal(await page.locator("#wgFoot .wg-stat").first().getAttribute("title"), w.failed);
      assert.deepEqual(data.periods, ["today"]);

      // Hide accounts: an account's own name goes, a name the user gave stays
      data.settings.redactPersonal = true;
      await page.evaluate(() => { window.magpieWidget(false); window.magpieWidget(true); });
      await page.waitForFunction(() => document.querySelectorAll("#wgCards .pq-user").length === 1);
      assert.deepEqual(await page.locator("#wgCards .pq-user").allTextContents(), ["Work"]);

      // the vendors are asked when the widget opens, not again when it is
      // shown again inside half a minute, and again by the refresh button
      assert.equal(await askedRead(page), 1, "the vendors are asked when the widget opens");
      await page.locator("#wgRefresh").click();
      await page.waitForFunction(() => window.__reads.filter((u) => u.startsWith("api/usage/quotas?asked=1")).length === 2);
      // the close button asks for the window to be hidden
      await page.locator("#wgClose").click();
      await page.waitForFunction(() => window.__reads.includes("api/window/widget?on=0"));
      assert.deepEqual(data.closed, ["?on=0"]);

      // nothing wider than the widget
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing wider than the widget");
      assert.deepEqual(await page.locator("#wgCards .pq-compact-card").evaluateAll((cs) => cs.filter((c) => c.scrollWidth > c.clientWidth + 1).length), 0, "no card runs past its edge");

      // the window is asked to be as tall as the header, the cards and the
      // foot, and only when that changes
      await settled(page);
      const want = await page.evaluate(() => Math.ceil(document.getElementById("wgHead").getBoundingClientRect().height + document.getElementById("wgCards").getBoundingClientRect().height + 8 + document.getElementById("wgFoot").getBoundingClientRect().height));
      assert.equal(data.fits.at(-1), want, "the window is asked to be as tall as what the page holds");
      assert.ok(want > 0 && want < 720, `which is less than the window's first height (${want})`);
      assert.ok(data.fits.length >= 1 && data.fits.length <= 6, `asked once a height changes, not over and over (${data.fits})`);
      assert.deepEqual(errors, []);
    });

    test(`${engine} ${lang} 320px: no accounts, a failed read, and reading only while the window is up`, async (t) => {
      const { page, data, errors } = await open(t, engine, lang, { quotas: [], ledger: {}, clock: true });
      // nothing to show
      await page.locator("#wgCards .wg-note b").waitFor();
      assert.equal(await page.locator("#wgCards .wg-note b").textContent(), w.none);
      assert.equal(await page.locator("#wgCards .wg-note").textContent(), w.none + w.add);
      assert.equal(await page.locator("#wgFoot .wg-none").textContent(), w.noRequests);
      assert.equal(await quotasRead(page), 1);

      // a read that fails says so, and what was read stays
      data.fail = true;
      await page.locator("#wgRefresh").click();
      await page.locator("#wgWhen.bad").waitFor();
      assert.equal(await page.locator("#wgWhen").textContent(), w.readFailed);
      assert.equal(await page.locator("#wgCards .wg-note b").textContent(), w.none);

      // the accounts come: the failure goes
      data.fail = false;
      data.quotas = fixtures();
      await page.locator("#wgRefresh").click();
      await page.locator("#wgCards .pq-compact-card").first().waitFor();
      assert.equal(await page.locator("#wgWhen.bad").count(), 0);

      // a minute on, it reads again; down, it doesn't; up, it does
      let n = await quotasRead(page);
      await settled(page);
      await page.clock.runFor(61e3);
      await untilRead(page, n + 1);
      assert.equal(await quotasRead(page), n + 1, "once a minute");
      await settled(page);
      await page.evaluate(() => window.magpieWidget(false));
      await page.clock.runFor(121e3);
      assert.equal(await quotasRead(page), n + 1, "down, it reads no more");
      await page.evaluate(() => window.magpieWidget(true));
      await untilRead(page, n + 2);

      // an answer read while the accounts are read again is followed by the
      // new one, every 1.5s while the window is up, and not while it is down
      n = await quotasRead(page);
      data.stale = 99;
      await settled(page);
      await page.locator("#wgRefresh").click();
      await untilRead(page, n + 1);
      await settled(page);
      await page.clock.runFor(1500);
      await untilRead(page, n + 2);
      await settled(page);
      await page.evaluate(() => window.magpieWidget(false));
      await page.clock.runFor(6000);
      assert.equal(await quotasRead(page), n + 2, "down, a read still on its way is not followed");
      assert.deepEqual(errors, []);
    });
  }
}
