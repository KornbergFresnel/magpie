// The usage widget's page (widget.html): what every account has left, and
// what today has cost, in a small window that stays on the desktop
// (widget.go, widget_app.go).
//
// It is a page of its own and app.js is not loaded here, so the rules it
// shares with the main window and the tray panel are written out again
// below as they are there: how a window is worded and metered (app.js's
// to100 … resetInText, poolWindows), a compact card (panelcompact.js's
// compactName, compactRow) and a cost (fmtCost). A change to one of those
// is made in both places.

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

// ---- what is read, and what is drawn by ------------------------------------

let settings = null;     // /api/settings
let quotas = null;       // the accounts' cards; null until a read has landed
let quotasAt = 0;        // when they were read
let readFailed = false;  // the last read of them failed
let totals = null;       // today's ledger page
let up = document.visibilityState !== "hidden"; // its window is shown

// A window reads as used or, as the vendors' apps show it, left (Settings'
// quotaLeft), the bar filling with that.
let quotaLeft = false;
let chineseUnits = false;
// currency is Settings' choice of what a cost shows as: usd (its own price)
// or cny, converted with fx (the rate /api/settings answers with). "provider"
// shows a cost of one provider's calls in what that provider sells in
// (yuanProviders) and every sum across providers in totalCurrency.
let currency = "usd";
let totalCurrency = "usd";
let yuanProviders = [];
let fx = { rate: 0, at: null, stale: true };
// Hide accounts (Settings' redactPersonal): an account's own name is left out
let masked = false;

// el makes a tag with a class and its content: text, or a node put inside
// it as it is, never written out as "[object HTMLButtonElement]" (#2181).
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text instanceof Node) e.append(text);
  else if (text !== undefined) e.textContent = text;
  return e;
}

// api asks magpie for path, a GET or (with a body) a POST, and answers what
// it sent; heads, when given, is shown the answer's headers (loadQuotas'
// X-Magpie-Reading). A body that isn't JSON, or an error, is thrown.
async function api(path, body, heads) {
  const res = await fetch("api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  heads?.(res.headers);
  if (res.status === 204) return null;
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch {
    throw Object.assign(new Error(res.status + " " + res.statusText), { status: res.status });
  }
  if (!res.ok) throw Object.assign(new Error(data?.error || res.status + " " + res.statusText), { status: res.status });
  return data;
}

// ---- how a window is worded and metered (app.js) ---------------------------

function to100(v) { return Math.max(0, Math.min(100, v)); }
// quotaNoShare: no share was said (0 is one, absent is not, #3650), the
// window is a wallet's balance (#3950): its text or figure is all there
// is, or it has started again since the reading kept for it and nothing
// has read it since (notReadSince): its used 0 is routing's, not a share
// (plugins#1923, a 5 hours at 56% read as 100% left)
function quotaNoShare(w) { return !!w.text || w.used == null || w.balance != null || !!w.notReadSince; }
function quotaFill(w) {
  if (w.used == null || w.notReadSince) return 0;
  const used = Math.round(to100(w.used));
  return quotaLeft ? 100 - used : used;
}
// winName is a window's name as shown: a quota group's as the user named
// it, never taken for a word to translate ("Month" is not 本月)
function winName(w) { return w.group ? w.name : winWord(w.name); }
function quotaText(w) {
  if (w.unlimited) return t("Unlimited");
  // shown: money as the balances it adds up are written (mergeQuotas)
  if (w.balance != null) return t("{n} left", { n: w.shown || (countFormat.format(w.balance) + " " + t(w.unit || "")).trim() });
  // a text row used 100 is Claude's overages (claudeOveragesWindow): "In use", said in the reader's language
  if (w.text && w.used >= 100) return t("In use");
  // started again at its reset since it was read: unknown, never "100% left"
  if (w.notReadSince) return t("Reset {when}, not read since", { when: resetClock(new Date(w.notReadSince)) });
  // a Text row's display is said in the reader's language (the image row's "Used up" and "Unknown", #6160)
  if (quotaNoShare(w)) return t(w.display || "No allowance reported");
  const used = to100(w.used);
  const n = quotaLeft ? 100 - used : used;
  const pct = t(quotaLeft ? "{n} left" : "{n} used", { n: (Number.isInteger(n) ? n : n.toFixed(1)) + "%" });
  const count = quotaCount(w);
  return count ? count + " · " + pct : pct;
}
// quotaElapsed: how much of a window's time has gone by, 0–100, from its
// start (its reset less its length, provider.WithWindowStarts) to its
// reset (fysly on X, as tools.simonwillison.net/week-progress); null when
// either isn't known, the window has no share, or now is outside it
function quotaElapsed(w, now = Date.now()) {
  const s = Date.parse(w.startsAt), e = Date.parse(w.resetsAt);
  return w.unlimited || quotaNoShare(w) || w.historyMissing || !(e > s && now >= s && now < e) ? null : (100 * (now - s)) / (e - s);
}
// elapsedTip: "14% of the window gone by", for a meter's tooltip; "" when
// that isn't known
const elapsedTip = (w, g = quotaElapsed(w)) => g == null ? "" : t("{n} of the window gone by", { n: Math.round(g) + "%" });
// elapsedMark: a faint tick across a window's meter where its time has
// got to, so its fill reads against an even pace
function elapsedMark(track, w) {
  const g = quotaElapsed(w);
  if (g == null) return;
  track.classList.add("elapsed");
  track.appendChild(el("span", "q-elapsed")).style.setProperty("--e", quotaLeft ? 100 - g : g);
}
// quotaCount: a window's own count in amounts (WorkBuddy's credits, #659),
// "355 / 500 credits" used or left as the share says; else the vendor's text
const countFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
function quotaCount(w) {
  if (!(w.limit > 0)) return w.display || "";
  const amount = Math.max(0, w.amount || 0), n = quotaLeft ? Math.max(0, w.limit - amount) : amount;
  return (countFormat.format(n) + " / " + countFormat.format(w.limit) + (w.unit ? " " + t(w.unit) : "")).trim();
}
// familyWindows: an account's per-model windows as one a model family
// (Antigravity's levels, 01huadalang), its tightest window as the figure and
// the rest as tiers.
const FAMILY_FIRST = ["Gemini", "Claude"];
function familyWindows(ws) {
  if (ws?.some(isPool)) return poolWindows(ws);
  if (!ws?.some((w) => w.family)) return ws;
  const fams = new Map();
  for (const w of ws) {
    const k = w.family ? "f:" + w.family : "w:" + fams.size;
    if (!fams.has(k)) fams.set(k, []);
    fams.get(k).push(w);
  }
  if (fams.size === ws.length) return ws;
  const soon = (w) => (w.resetsAt ? new Date(w.resetsAt).getTime() : Infinity);
  const out = [];
  for (const tiers of fams.values()) {
    if (!tiers[0].family) { out.push(tiers[0]); continue; }
    const top = tiers.reduce((a, b) => (b.used > a.used || (b.used === a.used && soon(b) < soon(a)) ? b : a));
    out.push({ ...top, name: top.family, tiers });
  }
  const rank = (w) => (w.tiers && FAMILY_FIRST.includes(w.name) ? FAMILY_FIRST.indexOf(w.name) : FAMILY_FIRST.length);
  return out.map((w, i) => [w, i]).sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j).map(([w]) => w);
}
// poolWindows: an account's windows one row a pool, where models share one
// allowance (Antigravity's Gemini, Claude & GPT): the pool's 5-hour window
// then its weekly one, each named with its pool, its models along as
// members for its tooltip (a user on Discord: the three models read the
// same, show the 5 hours and the week left a group). The models' windows
// in no pool go on as families.
const isPool = (w) => w.pool && !w.family;
// poolOfModel: a pool named for one model, its name saying a version
// ("Gemini 4 Argon", apart from the other Gemini models'), not a family's.
const poolOfModel = (p) => /\d/.test(p || "");
function poolWindows(ws) {
  const pools = new Map();
  for (const w of ws.filter(isPool)) {
    if (!pools.has(w.pool)) pools.set(w.pool, []);
    pools.get(w.pool).push(w);
  }
  const hours = (w) => {
    const m = /^(\d+)\s*(hour|day|week)s?$/i.exec(w.name || "");
    return m ? m[1] * { hour: 1, day: 24, week: 168 }[m[2].toLowerCase()] : Infinity;
  };
  // a family's pools first (Gemini, then Claude & GPT), then the rest, and
  // a model's own pool ("Gemini 4 Argon", one with a version) after them
  // all, as agy's /usage lists it (01huadalang on Discord)
  const first = (p) => { const i = FAMILY_FIRST.indexOf(p.split(/[ &]/)[0]); return poolOfModel(p) ? FAMILY_FIRST.length + 1 : i < 0 ? FAMILY_FIRST.length : i; };
  const rest = ws.filter((w) => !isPool(w) && !(w.pool && pools.has(w.pool)));
  let fam = familyWindows(rest);
  const out = [];
  for (const pool of [...pools.keys()].sort((a, b) => first(a) - first(b))) {
    const members = ws.filter((w) => w.family && w.pool === pool);
    const own = pools.get(pool).sort((a, b) => hours(a) - hours(b));
    // a pool read without its 5 hours (#745) keeps its models' own 5-hour
    // windows as families: they go in the pool's place, before its week,
    // so the card reads in the same order whether or not the summary sent
    // the 5 hours this time (#860: 5h and 7d swapped after a refresh)
    // (a model's own pool stands for no family: Gemini 4 Argon's week
    // takes no Gemini model's 5 hours)
    if (!own.some((w) => hours(w) === 5) && !poolOfModel(pool)) {
      const mine = (w) => { const f = w.tiers ? w.name : w.family; return !!f && pool.toLowerCase().includes(f.toLowerCase()); };
      out.push(...fam.filter(mine));
      fam = fam.filter((w) => !mine(w));
    }
    for (const w of own) out.push({ ...w, name: pool + " · " + winName(w), window: w.name, members });
  }
  return out.concat(fam);
}
// poolTip: what a pool's window counts, and its models, for its tooltip.
function poolTip(w) {
  return t("{pool}: one allowance for these models", { pool: w.pool }) + "\n" + tiersText({ tiers: w.members });
}
// tiersText: a family's windows, one a line, for its tooltip.
function tiersText(w) {
  return (w.tiers || []).map((x) => winName(x) + " " + quotaText(x)
    + (x.resetsAt && x.used > 0 ? " · " + resetInText(new Date(x.resetsAt)) : "")).join("\n");
}
// shortWindow: "5 hours" as 5h, "7 days" as 7d, a model's own week
// "7 days · Opus" as 7d · Opus (Yi_timeL on X: a row beside a "7d" one
// said "7 天 · Opus"); any other name as it is.
function shortWindow(name) {
  const m = /^(\d+)\s*(minute|hour|day|week|month)s?(\s*·\s*\S.*)?$/i.exec(name || "");
  return m ? m[1] + { minute: "m", hour: "h", day: "d", week: "w", month: "mo" }[m[2].toLowerCase()] + (m[3] ? " · " + m[3].replace(/^\s*·\s*/, "") : "") : winWord(name);
}
// resetClock: "14:30", "tomorrow 09:00", "Thu 14:30", else "Oct 12 08:05" (#181).
function resetClock(at, now = new Date()) {
  const time = dateFmt({ hour: "2-digit", minute: "2-digit", ...hourClock() }).format(at);
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((day(at) - day(now)) / 864e5);
  if (days <= 0) return time;
  if (days === 1) return t("tomorrow {time}", { time });
  if (days <= 6 - ((now.getDay() + 6) % 7)) return dateFmt({ weekday: "short" }).format(at) + " " + time;
  return dateFmt({ month: "short", day: "numeric" }).format(at) + " " + time;
}
function untilText(at) {
  if (at <= Date.now()) return t("Reset time passed");
  const mins = Math.max(1, Math.round((at - Date.now()) / 60000));
  if (mins < 60) return t("in {n}m", { n: mins });
  const h = Math.round(mins / 60);
  if (h < 48) return t("in {n}h", { n: h });
  return t("in {n}d", { n: Math.round(h / 24) });
}
function resetText(at, when = at <= Date.now() ? dateFmt({ year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).format(at) : resetClock(at)) {
  return t(at <= Date.now() ? "Reset time passed {when}" : "Resets {when}", { when });
}
// a reset in a tooltip: its date and time in full
function resetTip(at) {
  return resetText(at, at.toLocaleString(intlLang()));
}
function resetInText(at) {
  return at <= Date.now() ? t("Reset time passed") : t("resets {in}", { in: untilText(at) });
}

// ---- a compact card (panelcompact.js) --------------------------------------

// a window's length said short ("5h", "7d"), from what magpie knows it
// runs (period, in seconds); "" when not known
function spanOf(s) {
  const h = s / 3600;
  return !(h > 0) ? "" : h < 24 ? Math.round(h) + "h" : h % 168 === 0 && h < 672 ? h / 168 + "w" : Math.round(h / 24) + "d";
}
const SPAN = /^(\d+)\s*(minute|hour|day|week|month)s?$/i;
const SPAN_SHORT = /^(\d+)\s*(m|min|h|hr|d|w|wk|mo)$/i;
const SPAN_WORD = { daily: "1d", day: "1d", today: "1d", weekly: "7d", week: "7d", "this week": "7d", monthly: "1mo", month: "1mo", "this month": "1mo" };
const SHORT = { m: "m", min: "m", h: "h", hr: "h", d: "d", w: "w", wk: "w", mo: "mo" };

// spanName: a part of a window's name that is its span, said short ("5h",
// "7d"), read before anything is translated: "1 day", "1d" and "Daily"
// are each "1d"; "" for any other part
function spanName(p) {
  p = String(p ?? "").trim();
  if (SPAN.test(p)) return shortWindow(p);
  const m = SPAN_SHORT.exec(p);
  return m ? m[1] + SHORT[m[2].toLowerCase()] : SPAN_WORD[p.toLowerCase()] || "";
}

// compactName: the window's own name, then its span once: "Opus · 7d" for
// "7 days · Opus", "5h", a pool's "Gemini · 5h", a model's window
// "Gemini 3 Flash · 5h", "gpt-5.6-sol · 1d" for "gpt-5.6-sol · Daily",
// "· 1d" or "· 1 day" in every language (Axel Burks on Discord: the span
// was looked for in the translated name, so 每日版 and "1d" got a second
// "1d", and "Daily" read as the update channel)
function compactName(w) {
  if (w.group) return w.name;
  const parts = w.window ? [w.pool, w.window] : String(w.name || "").split(" · ");
  const spans = parts.map(spanName).filter(Boolean);
  const rest = parts.filter((p) => !spanName(p)).map(winWord);
  if (!spans.length && spanOf(w.period)) spans.push(spanOf(w.period));
  return [...rest, ...spans].join(" · ") || winName(w);
}

// idle: a window not started yet, whose reset says nothing. A ChatGPT
// (Codex) window starts at the account's first request, and until then
// the backend gives as its reset a whole window from the reading, which
// moves on with every read (idle in provider/codex_warmup.go); Claude's
// gives none at all. Any other window at 0 used, a month's or a day's
// that resets on a date of its own, tells its reset, as the full card's
// rings, the Usage page and the menu bar do (Axel Burks on Discord).
function idle(w, q) {
  const from = Date.parse(q.readAt || q.asOf) || Date.now();
  return !(w.used > 0) && w.period > 0 && Math.abs(Date.parse(w.resetsAt) - from - w.period * 1000) < 600e3;
}

// a window's line: name, meter, share and reset, each its own cell of the
// card's grid, so the meters of every line start and end together
function compactRow(w, q) {
  const cells = [];
  const name = el("span", "pc-name", compactName(w));
  cells.push(name);
  if (w.unlimited || quotaNoShare(w)) {
    cells.push(el("span", "pc-text", w.unlimited ? t("Unlimited") : quotaText(w)));
  } else {
    const at = w.resetsAt && new Date(w.resetsAt);
    const track = el("span", "quota-track pc-track" + (to100(w.used) >= 90 ? " full" : ""));
    const fill = track.appendChild(el("i"));
    fill.style.width = quotaFill(w) + "%";
    elapsedMark(track, w);
    const reset = at && !idle(w, q) ? (at <= Date.now() ? t("Reset time passed") : resetClock(at) + " · " + untilText(at)) : "";
    cells.push(track, el("b", "pc-pct", quotaFill(w) + "%"), el("span", "pc-reset", reset));
  }
  const tip = winName(w) + " · " + quotaText(w)
    + (w.resetsAt ? "\n" + resetTip(new Date(w.resetsAt)) + (new Date(w.resetsAt) > Date.now() ? " · " + untilText(new Date(w.resetsAt)) : "") : "")
    + (elapsedTip(w) && "\n" + elapsedTip(w))
    + (w.members ? "\n\n" + poolTip(w) : "");
  for (const c of cells) c.title = tip;
  return cells;
}

// whoText names a card's account: what the user called it (an alias they
// gave, q.named), else its user. With Hide accounts on, an account's own
// name is left out, as it is on every page: the vendor's name stands for it.
function whoText(q) {
  if (q.alias && (!masked || q.named)) return q.alias;
  return !masked && q.user ? q.user : "";
}

// a card: the vendor and the account, then every window the account has, a
// pool's as one (its models share it), a family's each on its own line, and
// what is left on the account besides its windows.
function card(q) {
  const c = el("div", "pq-card pq-compact-card");
  const who = el("span", "pq-who");
  const name = whoText(q);
  who.append(el("span", "wg-prov", q.name || q.provider));
  if (name) who.append(el("span", "pq-user", name));
  who.title = [q.name || q.provider, name, q.plan].filter(Boolean).join(" · ");
  c.append(who);
  if (q.error) {
    c.classList.add("err");
    // the vendor's or magpie's own words, as they came; the panel words the
    // ones it knows (quotaError), which this page doesn't carry
    const e = el("span", "pq-sub err pc-wide", q.error);
    e.title = q.error;
    c.append(e);
    return c;
  }
  if (q.asOf) c.classList.add("stale");
  const windows = q.windows || [];
  const shared = windows.filter((w) => !w.unlimited && !quotaNoShare(w));
  const ws = (shared.some(isPool) ? poolWindows(shared) : shared).flatMap((w) => w.tiers || [w]);
  for (const w of [...ws, ...windows.filter((w) => w.unlimited || quotaNoShare(w))]) c.append(...compactRow(w, q));
  if (q.balance) c.append(balanceRow(q));
  if (q.asOf) c.append(el("span", "pq-sub pq-asof pc-wide", asOfText(q, true)));
  return c;
}

// balanceShown: a balance's amounts, when it has several (wwcraft_); a
// part that expires says in how many days (tenacious_eagle)
function balanceShown(q) {
  if (q.balanceParts?.length) return q.balanceParts;
  if (!q.balanceSplit?.length) return null;
  return [{ text: q.balance }, ...q.balanceSplit.map((p) => p.expires ? { ...p, ...expiresIn(p.expires) } : { ...p, label: t(p.label) })];
}
// expiresIn: days until ends, soon within a week
function expiresIn(ends) {
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()), n = Math.round((day(new Date(new Date(ends) - 1)) - day(new Date())) / 864e5);
  return { days: n, soon: n <= 7, label: n <= 0 ? t("Expires today") : n === 1 ? t("Expires tomorrow") : t("Expires in {n} days", { n }) };
}
// balanceMeter: a balance field's percent, as a meter, filled as Left or
// Used says (#3193)
function balanceMeter(percent) {
  const used = to100(percent);
  const track = el("div", "quota-track" + (used >= 90 ? " full" : ""));
  const fill = el("i");
  fill.style.width = (quotaLeft ? 100 - used : used) + "%";
  track.append(fill);
  return track;
}
// balanceText: a part's figure; a percent one on Left says what is left
function balanceText(p) {
  if (p.percent == null || !quotaLeft) return p.text;
  const n = 100 - to100(p.percent);
  return t("{n} left", { n: (Number.isInteger(n) ? n : n.toFixed(1)) + "%" });
}
// balanceRow: what is left, a line per amount, the first the one that
// counts (#420)
function balanceRow(q) {
  const parts = balanceShown(q);
  const b = el("div", "quota-balance" + (parts?.length ? " parts" : ""));
  b.title = t("What is left on the account besides its windows");
  if (!parts?.length) b.append(el("span", "", t("Balance")), el("b", "", q.balance));
  for (const [i, p] of (parts || []).entries()) {
    const row = el("div", "bal-part" + (i ? "" : " lead") + (p.soon ? " soon" : ""));
    row.append(el("span", "", p.label || (i ? "" : t("Balance"))), el("b", "", balanceText(p)));
    if (p.error) row.title = t(p.error);
    if (p.percent != null) row.append(balanceMeter(p.percent));
    b.append(row);
  }
  return b;
}

// asOfText dates a cached allowance: "As of Oct 12 14:30", and says when a
// cached window has expired, so its allowance is unknown.
function asOfText(q) {
  const text = t("As of {when}", { when: stamp(q.asOf) });
  return q.windows?.some((w) => w.notReadSince || w.resetsAt && new Date(w.resetsAt).getTime() <= Date.now())
    ? text + " · " + t("A cached window has expired; current allowance is unknown") : text;
}

// ---- the cards shown, and their order (app.js) -----------------------------

// byUsageOrder: the cards in their dragged order (usageOrder); the rest
// after, in the order they came.
function byUsageOrder(list) {
  const order = settings?.usageOrder || [];
  const rank = (k) => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
  // a Remote magpie's card at the earlier of its own place and its
  // computer's card's (remoteGroups)
  const at = (q) => q.from ? Math.min(rank(q.provider), rank(q.provider.split("/")[0])) : rank(q.provider);
  return [...list].sort((a, b) => at(a) - at(b) || rank(a.provider) - rank(b.provider));
}

// shownCards: the accounts with something to show. An account turned off
// isn't one to spend (off, 蛋仔 on Discord), and what the panel's
// Allowances tab leaves out (panelUsageHidden) is left out here too: both
// are glance lists, and the panel is where a user says what they want to
// glance at.
function shownCards() {
  if (!quotas) return [];
  const hidden = new Set(settings?.panelUsageHidden || []);
  return byUsageOrder(quotas.filter((q) => (q.balance || q.error || q.windows?.length) && !q.off && !hidden.has(q.provider)));
}

// ---- today's totals (app.js) -----------------------------------------------

function fmtN(n) {
  if ((locale === "zh" || locale === "zh-TW") && chineseUnits) {
    const tw = locale === "zh-TW";
    if (n >= 1e8) return +(n / 1e8).toFixed(2) + (tw ? " 億" : " 亿");
    if (n >= 1e4) return +(n / 1e4).toFixed(1) + (tw ? " 萬" : " 万");
    return String(n);
  }
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e7) return Math.round(n / 1e6) + "M";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e5) return Math.round(n / 1e3) + "K";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(n);
}
// costInYuan is whether a cost of prov's calls (none: a sum) shows in yuan
const costInYuan = (p) => fx.rate > 0 && (currency !== "provider" ? currency === "cny" : p && p !== "session-unknown" ? yuanProviders.includes(p) : totalCurrency === "cny");
function fmtCost(t, prov) {
  // no cost read (null, or a reply without one) is unknown: nothing shown,
  // not $0 and not a throw that stops the page drawing (#3406)
  if (typeof t.cost !== "number" || (!t.cost && t.unpriced)) return "";
  let c = t.cost, sign = "$";
  if (costInYuan(prov)) { c = c * fx.rate; sign = "¥"; }
  // at least two decimals (shangyuan0818 on X), a sub-mill amount to its
  // first two digits rather than $0.000
  const s = c.toFixed(c >= 1 ? 2 : c > 0 && c < 1e-3 ? 1 - Math.floor(Math.log10(c)) : 3);
  return sign + s + (t.unpriced ? "+" : "");
}
const allTokens = (x) => x.input + x.output + x.cache_read + x.cache_write;

function ago(when) {
  const sec = (new Date(when) - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(intlLang(), { numeric: "auto" });
  for (const [unit, n] of [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (Math.abs(sec) >= n) return rtf.format(Math.round(sec / n), unit);
  }
  return t("just now");
}
function stamp(when) {
  return new Date(when).toLocaleString(intlLang(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

// ---- drawing ---------------------------------------------------------------

function drawHead() {
  $("wgTitle").textContent = t("Usage");
  const when = $("wgWhen");
  when.classList.toggle("bad", readFailed);
  when.textContent = readFailed ? t("Couldn't read usage") : quotas ? t("Updated {when}", { when: ago(quotasAt) }) : "";
  when.title = !readFailed && quotas ? new Date(quotasAt).toLocaleString(intlLang()) : "";
  const refresh = $("wgRefresh"), close = $("wgClose");
  refresh.title = refresh.getAttribute("aria-label") = t("Refresh now");
  close.title = close.getAttribute("aria-label") = t("Close");
}

function note(title, more) {
  const n = el("div", "wg-note");
  n.append(el("b", "", title));
  if (more) n.append(more);
  return n;
}

function drawCards() {
  const box = $("wgCards");
  if (!quotas) {
    box.replaceChildren(note(readFailed ? t("Couldn't read usage") : t("Loading…")));
    return;
  }
  const list = shownCards();
  if (!list.length) {
    box.replaceChildren(note(t("No accounts yet"), t("Add an account in magpie to see its usage here")));
    return;
  }
  box.replaceChildren(...list.map(card));
}

function drawFoot() {
  const foot = $("wgFoot");
  foot.replaceChildren(el("span", "wg-today", t("Today")));
  const l = totals;
  if (!l) return; // nothing read yet
  if (!l.total && !l.day) {
    foot.append(el("span", "wg-none", t("No requests today")));
    return;
  }
  const stat = (label, value, tip) => {
    const s = el("span", "wg-stat", t(label));
    s.append(el("b", "", value));
    if (tip) s.title = tip;
    foot.append(s);
  };
  stat("Requests", fmtN(l.calls), [l.errors ? t("{n} failed", { n: fmtN(l.errors) }) : t("none failed"), l.retried ? t("{n} answered on a retry", { n: fmtN(l.retried) }) : ""].filter(Boolean).join(" · "));
  stat("Tokens", fmtN(allTokens(l)), t("{a} in · {b} out", { a: fmtN(l.input), b: fmtN(l.output) }));
  const u = l.unpriced, cost = fmtCost(l, l.provider);
  stat("Cost", cost || "—", u ? t(u === 1 ? "{n} call unpriced" : "{n} calls unpriced", { n: u }) : "");
}

function draw() {
  drawHead();
  drawCards();
  drawFoot();
  fit();
}

// fit asks for the window to be as tall as what the page holds: the header,
// the cards and the foot. The cards are measured, not the list they sit
// in, which takes whatever height the window has. A read that has landed
// first: the window is made at a height of its own (widgetStart) and is not
// moved for the "Loading…" line.
let fitLast = 0, fitBusy = false, fitNext = null;
function fit() {
  if (!quotas && !readFailed) return;
  const list = document.querySelector(".wg-list");
  const h = Math.ceil($("wgHead").offsetHeight + $("wgCards").offsetHeight + parseFloat(getComputedStyle(list).paddingBottom) + $("wgFoot").offsetHeight);
  if (h === fitLast) return;
  fitLast = h;
  fitSend("window/widget-fit?h=" + h);
}
// fitSend asks for one height at a time: Wails serves requests on their own
// goroutines, so two fits could land in either order and the older keep the
// window short (app.js's fitSend, robot_yz on X). One asked meanwhile
// waits; only the latest goes.
function fitSend(path) {
  if (fitBusy) { fitNext = path; return; }
  fitBusy = true;
  api(path, {}).catch(() => {}).finally(() => {
    fitBusy = false;
    const next = fitNext;
    fitNext = null;
    if (next) fitSend(next);
  });
}

// ---- reading ---------------------------------------------------------------

// applyPrefs paints and speaks as the saved settings say. A ?theme= in the
// address wins, so a forced look stays forced.
function applyPrefs(s) {
  s = settings = s || {};
  window.desktopFonts?.apply(s);
  const root = document.documentElement;
  if (!params.get("theme")) {
    const want = !s.theme || s.theme === "system" ? undefined : s.theme;
    if (want) root.dataset.theme = want; else delete root.dataset.theme;
  }
  if (!!s.reduceMotion !== (root.dataset.motion === "reduce")) window.holdStill(!!s.reduceMotion);
  if (!!s.colorblind !== !!root.dataset.colorblind) {
    if (s.colorblind) root.dataset.colorblind = "1"; else delete root.dataset.colorblind;
  }
  quotaLeft = !!s.quotaLeft;
  chineseUnits = !!s.chineseUnits;
  // a rate of 0 is none: a cost is drawn in dollars until one comes
  const got = s.fx?.rate > 0 ? s.fx : null;
  if (got) fx = got;
  currency = s.currency || "usd";
  totalCurrency = s.totalCurrency || "usd";
  yuanProviders = got?.yuan || [];
  masked = !!s.redactPersonal;
  setLocale(s.lang);
}

async function loadSettings() {
  let s;
  try { s = await api("settings"); } catch { return; } // what was read before stays
  applyPrefs(s);
  draw();
}

// quotasOpened: the reader opened what shows the allowances: an asked read
// (#1588, #1518), which reads; a read that is not 30s old isn't one.
const QUOTAS_OPEN_GAP = 30e3;
let askedAt = -Infinity;
// A load is never swallowed by a lesser one on its way. A stale answer
// (X-Magpie-Reading) is asked again every 1.5s, 30s at most (#959).
let quotasLoading = null, quotasLater = 0, quotasTries = 0;
function loadQuotas(asked, again) {
  const r = (a) => +!!a;
  if (quotasLoading && r(asked) <= r(quotasLoading.asked)) return quotasLoading;
  if (asked) { askedAt = performance.now(); $("wgRefresh").classList.add("busy"); }
  if (!again) quotasTries = 0;
  let reading = false;
  const p = Promise.resolve(quotasLoading).catch(() => {})
    .then(() => api("usage/quotas" + (asked ? "?asked=1" : ""), undefined, (h) => { reading = h.get("X-Magpie-Reading") === "1"; }))
    .then((q) => {
      // an answer that isn't a list of cards is a read that failed: what
      // was read before stays, as it does when the read is refused
      if (q != null && !Array.isArray(q)) { readFailed = true; return; }
      quotas = q || []; quotasAt = Date.now(); readFailed = false;
    }, () => { readFailed = true; })
    .finally(() => {
      if (quotasLoading === p) quotasLoading = null;
      if (asked) $("wgRefresh").classList.remove("busy");
      // the vendors are still being read: asked again while the window is
      // up, for as long as it takes
      if (reading && up && !quotasLater && ++quotasTries <= 20) quotasLater = setTimeout(() => { quotasLater = 0; loadQuotas(false, true); }, 1500);
      draw();
    });
  p.asked = asked;
  quotasLoading = p;
  return p;
}

async function loadTotals() {
  try { totals = await api("usage/requests?period=today&limit=1"); } catch { return; } // the foot keeps what it had
  drawFoot();
  fit();
}

// ---- up and down -----------------------------------------------------------

// The window tells the page when it is shown and hidden (widget_app.go), and
// a webview says the same: it reads while it is up, and not while it is
// down. What it reads is plain (the vendors are asked on opening and on the
// refresh button alone), once a minute, as the Usage page does.
let quotasTick = 0, totalsTick = 0;
function start() {
  if (quotasTick) return;
  loadSettings();
  loadQuotas(performance.now() - askedAt >= QUOTAS_OPEN_GAP);
  loadTotals();
  quotasTick = setInterval(() => { loadSettings(); loadQuotas(false); }, 60e3);
  totalsTick = setInterval(loadTotals, 30e3);
}
function stop() {
  clearInterval(quotasTick);
  clearInterval(totalsTick);
  quotasTick = totalsTick = 0;
  clearTimeout(quotasLater);
  quotasLater = 0;
}
window.magpieWidget = (on) => { up = !!on; if (up) start(); else stop(); };
document.addEventListener("visibilitychange", () => {
  up = document.visibilityState !== "hidden";
  if (up) start(); else stop();
});

$("wgRefresh").addEventListener("click", () => { loadQuotas(true); loadTotals(); });
$("wgClose").addEventListener("click", () => { api("window/widget?on=0", {}).catch(() => {}); });

setLocale(window.bootPrefs?.lang);
draw();
if (up) start();
