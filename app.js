"use strict";
(function () {
  /* ================= storage (every read/write is wrapped) ================= */
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
    raw(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    setRaw(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
    keys() {
      const out = [];
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf("gym.") === 0) out.push(k); } } catch (e) {}
      return out;
    }
  };
  const K = { active: "gym.active", hist: "gym.history", ovr: "gym.overrides", theme: "gym.look" };

  const $ = id => document.getElementById(id);
  const APP = window.Android || null; // the Android shell (APK); null in a normal browser
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const FEEL = [["light", "خفيف", "فاضلي 3 عدات أو أكتر"], ["on target", "مظبوط", "فاضلي عدتين"], ["heavy", "تقيل", "فاضلي عدة أو أقل أو التكنيك باظ"]];
  const CLOCK_CAP = 3 * 3600 * 1000;   // the session clock stops by itself after 3 hours
  const WALK_MS = 5 * 60 * 1000;       // the walk before the clock starts counts as 5 minutes
  const IDLE_MS = 30 * 60 * 1000;      // no real mark for 30 minutes: the clock stops at the last mark

  /* ================= weight kinds: plates / dumbbells / bar ================= */
  const PLATE_IDS = ["lat", "scrow", "fp", "tp", "ohe", "pcp", "pd", "rdf", "le", "lc", "abd"]; // 1 plate = 5 kg
  const DB_IDS = ["idc", "hc", "idp", "lr", "wc", "rdl"];
  const BAR_IDS = ["csr", "lp", "pc", "scr", "ht"]; // loaded with plates, counted in kg
  const DB_LADDER = [5, 7.5, 10, 12.5, 15, 17.5, 20, 25, 30, 35, 40];
  function wKind(x) {
    if (x.bw) return "bw";
    if (PLATE_IDS.indexOf(x.id) >= 0) return "plate";
    if (DB_IDS.indexOf(x.id) >= 0) return "db";
    if (BAR_IDS.indexOf(x.id) >= 0) return "bar";
    return "kg";
  }
  const platesAr = p => p === 1 ? "بلطة واحدة" : p === 2 ? "بلطتين" : p >= 3 && p <= 10 ? p + " بلطات" : p + " بلطة";
  function plateCount(x, w) { const n = Number(w); if (wKind(x) !== "plate" || isNaN(n)) return null; const p = n / 5; return Number.isInteger(p) ? p : null; }
  function wShow(x, w) {
    const n = Number(w);
    if (w === "" || w == null || isNaN(n)) return "—";
    const p = plateCount(x, n);
    if (p != null) return platesAr(p) + " (" + n + " كجم)";
    return n + " كجم" + (x.ph ? " في كل إيد" : "");
  }

  let PLAN = null;   // data/plan.json
  let A = null;      // the active session
  let ROUTE = "home";

  /* ================= dates & weeks ================= */
  const pad = n => String(n).padStart(2, "0");
  const isoOf = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const todayISO = () => isoOf(new Date());
  function dayNum(iso) { const p = String(iso).split("-").map(Number); return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000); }
  const dayDiff = (a, b) => dayNum(b) - dayNum(a);
  function dmy(iso) { const p = String(iso).split("-"); return p[2] + "/" + p[1] + "/" + p[0]; }
  function planMeta() {
    const m = (LS.get(K.ovr, {}) || {}).meta || {};
    return {
      blockStart: m.blockStart || PLAN.blockStart,
      blockWeeks: +(m.blockWeeks || PLAN.blockWeeks) || 12,
      block: +(m.block || PLAN.block) || 1
    };
  }
  function weekInfo(iso) {
    const m = planMeta();
    const w = Math.floor(Math.max(0, dayDiff(m.blockStart, iso)) / 7);
    return { week: (w % m.blockWeeks) + 1, block: m.block + Math.floor(w / m.blockWeeks) };
  }
  function fmtClock(ms) {
    let s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    return h ? h + ":" + pad(m) + ":" + pad(s) : m + ":" + pad(s);
  }
  const fmtRest = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };

  /* ================= plan + coach overrides ================= */
  const normW = v => { const n = Number(String(v).replace(",", ".")); return isNaN(n) ? String(v) : String(n); };
  function resolveDay(key) {
    const d = JSON.parse(JSON.stringify(PLAN.days[key]));
    const ov = ((LS.get(K.ovr, {}) || {}).days || {})[key] || {};
    d.key = key;
    d.items.forEach(x => {
      if (x.type) { if (x.type === "cardio" && ov[x.id]) Object.assign(x, ov[x.id]); return; }
      if (ov[x.id]) Object.assign(x, ov[x.id]);
      x.wt = normW(x.wt); x.rt = String(x.rt); x.sets = +x.sets || 3; x.rest = +x.rest || 90;
      const opts = (x.o || []).map(Number).filter(n => !isNaN(n));
      const w = Number(x.wt);
      if (!isNaN(w) && opts.indexOf(w) < 0) opts.push(w);
      x.o = opts.sort((a, b) => a - b);
    });
    return d;
  }
  const wLabel = x => x.bw ? "من غير وزن" : wShow(x, x.wt);

  /* ================= history ================= */
  const getHist = () => { const h = LS.get(K.hist, []); return Array.isArray(h) ? h : []; };
  function sortedHist() {
    return getHist().slice().sort((a, b) => (dayNum(a.date) - dayNum(b.date)) || ((a.finishedAt || 0) - (b.finishedAt || 0)));
  }
  function upsertHist(rec) {
    const h = getHist().filter(r => r.id !== rec.id);
    h.push(rec);
    return LS.set(K.hist, h);
  }
  // The next day comes from the last finished session, not from the calendar.
  // Any calendar day without a session counts as rest. If a rest day already happened inside the
  // current cycle (e.g. Push, skipped day, Legs, Pull), the planned rest after Pull is skipped.
  const DAY_MS = 86400000;
  function isoAdd(iso, n) { const t = new Date((dayNum(iso) + n) * DAY_MS); return t.getUTCFullYear() + "-" + pad(t.getUTCMonth() + 1) + "-" + pad(t.getUTCDate()); }
  const nextDay = () => nextDayOf(sortedHist(), todayISO());
  function nextDayOf(h, today) {
    const r = PLAN.rotation;
    const ri = r.indexOf("rest");
    const firstTrain = r.find(k => k !== "rest");
    const cycleStart = ri >= 0 ? r[(ri + 1) % r.length] : firstTrain;
    if (!h.length) return { key: firstTrain };
    const last = h[h.length - 1];
    const i = r.indexOf(last.day);
    if (i < 0) return { key: firstTrain, last };
    const k = r[(i + 1) % r.length];
    if (k !== "rest") return { key: k, last };
    // last session is the one before rest: was a rest day already taken in this cycle?
    const dates = new Set(h.map(x => x.date));
    const starts = h.filter(x => x.day === cycleStart && dayNum(x.date) <= dayNum(last.date));
    const from = starts.length ? starts[starts.length - 1].date : h[0].date;
    let taken = false;
    for (let d = isoAdd(from, 1); dayNum(d) < dayNum(last.date); d = isoAdd(d, 1)) if (!dates.has(d)) { taken = true; break; }
    const gap = dayDiff(last.date, today);
    if (taken || gap >= 2) return { key: cycleStart, last, restTaken: taken };
    return { key: "rest", after: cycleStart, tomorrow: gap <= 0, last };
  }
  const DOW = ["الحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
  const dayName = key => key === "rest" ? "راحة" : (PLAN.days[key] ? PLAN.days[key].name : key);
  // 7 days back, today, 3 days ahead; the days ahead assume he trains whenever a session is due
  function timeline() {
    const today = todayISO(), h = sortedHist(), out = [];
    for (let n = -7; n <= 3; n++) {
      const d = isoAdd(today, n), dow = DOW[new Date(dayNum(d) * DAY_MS).getUTCDay()];
      out.push({ d, dow, n, done: h.filter(x => x.date === d) });
    }
    const sim = h.slice();
    for (let j = 7; j < out.length; j++) {
      if (j === 7 && out[j].done.length) continue;
      const k = nextDayOf(sim, out[j].d).key;
      out[j].plan = k;
      if (k !== "rest") sim.push({ date: out[j].d, day: k });
    }
    return out;
  }

  /* ================= active session ================= */
  function loadActive() {
    A = LS.get(K.active, null);
    if (!A || typeof A !== "object" || !A.plan || !A.st || !PLAN.days[A.day]) A = null;
  }
  const saveA = () => { if (A) LS.set(K.active, A); };
  function newActive(key) {
    return { v: 1, day: key, plan: resolveDay(key), st: { open: "warm" }, start: null, end: null, d0: null, touched: false, finished: false, hid: null, restEnd: 0 };
  }
  // called on every real mark (not on opening/closing rows)
  function touch() {
    if (!A.d0) A.d0 = todayISO();
    A.touched = true;
    A.finished = false;
    if (A.idled) return; // the clock stopped on its own: marks still count, but the clock stays stopped
    if (!A.start) beginClock();
    A.lastTap = Date.now();
    A.end = null;
  }
  // 30 minutes with no real mark: the session ended at the last mark (works after the app was closed too)
  function checkIdle() {
    if (!A || !A.start || A.end) return false;
    // a rest or an incline walk that is running counts as activity until it ends
    const last = Math.max(A.lastTap || A.start, A.restEnd ? Math.min(Date.now(), A.restEnd) : 0);
    if (Date.now() - last <= IDLE_MS) return false;
    A.end = Math.min(Math.max(A.start, last), A.start + CLOCK_CAP);
    A.idled = true;
    saveA();
    return true;
  }
  const exList = () => A.plan.items.filter(x => !x.type);
  const cardioList = () => A.plan.items.filter(x => x.type === "cardio");
  // incline-walk values for this session (start from the plan, changed with + / −)
  function cv(x, st) { st = st || (A && A.st) || {}; return st[x.id + "_v"] || { min: +x.min || 15, incline: +x.incline || 0, speed: +x.speed || 0 }; }
  const cvText = v => v.min + " min | " + v.incline + "% | " + v.speed;
  // the session is over when every set and every cardio item is done
  const allFinished = () => doneAll() === totalSets() && cardioList().every(x => A.st["step_" + x.id]);

  /* ================= time estimate ================= */
  // built from the plan itself: warm-up, then each set's work + its rest, then the incline walk
  const SET_SEC = 30, WARM_SEC = 300;
  // work and rest seconds of the sets not marked yet (all of them when st is empty); a superset pair rests once per round
  function planSets(items, st) {
    let work = 0, rest = 0;
    const seen = {}, ex = items.filter(x => !x.type);
    ex.forEach(x => {
      if (x.ss) { if (seen[x.ss]) return; seen[x.ss] = 1; }
      const grp = x.ss ? ex.filter(e => e.ss === x.ss) : [x];
      const n = Math.max.apply(null, grp.map(e => e.sets)), r = Math.max.apply(null, grp.map(e => +e.rest || 90));
      for (let i = 0; i < n; i++) {
        const left = grp.filter(e => i < e.sets && !isOk(st[e.id + "_" + i])).length;
        if (left) { work += left * SET_SEC; rest += r; }
      }
    });
    return { work, rest };
  }
  // the whole session as planned, in seconds
  function planTotal(items, st) {
    const p = planSets(items, {});
    const warm = items.some(x => x.id === "warm") ? WARM_SEC : 0;
    const walk = items.filter(x => x.type === "cardio").reduce((a, x) => a + cv(x, st || {}).min * 60, 0);
    return { warm, work: p.work, rest: p.rest, walk, sum: warm + p.work + p.rest + walk };
  }
  // start the clock and fix the planned finish time; what was already done before the start is not counted
  function beginClock() {
    const p = planTotal(A.plan.items, A.st), sets = doneAll();
    A.start = A.freeAt = Date.now();
    A.planEnd = A.start + (p.sum - (A.st.step_warm || sets ? p.warm : 0) - sets * SET_SEC) * 1000;
  }
  function fmtHM(ms) { const d = new Date(ms), h = d.getHours(); return (h % 12 || 12) + ":" + pad(d.getMinutes()) + (h < 12 ? " ص" : " م"); }
  const fmt24 = ms => { const d = new Date(ms); return d.getHours() + ":" + pad(d.getMinutes()); };
  const minTxt = sec => Math.max(1, Math.round(sec / 60)) + " د";

  const GAP_MAX = 10 * 60;             // a longer gap between two marks is a break, not training pace
  // average seconds per set from sorted mark times, without the breaks; null when there is nothing to measure
  function avgGap(ts) {
    let sum = 0, n = 0;
    for (let i = 1; i < ts.length; i++) { const g = (ts[i] - ts[i - 1]) / 1000; if (g <= GAP_MAX) { sum += g; n++; } }
    return n ? sum / n : null;
  }
  // the time of every marked set, oldest first
  function markTimes(st) {
    st = st || A.st;
    const out = [];
    exList().forEach(x => { for (let i = 0; i < x.sets; i++) { const s = st[sk(x.id, i)]; if (isOk(s) && s.t) out.push(s.t); } });
    return out.sort((a, b) => a - b);
  }
  // the marks made while the clock was running: sets ticked after it stopped on its own say nothing about pace
  const clockMarks = () => { const ts = markTimes(); return A.idled && A.end ? ts.filter(t => t <= A.end) : ts; };
  // seconds of incline walk still to do: the whole walk if it is in the plan and not marked, or what is left of a running one
  function walkLeft(now) {
    let t = 0;
    cardioList().forEach(x => {
      if (A.st["step_" + x.id]) return;
      t += A.restKind === x.id && A.restEnd ? Math.max(0, A.restEnd - now) / 1000 : cv(x).min * 60;
    });
    return t;
  }
  // what is left of the plan from this moment; being slower than the plan moves the finish time
  function paceInfo(now) {
    const items = A.plan.items, p = planSets(items, A.st), ts = markTimes();
    let left = p.work + p.rest + walkLeft(now);
    const resting = A.restEnd > now;
    const warmLeft = A.st.step_warm || ts.length ? 0 : Math.max(0, planTotal(items, A.st).warm - (A.start ? (now - A.start) / 1000 : 0));
    if (resting && !A.restKind) left += (A.restEnd - now) / 1000;
    else if (warmLeft) left += warmLeft;
    else if (!resting && A.start && p.work) {
      // a set is being done now: count down its work seconds
      const from = Math.max(A.freeAt || A.start, ts.length ? ts[ts.length - 1] : 0, A.st.step_warm || ts.length ? 0 : A.start + WARM_SEC * 1000);
      left -= Math.min(SET_SEC, Math.max(0, (now - from) / 1000));
    }
    const end = now + left * 1000;
    return { left, end, late: A.start && A.planEnd ? Math.round((end - A.planEnd) / 60000) : null };
  }
  // per exercise: from its first marked set to its last one
  function exTimesOf(st) {
    return exList().map(x => {
      const t = [];
      for (let i = 0; i < x.sets; i++) { const s = st[sk(x.id, i)]; if (isOk(s) && s.t) t.push(s.t); }
      if (!t.length) return null;
      t.sort((a, b) => a - b);
      return { id: x.id, name: x.name, sec: Math.round((t[t.length - 1] - t[0]) / 1000), n: t.length };
    }).filter(Boolean);
  }
  function slowestEx() {
    let best = null;
    exTimesOf(A.st).forEach(e => { if (e.n < 2) return; const per = e.sec / (e.n - 1); if (!best || per > best.per) best = { name: e.name, per }; });
    return best;
  }
  // the incline walk's real length (from start to done), or its planned minutes when it was only ticked
  function walkSecOf(x) {
    if (!A.st["step_" + x.id]) return null;
    const t0 = A.st[x.id + "_t0"], t1 = A.st[x.id + "_t1"];
    return t0 && t1 && t1 > t0 ? Math.round((t1 - t0) / 1000) : cv(x).min * 60;
  }

  /* ----- the time line in the header: the planned finish, how far from it, and the details on tap ----- */
  let etaOpen = false;
  const kv = (l, v) => `<div class="kv"><span>${l}</span><b>${v}</b></div>`;
  function etaParts() {
    const now = Date.now(), wi = weekInfo(A.d0 || todayISO()), wk = kv("الأسبوع", `${wi.week}، البلوك ${wi.block}`);
    const slow = () => { const sl = slowestEx(); return sl ? kv("أبطأ تمرين", `<bdi>${esc(sl.name)}</bdi>، ${fmtRest(sl.per)}`) : ""; };
    if (!A.start) {
      const p = paceInfo(now), t = planTotal(A.plan.items, A.st);
      return { sub: "حوالي " + minTxt(p.left) + "، تخلص " + fmtHM(p.end), chip: "",
        det: kv("التسخين", minTxt(t.warm)) + kv("المجموعات (" + totalSets() + " × " + SET_SEC + " ث)", minTxt(t.work)) + kv("الراحات", minTxt(t.rest)) + (t.walk ? kv("المشي المايل", minTxt(t.walk)) : "") + wk };
    }
    if (A.end) {
      const avg = avgGap(clockMarks());
      return { sub: "خلصت " + fmtHM(A.end), chip: A.idled ? '<span class="chip idle">وقفت لوحدها</span>' : "",
        det: kv("بدأت", fmtHM(A.start)) + kv("المدة", sessionMinutes() + " د") + (avg != null ? kv("متوسط المجموعة", fmtRest(avg)) : "") + slow() +
          (A.idled ? kv("ليه وقفت؟", "30 دقيقة من غير ولا ضغطة، فالنهاية = آخر ضغطة") : "") + wk };
    }
    const p = paceInfo(now), avg = avgGap(markTimes()), d = p.late;
    return { sub: A.planEnd ? "المفروض تخلص " + fmtHM(A.planEnd) : "هتخلص " + fmtHM(p.end), // the target never moves; the chip says how far from it
      chip: d == null ? "" : Math.abs(d) <= 1 ? '<span class="chip ok">في الميعاد</span>' : d < 0 ? `<span class="chip ok">سابق ${-d} د</span>` : `<span class="chip">متأخر ${d} د</span>`,
      det: kv("بدأت", fmtHM(A.start)) + kv("عدّى", Math.floor((now - A.start) / 60000) + " د") + kv("فاضل", "~" + minTxt(p.left)) + (A.planEnd ? kv("بسرعتك دي هتخلص", fmtHM(p.end)) : "") +
        (avg != null ? kv("متوسط المجموعة بالراحة", fmtRest(avg)) : "") + slow() + wk };
  }
  const totalSets = () => exList().reduce((a, x) => a + x.sets, 0);
  const sk = (id, i) => id + "_" + i;
  function getSet(x, i) {
    const k = sk(x.id, i);
    if (!A.st[k]) { const prev = i > 0 && A.st[sk(x.id, i - 1)]; A.st[k] = { w: prev && prev.w != null && prev.w !== "" ? prev.w : x.wt, r: +x.rt, f: null }; }
    return A.st[k];
  }
  const isOk = s => !!(s && s.w != null && s.w !== "" && s.r > 0 && s.f);
  function doneCount(x) { let n = 0; for (let i = 0; i < x.sets; i++) if (isOk(A.st[sk(x.id, i)])) n++; return n; }
  const doneAll = () => exList().reduce((a, x) => a + doneCount(x), 0);
  const sessionMinutes = () => A.start ? Math.round(Math.min(CLOCK_CAP, (A.end || Date.now()) - A.start) / 60000) : 0;
  // stop the clock (keeps an earlier stop, never runs past the 3-hour cap)
  function stopClock() { checkIdle(); if (A.start && !A.end) A.end = Math.min(Date.now(), A.start + CLOCK_CAP); }

  // the time numbers saved with every session
  function timing() {
    const ts = markTimes(), avg = avgGap(clockMarks()), ex = exTimesOf(A.st);
    const walk = cardioList().map(x => ({ id: x.id, name: x.name, sec: walkSecOf(x) })).filter(w => w.sec != null);
    return {
      startedAt: A.start || null, endedAt: A.end || null,
      avgSetSec: avg != null ? Math.round(avg) : null,
      firstSetSec: ts.length && A.start ? Math.max(0, Math.round((ts[0] - A.start) / 1000)) : null,
      exTimes: ex.map(e => ({ id: e.id, name: e.name, sec: e.sec, sets: e.n })),
      walkSec: walk.length ? walk.reduce((a, w) => a + w.sec, 0) : null
    };
  }
  const minDec = sec => (Math.round(sec / 6) / 10).toFixed(1);

  function buildText() {
    const d = A.d0 || todayISO(), wi = weekInfo(d);
    let t = `${dmy(d)} — ${A.plan.name} — Week ${wi.week} | Block ${wi.block}\nWarm-up: ${A.st.step_warm ? "done" : "not marked"}\n\n| Exercise | Set | Weight (kg) | Reps | Felt |\n|---|---|---|---|---|\n`;
    exList().forEach(x => {
      for (let i = 0; i < x.sets; i++) {
        const s = A.st[sk(x.id, i)];
        const p = s ? plateCount(x, s.w) : null;
        t += `| ${x.name} | ${i + 1} | ${s && s.f && s.w !== "" ? (x.bw ? "BW" : s.w + (p != null ? ` (${p} plate${p === 1 ? "" : "s"})` : "")) : "MISSING"} | ${s && s.f ? s.r : "MISSING"} | ${s && s.f ? s.f : "MISSING"} |\n`;
      }
    });
    cardioList().forEach(x => { t += "\n" + x.name + ": " + cvText(cv(x)) + (A.st["step_" + x.id] ? "" : " (not done)"); });
    const tm = timing();
    if (tm.exTimes.length || tm.walkSec != null) {
      const parts = tm.exTimes.map(e => e.name + " " + minDec(e.sec) + " min");
      if (tm.walkSec != null) parts.push("Incline Walk " + minDec(tm.walkSec) + " min");
      t += "\nTime per exercise: " + parts.join(" | ");
    }
    t += `\n\nStretches: ${A.st.step_str ? "done" : "not marked"}\nShoulder pain today: ${A.st.shoulder || "—"}\n`;
    t += A.start
      ? `Started: ${fmt24(A.start)} | Finished: ${A.end ? fmt24(A.end) : "—"} | Duration: ${sessionMinutes()} min | Avg per set: ${tm.avgSetSec != null ? minDec(tm.avgSetSec) + " min" : "—"}${A.idled ? " (clock stopped after 30 min idle)" : ""}`
      : `Session time: ${sessionMinutes()} min`;
    return t;
  }
  // saves the active session into history (used by the finish button and when replacing an open session)
  function commitActive() {
    if (!A.d0) A.d0 = todayISO();
    if (!A.start) A.start = Date.now();
    stopClock();
    A.finished = true;
    const wi = weekInfo(A.d0);
    const rows = [];
    exList().forEach(x => { for (let i = 0; i < x.sets; i++) { const s = A.st[sk(x.id, i)]; rows.push({ id: x.id, name: x.name, set: i + 1, kg: x.bw ? null : (s && s.w !== "" ? Number(s.w) : null), plates: s ? plateCount(x, s.w) : null, reps: s && s.f ? s.r : null, felt: s ? s.f : null }); } });
    const rec = { id: A.hid || ("s" + Date.now()), day: A.day, name: A.plan.name, date: A.d0, week: wi.week, block: wi.block, done: doneAll(), total: totalSets(), minutes: sessionMinutes(), shoulder: A.st.shoulder || null, rows, cardio: cardioList().map(x => Object.assign({ id: x.id, name: x.name, done: !!A.st["step_" + x.id] }, cv(x))), text: buildText(), finishedAt: Date.now() };
    Object.assign(rec, timing());
    const old = getHist().find(r => r.id === rec.id);
    A.hid = rec.id;
    const ok = upsertHist(rec);
    saveA();
    if (ok && old && (old.up || inQ(rec.id))) enqueue(rec.id); // changed after upload: send the new version
    return ok ? rec : null;
  }

  /* ================= header ================= */
  const IC = {
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', go: '<path d="M15 5l-7 7 7 7"/>', back: '<path d="M9 5l7 7-7 7"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.1"/>',
    set: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    bell: '<path d="M3 9.5v5M6 7v10M18 7v10M21 9.5v5M6 12h12"/>',
    warm: '<path d="M12 3c1 4 5 5.500 5 10a5 5 0 0 1-10 0c0-2 1-3.200 2-4 .3 1.600 1 2.300 1.800 2.500C10.500 8 11 5 12 3z"/>',
    str: '<circle cx="12" cy="5" r="2"/><path d="M5 4l4.500 6h5L19 4M10 10v5l-2 6M14 10v5l2 6"/>',
    iw: '<circle cx="13" cy="4.200" r="1.800"/><path d="M9.500 21l2.500-6-2.500-3 1.500-5 3 2 3 1M11 7L7.500 9.500V13M12 15l3 2 1 4"/>'
  };
  const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${IC[n] || IC.bell}</svg>`;
  const backBtn = (href, l) => `<button type="button" class="ib" data-a="go" data-href="${esc(href)}" aria-label="${l}">${ic("back")}</button>`;
  // written only when it changes, so a picture does not restart and a tap is never lost to the 1-second tick
  function put(el, h) { if (el.__h !== h) { el.innerHTML = h; el.__h = h; } }
  function topSimple(title) { $("topRow").innerHTML = `<h1>${esc(title)}</h1>`; }
  function topBack(title, href) { $("topRow").innerHTML = `${backBtn(href, "رجوع")}<h1>${esc(title)}</h1>`; }
  function topSession() {
    $("topRow").innerHTML = `${backBtn("#home", "الرئيسية")}<button type="button" class="tt" id="tt" data-a="eta" aria-expanded="${etaOpen}"><h1 dir="ltr" style="text-align:right">${esc(A.plan.name)}</h1><small id="etaS"></small></button><span id="etaC"></span><button type="button" class="clock idle" id="clock" data-a="clock" aria-label="ساعة الجلسة">0:00</button>`;
    tickClock();
  }
  function capClock() {
    stopClock();
    const first = !A.capped; A.capped = true; saveA();
    if (first) setTimeout(() => alert("ساعة الجلسة وقفت لوحدها عند 3 ساعات. شكلك نسيت تحفظ الجلسة أو تعلّم آخر مجموعة."), 0);
  }
  function tickClock() {
    if (checkIdle()) syncWake();
    if (A && A.start && !A.end && Date.now() - A.start > CLOCK_CAP) capClock();
    tickEta();
    const c = $("clock");
    if (!c || !A) return;
    c.textContent = A.start ? fmtClock((A.end || Date.now()) - A.start) : "0:00";
    c.className = "clock" + (!A.start ? " idle" : A.end ? " stopped" : "");
  }
  function tickEta() {
    const e = $("eta"), s = $("etaS"), on = ROUTE === "session" && !!A && !!s;
    e.hidden = !on || !etaOpen;
    if (!on) return;
    const p = etaParts();
    put(s, p.sub); put($("etaC"), p.chip); put(e, `<div class="td">${p.det}</div>`);
    $("tt").setAttribute("aria-expanded", String(etaOpen));
  }

  /* ================= session screen: the current exercise in a card on top, what comes next under it ================= */
  const itemOf = id => A.plan.items.find(e => e.id === id);
  const itemDone = x => x.type ? !!A.st["step_" + x.id] : doneCount(x) === x.sets;
  // the item on the screen; null = the finish page
  function curItem() {
    if (A.st.open === "end") return null;
    return itemOf(A.st.open) || A.plan.items.find(x => !itemDone(x)) || null;
  }
  // the set on the screen: the one picked by hand, or the first one not marked yet
  function curSet(x) {
    const c = A.st.cur;
    if (c && c.id === x.id && c.i < x.sets) return c.i;
    for (let i = 0; i < x.sets; i++) if (!isOk(A.st[sk(x.id, i)])) return i;
    return x.sets - 1;
  }
  const setsAr = n => n === 1 ? "مجموعة واحدة" : n === 2 ? "مجموعتين" : n + (n <= 10 ? " مجموعات" : " مجموعة");
  const tagOf = x => x.ss ? x.ss + (pairList(x).indexOf(x) + 1) : "";
  const thumb = x => x.gif ? `<span class="th"><img src="gifs/t/${esc(x.gif)}.png" alt=""></span>` : `<span class="rnd">${ic(x.type ? x.id : "bell")}</span>`;
  const cvAr = v => `${v.min} دقيقة، ميل ${v.incline}%، سرعة ${v.speed}`;

  /* ----- rulers: drag one (or tap a number) and it stops on a value ----- */
  const RSTEP = 50; // px between two values, same as .rt i in styles.css
  function span(from, to, step, extra) {
    const v = new Set((extra || []).filter(n => !isNaN(n) && n >= 0));
    for (let n = from; n <= to + 1e-9; n += step) v.add(Math.round(n * 100) / 100);
    return Array.from(v).sort((a, b) => a - b);
  }
  function wVals(x, w) {
    const mine = [Number(x.wt), w === "" || w == null ? NaN : Number(w)];
    if (wKind(x) === "db") return span(0, -1, 1, DB_LADDER.concat(45, 50, 55, 60, mine));
    return span(wKind(x) === "plate" ? 5 : 0, Math.max(120, Math.ceil((mine[0] || 0) * 2 / 5) * 5), 5, mine);
  }
  // o: k, label(v), vals, cur, txt(v) = [number, unit], hot(v) = suggested, type = the number opens the keyboard, live(v) on every step, done() when it stops
  function addRuler(box, o) {
    const d = document.createElement("div"), tag = o.type ? "button" : "div";
    d.className = "rl"; d.dataset.k = o.k;
    d.innerHTML = `<div class="rh"><span></span><${tag}${o.type ? ' type="button" data-a="wtype" aria-label="اكتب الوزن بإيدك"' : ""} class="rv"><b></b><small></small></${tag}></div><div class="rw"><div class="rt" tabindex="0" role="slider" aria-valuemin="${o.vals[0]}" aria-valuemax="${o.vals[o.vals.length - 1]}">${o.vals.map(v => `<i${o.hot && o.hot(v) ? ' class="tg"' : ""}>${v}</i>`).join("")}</div></div>`;
    box.appendChild(d);
    const rt = d.querySelector(".rt"), lb = d.querySelector(".rh span"), b = d.querySelector(".rv b"), sm = d.querySelector(".rv small"), tk = rt.children;
    let at = -1, t = null, dirty = false;
    const show = j => {
      if (at >= 0) tk[at].classList.remove("on");
      at = j; tk[j].classList.add("on");
      const v = o.vals[j], [m, u] = o.txt(v);
      lb.textContent = o.label(v); b.textContent = m; sm.textContent = u;
      rt.setAttribute("aria-label", o.label(v)); rt.setAttribute("aria-valuenow", v); rt.setAttribute("aria-valuetext", m + " " + u);
    };
    const to = j => rt.scrollTo({ left: Math.max(0, Math.min(tk.length - 1, j)) * RSTEP, behavior: "smooth" });
    show(Math.max(0, o.vals.indexOf(Number(o.cur))));
    rt.scrollLeft = at * RSTEP;
    d.__flush = () => { clearTimeout(t); if (dirty) { dirty = false; o.done(); } };
    rt.addEventListener("scroll", () => {
      if (!d.isConnected) return;
      const j = Math.max(0, Math.min(tk.length - 1, Math.round(rt.scrollLeft / RSTEP)));
      if (j !== at) { show(j); dirty = true; o.live(o.vals[j]); if (APP && APP.tick) try { APP.tick(); } catch (e) {} }
      clearTimeout(t); t = setTimeout(d.__flush, 180);
    }, { passive: true });
    rt.addEventListener("click", e => { const j = Array.prototype.indexOf.call(tk, e.target); if (j >= 0) to(j); });
    rt.addEventListener("keydown", e => { const s = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (s) { e.preventDefault(); to(at + s); } });
  }
  // a tap while a ruler is still moving takes the number that is on the screen
  const flushRulers = () => document.querySelectorAll(".rl").forEach(d => d.__flush && d.__flush());

  /* ----- the current card ----- */
  let edited = ""; // a marked set whose numbers were just corrected: the same feel button then means "ok", not "unmark"
  const headHTML = (pic, name, sub, info) => `<div class="hd">${pic}<div class="n"><b>${name}</b><small id="sSub">${sub}</small></div>${info ? `<button type="button" class="inf" data-a="how" aria-label="طريقة الأداء">${ic("info")}</button>` : ""}</div>`;
  function rowsHTML(x, i) {
    const cur = getSet(x, i);
    return `<div class="sr h"><span></span><span>${x.bw ? "الوزن" : "الوزن كجم"}</span><span>العدات</span><span></span></div>` + Array.from({ length: x.sets }, (_, j) => {
      const q = A.st[sk(x.id, j)] || { w: cur.w, r: +x.rt }, ok = isOk(q);
      return `<button type="button" class="sr${ok ? " ok" : ""}${j === i ? " on" : ""}" data-a="pill" data-i="${j}" aria-label="المجموعة ${j + 1}"${j === i ? ' aria-current="step"' : ""}><span>${j + 1}</span><b>${x.bw ? "جسمك" : q.w === "" || q.w == null ? "—" : esc(q.w)}</b><b>${q.r}</b><span>${ok ? ic("ok") : ""}</span></button>`;
    }).join("");
  }
  function cardEx(c, x) {
    const i = curSet(x), s = getSet(x, i), p = pairOf(x), pic = x.gif ? `<span class="th"><img src="gifs/${esc(x.gif)}.gif" alt=""></span>` : thumb(x);
    if (c.__x !== x.id) { c.__h = null; c.__x = x.id; c.innerHTML = headHTML(pic, `<bdi>${esc(x.name)}</bdi>`, "", true) + '<div class="sets" id="sRows"></div><div id="sRul"></div><div id="sFeel"></div>'; }
    c.dataset.ex = x.id; c.dataset.i = i;
    put($("sSub"), `الهدف <bdi>${esc(x.reps)}</bdi>، ` + (p && !setDone(p, i) ? "من غير راحة" : "راحة " + fmtRest(Math.max(+x.rest || 90, p ? +p.rest || 90 : 0))));
    put($("sRows"), rowsHTML(x, i));
    put($("sFeel"), `<div class="fl${isOk(s) ? " marked" : ""}">${FEEL.map(([v, t]) => `<button type="button" data-a="f" data-v="${v}" aria-pressed="${s.f === v}">${t}</button>`).join("")}</div>`);
    const box = $("sRul"), k = x.id + "/" + i;
    if (box.__k === k) return;
    box.__k = k; box.innerHTML = "";
    const row = () => put($("sRows"), rowsHTML(x, i));
    const done = () => { const q = getSet(x, i); propagateW(x, i); if (isOk(q)) edited = k; A.st.cur = { id: x.id, i }; touch(); saveA(); row(); tickClock(); };
    if (!x.bw) {
      addRuler(box, { k: "w", vals: wVals(x, s.w), cur: s.w === "" || s.w == null ? x.wt : s.w, type: true, hot: v => v === Number(x.wt), done,
        label: v => v === Number(x.wt) ? "الوزن" : "الوزن، المقترح " + x.wt,
        txt: v => { const n = plateCount(x, v); return [v, n != null ? "كجم، " + platesAr(n) : x.ph ? "كجم في كل إيد" : "كجم"]; },
        live: v => { getSet(x, i).w = String(v); row(); } });
    }
    const tg = (String(x.reps).match(/\d+/g) || [x.rt]).map(Number), lo = tg[0], hi = tg[tg.length - 1];
    addRuler(box, { k: "r", vals: span(1, Math.max(40, hi + 10), 1, [s.r].filter(n => n > 0)), cur: s.r, hot: v => v >= lo && v <= hi, done, label: () => "العدات", txt: v => [v, "عدة"], live: v => { getSet(x, i).r = v; row(); } });
  }
  function cardStep(c, x) {
    const on = itemDone(x);
    c.__x = null;
    put(c, headHTML(`<span class="rnd">${ic(x.id)}</span>`, esc(x.name), setsLine(x)) + `<p class="note">${esc(x.ar)}</p><div class="mvs">${(x.items || []).map(it => `<div class="mv">${it[3] ? `<span class="th"><img src="gifs/${esc(it[3])}.gif" alt=""></span>` : ""}<p><b>${esc(it[1])}</b><span>${esc(it[2])}</span></p></div>`).join("")}</div>` +
      (x.id === "warm" && !A.start && !on ? `<button type="button" class="btn" data-a="clock">ابدأ ${esc(x.name)}</button>`
        : on ? `<button type="button" class="btn" data-a="next" data-id="${x.id}">كمّل</button><button type="button" class="lnk" data-a="tick" data-id="${x.id}">شيل العلامة، لسه مخلصتش</button>`
          : `<button type="button" class="btn" data-a="tick" data-id="${x.id}">خلصت ${esc(x.name)}</button>`));
  }
  const setsLine = x => (x.items || []).length + " حركات";
  function cardWalk(c, x) {
    const on = itemDone(x), run = A.restKind === x.id && A.restEnd > Date.now(), k = "iw/" + (run ? "run" : on ? "done" : "");
    if (c.__x !== k) {
      c.__h = null; c.__x = k;
      c.innerHTML = headHTML(`<span class="rnd">${ic("iw")}</span>`, `<bdi>${esc(x.name)}</bdi>`, "") + '<div id="sRul" style="margin-top:8px"></div><div id="sAct"></div>';
      if (!run && !on) {
        const add = (key, label, vals, txt) => addRuler($("sRul"), { k: key, vals, cur: cv(x)[key], label: () => label, txt, hot: v => v === +x[key], done: () => { touch(); saveA(); renderStage(); tickClock(); }, live: v => { A.st[x.id + "_v"] = Object.assign({}, cv(x), { [key]: v }); } });
        add("min", "المدة", span(1, 60, 1, [cv(x).min]), v => [v, "دقيقة"]);
        add("incline", "الميل", span(0, 15, 1, [cv(x).incline]), v => [v, "%"]);
        add("speed", "السرعة", span(0, 15, 0.5, [cv(x).speed]), v => [v, "كم/س"]);
      }
    }
    put($("sSub"), cvAr(cv(x)));
    put($("sAct"), run ? `<button type="button" class="btn2" data-a="cstart" data-id="${x.id}">وقّف العدّاد</button>`
      : on ? `<button type="button" class="btn" data-a="next" data-id="${x.id}">خلصت، كمّل</button>`
        : `<button type="button" class="btn" data-a="cstart" data-id="${x.id}">ابدأ ${cv(x).min} دقيقة</button><button type="button" class="lnk" data-a="tick" data-id="${x.id}">خلصته من غير عدّاد</button>`);
  }
  function cardEnd(c) {
    const left = totalSets() - doneAll();
    c.__x = null;
    put(c, headHTML(`<span class="rnd">${ic("ok")}</span>`, left ? "فاضل " + setsAr(left) : "خلّصت التمرينة", `${doneAll()} من ${totalSets()} مجموعة${A.start ? "، " + sessionMinutes() + " دقيقة" : ""}`) +
      `<p class="note">الكتف وجعك النهارده؟</p><div class="sh"><button type="button" data-a="sh" data-v="no" aria-pressed="${A.st.shoulder === "no"}">لأ</button><button type="button" data-a="sh" data-v="yes" aria-pressed="${A.st.shoulder === "yes"}">أيوه</button></div>
<button type="button" class="btn" id="copy" data-a="finish">احفظ وارفع الجلسة</button><div id="msg" role="status"></div><button type="button" class="lnk danger" data-a="cancel">الغي الجلسة</button>`);
  }

  /* ----- the list under the card: what is left in the order it comes, then what is done ----- */
  function listHTML(x) {
    const items = A.plan.items, p = x && !x.type ? pairOf(x) : null, at = x ? items.indexOf(x) : items.length;
    const open = items.filter(e => e !== x && !itemDone(e)), done = items.filter(e => e !== x && itemDone(e));
    const next = open.filter(e => e === p).concat(open.filter(e => e !== p && items.indexOf(e) > at), open.filter(e => e !== p && items.indexOf(e) < at));
    const row = (e, sub, end, cls) => `<button type="button" class="it${cls || ""}" data-a="open" data-id="${e.id}">${thumb(e)}<span class="n"><b>${e.type === "step" ? esc(e.name) : `<bdi>${esc(e.name)}</bdi>`}</b><small>${sub}</small></span><span class="tag">${end}</span></button>`;
    const sub = e => {
      if (e.type) return e.type === "cardio" ? cvAr(cv(e)) : setsLine(e);
      const n = doneCount(e); let w = e.wt;
      for (let i = 0; i < e.sets; i++) { const q = A.st[sk(e.id, i)]; if (q && q.w != null && q.w !== "") w = q.w; }
      return (e.bw ? "من غير وزن" : esc(w) + " كجم" + (e.ph ? " في كل إيد" : "")) + (n || e === p ? `، المجموعة ${n + 1} من ${e.sets}` : "، " + setsAr(e.sets));
    };
    const did = e => e.type ? (e.type === "cardio" ? cvAr(cv(e)) : "خلصت") : `<bdi dir="ltr">${Array.from({ length: e.sets }, (_, i) => { const q = A.st[sk(e.id, i)]; return (e.bw ? "" : esc(q.w) + "×") + q.r; }).join("&nbsp;&nbsp; ")}</bdi>`;
    return `<div class="lbl"><span>${next.length ? (x ? "بعد كده" : "لسه ناقص") : ""}</span><span id="cnt" dir="ltr">${doneAll()}/${totalSets()}</span></div>${next.map(e => row(e, sub(e), esc(tagOf(e)))).join("")}` +
      (done.length ? `<div class="lbl"><span>خلصتهم</span></div>${done.map(e => row(e, did(e), ic("ok"), " done")).join("")}` : "") +
      (x ? '<button type="button" class="btn2" data-a="open" data-id="end">إنهاء الجلسة</button>' : "");
  }
  function renderSession() {
    topSession();
    $("view").innerHTML = '<div id="stage"><section class="cur" id="sCur"></section><div id="sList"></div></div>';
    renderStage();
  }
  function renderStage() {
    const st = $("stage"); if (!st || !A) return;
    const x = curItem(), c = $("sCur"), kind = !x ? "end" : x.type || "ex", key = x ? x.id + "/" + (x.type ? "" : curSet(x)) : "end";
    st.dataset.k = kind;
    c.classList.toggle("set", kind === "ex");
    if (kind !== "ex") { delete c.dataset.ex; delete c.dataset.i; }
    ({ ex: cardEx, step: cardStep, cardio: cardWalk, end: cardEnd })[kind](c, x);
    put($("sList"), listHTML(x));
    if (c.__k !== key) { c.classList.remove("in"); void c.offsetWidth; c.classList.add("in"); c.__k = key; window.scrollTo(0, 0); }
    drawRest();
  }
  function openItem(id) { A.st.open = id; delete A.st.cur; saveA(); renderStage(); }
  // after an item is finished: the next one still open, then anything skipped before it, then the finish page
  function openNext(id) {
    const items = A.plan.items, i = items.findIndex(e => e.id === id);
    const nx = items.slice(i + 1).find(x => !itemDone(x)) || items.slice(0, i).find(x => x.type !== "step" && !itemDone(x));
    openItem(nx ? nx.id : "end");
  }

  /* ----- bottom sheet ----- */
  function openSheet(h) { $("sheetIn").innerHTML = h; $("sheet").hidden = false; $("sheetIn").scrollTop = 0; }
  function closeSheet() { const s = $("sheet"), was = !s.hidden; s.hidden = true; return was; }
  const CREDIT = '<p class="credit">صور التمارين © Gym visual (gymvisual.com)، من مكتبة hasaneyldrm/exercises-dataset على GitHub</p>';
  // how to do one exercise, or the two of a superset
  function howSheet(list, feel) {
    openSheet(list.map(x => {
      const tg = x.tg || [];
      return `<h2 dir="ltr">${esc(x.name)}</h2><p class="muted">${esc(wLabel(x))}، الهدف <bdi>${esc(x.reps)}</bdi>، ${setsAr(x.sets)}</p>${x.gif ? `<div class="pic"><img src="gifs/${esc(x.gif)}.gif" alt="${esc(x.name)}"></div>` : ""}<p>${esc(x.ar)}</p><ol>${(x.steps || []).map(s => `<li>${esc(s)}</li>`).join("")}</ol>${x.tempo ? `<p><b>السرعة:</b> ${esc(x.tempo)}</p>` : ""}${x.mistake ? `<p><b>غلطة شائعة:</b> ${esc(x.mistake)}</p>` : ""}${tg.length ? `<p><b>العضلة:</b> ${esc(tg[0])}. <b>المفروض تحس بيه:</b> ${esc(tg[2])}</p>` : ""}`;
    }).join("<hr>") + (feel ? `<hr><h2>أدوس على إيه بعد المجموعة؟</h2>${FEEL.map(([, t, h]) => `<p><b>${t}:</b> ${h}</p>`).join("")}` : "") + `<button type="button" class="btn2" data-a="shut">تمام</button>${CREDIT}`);
  }
  // a weight change flows to the later sets that are not marked yet (the weight never changes by itself)
  function propagateW(x, i) {
    const w = A.st[sk(x.id, i)].w;
    for (let j = i + 1; j < x.sets; j++) { const s = A.st[sk(x.id, j)]; if (s && s.f) break; if (s) s.w = w; }
  }

  function finishSession() {
    if (!A.touched && doneAll() === 0 && !confirm("مفيش ولا حاجة متعلّمة. تحفظ الجلسة فاضية في السجل؟")) return;
    const rec = commitActive();
    tickClock(); syncWake();
    const miss = totalSets() - doneAll();
    const msg = $("msg");
    if (!rec) { msg.className = "warn"; msg.textContent = "مقدرتش أحفظ في السجل (مساحة الموبايل؟)."; return; }
    msg.className = "";
    msg.textContent = "اتحفظت في السجل" + (miss ? `، بس فيه ${miss} مجموعة ناقصة` : "") + ". " + queueUpload(rec);
  }

  function sessionClick(b, a) {
    unlockAudio(); flushRulers();
    if (a === "clock") { if (!A.start) { beginClock(); A.lastTap = A.start; A.end = null; saveA(); renderStage(); syncWake(); } tickClock(); return; }
    if (a === "eta") { etaOpen = !etaOpen; tickEta(); return; }
    if (a === "open") { openItem(b.dataset.id); return; }
    if (a === "next") { openNext(b.dataset.id); return; }
    if (a === "pill") { const x = curItem(); A.st.cur = { id: x.id, i: +b.dataset.i }; saveA(); renderStage(); return; }
    if (a === "how") { howSheet([curItem()], true); return; }
    if (a === "tick") { tickStep(b.dataset.id, !A.st["step_" + b.dataset.id]); return; }
    if (a === "sh") { A.st.shoulder = b.dataset.v; touch(); saveA(); renderStage(); tickClock(); return; }
    if (a === "finish") { finishSession(); return; }
    if (a === "cancel") { cancelSession(); return; }
    if (a === "cstart") {
      const x = cardioList().find(e => e.id === b.dataset.id); if (!x) return;
      if (A.restKind === x.id && A.restEnd > Date.now()) { restSkip(); renderStage(); return; }
      touch(); A.st[x.id + "_t0"] = Date.now(); delete A.st[x.id + "_t1"]; saveA();
      startRest(cv(x).min * 60, x.id);
      renderStage(); tickClock(); return;
    }
    const row = b.closest(".set"); if (!row) return;
    const id = row.dataset.ex, i = +row.dataset.i, x = exList().find(e => e.id === id);
    if (!x) return;
    const s = getSet(x, i), was = isOk(s), key = id + "/" + i;
    if (a === "wtype") {
      const v = prompt("الوزن بالكيلو" + (wKind(x) === "plate" ? " (البلطة = 5 كجم)" : ""), s.w);
      if (v == null) return;
      const n = Number(String(v).trim().replace(",", "."));
      if (String(v).trim() === "" || isNaN(n) || n < 0) { alert("اكتب رقم بالكيلو."); return; }
      s.w = String(n); propagateW(x, i); if (was) edited = key;
      A.st.cur = { id, i }; touch(); saveA(); tickClock();
      $("sRul").__k = null; renderStage(); return;
    }
    if (a !== "f") return;
    if (!(was && edited === key && s.f === b.dataset.v)) s.f = s.f === b.dataset.v ? null : b.dataset.v;
    edited = "";
    if (s.f && i + 1 < x.sets) { const n = sk(id, i + 1); if (!A.st[n] || A.st[n].f == null) A.st[n] = { w: s.w, r: +x.rt, f: null }; }
    if (!isOk(s)) delete s.t; else if (!s.t) s.t = Date.now(); // when the set was marked (for the real pace)
    touch();
    const allDone = allFinished();
    if (allDone) stopClock();   // last thing marked: the session is over
    saveA(); tickClock();
    if (!isOk(s)) { A.st.cur = { id, i }; saveA(); renderStage(); return; } // unmarked: still on the same set
    delete A.st.cur; saveA();
    if (was) { if (doneCount(x) === x.sets) openNext(id); else renderStage(); return; } // an old set was corrected: no new rest
    if (!allDone && pairOf(x)) { pairStep(x, i); return; }
    if (!allDone) startRest(x.rest);
    if (doneCount(x) === x.sets) openNext(id); else renderStage();
  }
  /* ================= supersets: two exercises with the same "ss" letter, back to back ================= */
  const pairOf = x => x && x.ss ? exList().find(e => e.ss === x.ss && e.id !== x.id) : null;
  const pairList = x => exList().filter(e => e.ss && e.ss === x.ss);
  const setDone = (x, i) => i >= x.sets || isOk(A.st[sk(x.id, i)]);
  // after a set: go to the partner's same set with no rest; once both are done, rest then back to the first
  function pairStep(x, i) {
    const p = pairOf(x), both = pairList(x);
    if (!setDone(p, i)) { openItem(p.id); return; }
    startRest(Math.max(+x.rest || 90, +p.rest || 90));
    const next = both.find(e => doneCount(e) < e.sets);
    if (next) { openItem(next.id); return; }
    openNext(both[both.length - 1].id);
  }
  function tickStep(id, on) {
    A.st["step_" + id] = on;
    if (id === "warm" && on) A.freeAt = Date.now(); // the first set starts now
    if (on && A.st[id + "_t0"] && !A.st[id + "_t1"]) A.st[id + "_t1"] = Date.now();
    touch();
    if (on && allFinished()) stopClock();
    saveA(); tickClock();
    if (id === "warm" && on) { askNotify(); syncWake(); }
    if (on) openNext(id); else renderStage();
  }

  /* ================= rest timer (absolute end time, survives screen lock / reload) ================= */
  let restTick = null, actx = null, beepNodes = [], beepAt = 0, hideT = null;
  function unlockAudio() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === "suspended") actx.resume();
    } catch (e) {}
  }
  function cancelBeeps() {
    beepNodes.forEach(([o, g]) => { try { g.disconnect(); } catch (e) {} try { o.stop(); } catch (e) {} });
    beepNodes = []; beepAt = 0;
  }
  // 6 beeps in two groups of 3, scheduled on the audio clock so they fire even if JS timers are throttled
  function scheduleBeeps(delaySec) {
    cancelBeeps();
    if (!actx) return;
    try {
      const t0 = actx.currentTime + Math.max(0, delaySec);
      beepAt = t0;
      [0, 0.35, 0.7, 1.4, 1.75, 2.1].forEach(d => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(actx.destination);
        g.gain.setValueAtTime(0.7, t0 + d);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + d + 0.25);
        o.start(t0 + d); o.stop(t0 + d + 0.3);
        beepNodes.push([o, g]);
      });
    } catch (e) {}
  }
  function ring() {
    let playing = false;
    try { playing = !!(actx && actx.state === "running" && beepNodes.length && Math.abs(actx.currentTime - beepAt) < 1.5); } catch (e) {}
    if (!playing) { unlockAudio(); scheduleBeeps(0.05); }
    beepNodes = []; // let them play out
    if (!APP) try { navigator.vibrate && navigator.vibrate([400, 150, 400, 150, 400, 600, 400, 150, 400, 150, 400]); } catch (e) {}
  }
  function stopTick() { clearInterval(restTick); restTick = null; }
  // the rest bar at the bottom of every screen
  function drawRest() {
    const el = $("rest"), end = el.classList.contains("end");
    if (!A || !A.restEnd) { if (!end) { el.classList.remove("on", "walk"); document.body.classList.remove("resting"); } return; }
    const left = (A.restEnd - Date.now()) / 1000;
    if (left <= 0) {
      stopTick();
      const late = -left;
      const kind = A.restKind; A.freeAt = A.restEnd; A.restEnd = 0; A.restKind = null;
      if (kind) { A.st["step_" + kind] = true; A.st[kind + "_t1"] = A.st[kind + "_t1"] || Date.now() + left * 1000; if (!A.idled && !A.end) A.lastTap = Math.max(A.lastTap || 0, A.st[kind + "_t1"]); if (allFinished()) stopClock(); }
      saveA();
      if (late < 60) { ring(); notifyRestEnd(kind); } else cancelBeeps();
      el.classList.remove("walk"); el.classList.add("on", "end"); document.body.classList.add("resting");
      $("restL").textContent = kind ? "خلص المشي المايل" : "خلصت الراحة"; $("restT").textContent = kind ? "عاش!" : "يلا المجموعة الجاية"; $("restSkip").textContent = "تمام";
      if (kind && ROUTE === "session") { renderStage(); tickClock(); }
      clearTimeout(hideT); hideT = setTimeout(() => { if (!restTick) hideRest(); }, 8000);
      return;
    }
    el.classList.add("on"); el.classList.remove("end"); el.classList.toggle("walk", !!A.restKind); document.body.classList.add("resting");
    $("restL").textContent = A.restKind ? "المشي المايل" : "راحة"; $("restT").textContent = fmtRest(left); $("restSkip").textContent = "كفاية";
    $("ringFg").style.strokeDashoffset = 100 - 100 * Math.min(1, left / (A.restTot || left));
  }
  function hideRest() { $("rest").classList.remove("on", "end", "walk"); document.body.classList.remove("resting"); }
  function runTick() { stopTick(); restTick = setInterval(drawRest, 250); drawRest(); }
  function startRest(sec, kind) {
    unlockAudio();
    askNotify();
    A.restEnd = Date.now() + sec * 1000; A.restTot = sec; A.restKind = kind || null; saveA();
    nativeRest();
    clearTimeout(hideT);
    scheduleBeeps(sec);
    runTick();
  }
  function restAdd() {
    if (!A) return;
    unlockAudio();
    if (A.restEnd && A.restEnd > Date.now()) { A.restEnd += 30000; A.restTot = (A.restTot || 0) + 30; saveA(); nativeRest(); scheduleBeeps((A.restEnd - Date.now()) / 1000); drawRest(); }
    else startRest(30);
  }
  function restSkip() {
    stopTick(); cancelBeeps(); clearTimeout(hideT); clearTimeout(bgT);
    if (APP) { try { APP.restCancel(); } catch (e) {} }
    if (A) { A.freeAt = Date.now(); A.restEnd = 0; A.restKind = null; saveA(); }
    hideRest();
  }

  /* ================= screen wake lock ================= */
  let wl = null;
  async function wakeOn() {
    if (APP) { try { APP.keepOn(true); } catch (e) {} return; }
    try {
      if ("wakeLock" in navigator && !wl && document.visibilityState === "visible") {
        wl = await navigator.wakeLock.request("screen");
        wl.addEventListener("release", () => { wl = null; });
      }
    } catch (e) { wl = null; }
  }
  function wakeOff() { if (APP) { try { APP.keepOn(false); } catch (e) {} return; } try { if (wl) wl.release(); } catch (e) {} wl = null; }
  // the screen stays on from "done walking" until the session is copied (on any screen of the app)
  const wantWake = () => !!(A && A.st && (A.st.step_run || A.st.step_warm || A.start) && !A.finished && !A.idled);
  function syncWake() { if (wantWake()) wakeOn(); else wakeOff(); }

  /* ================= rest-end notification (when the app is not on screen) ================= */
  // the APK rings with a real alarm, so it works with the screen off
  function nativeRest() {
    if (!APP || !A || !A.restEnd) return;
    const walk = !!A.restKind;
    try { APP.alarm(String(A.restEnd), walk ? "خلص المشي المايل" : "خلصت الراحة", walk ? "عاش! كمّل وخلّص الجلسة" : "يلا المجموعة الجاية"); }
    catch (e) { try { APP.restAt(String(A.restEnd)); } catch (e2) {} }
  }
  function askNotify() {
    if (APP) { try { if (!APP.notifGranted()) APP.requestNotif(); } catch (e) {} return; }
    try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch (e) {}
  }
  function notifyRestEnd(kind) {
    if (APP) return; // the native alarm already notified
    try {
      if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted" || !navigator.serviceWorker) return;
      navigator.serviceWorker.ready.then(r => r.showNotification(kind ? "خلص المشي المايل" : "خلصت الراحة", {
        body: kind ? "عاش! كمّل وخلّص الجلسة" : "يلا المجموعة الجاية", tag: "rest", renotify: true, requireInteraction: true, silent: false,
        vibrate: [400, 150, 400, 150, 400, 600, 400, 150, 400, 150, 400],
        icon: "icons/icon-192.png", badge: "icons/icon-192.png", lang: "ar", dir: "rtl"
      })).catch(() => {});
    } catch (e) {}
  }
  function clearRestNotice() {
    try { if (navigator.serviceWorker) navigator.serviceWorker.ready.then(r => r.getNotifications({ tag: "rest" })).then(ns => ns.forEach(n => n.close())).catch(() => {}); } catch (e) {}
  }
  // intervals get throttled in the background, so also arm one timeout for the exact end
  let bgT = null;
  function armBg() { clearTimeout(bgT); if (A && A.restEnd) bgT = setTimeout(drawRest, Math.max(0, A.restEnd - Date.now()) + 50); }

  /* ================= home ================= */
  let homeG = []; // the exercise groups on the screen (a superset is one group)
  function groupsOf(items) {
    const out = [], by = {};
    items.filter(x => !x.type).forEach(x => { if (x.ss && by[x.ss]) by[x.ss].push(x); else { const g = [x]; if (x.ss) by[x.ss] = g; out.push(g); } });
    return out;
  }
  function renderHome() {
    const nx = nextDay(), today = todayISO(), wi = weekInfo(today), open = A && A.touched && !A.finished;
    const en = n => `<bdi>${esc(n)}</bdi>`, lastToday = nx.last && nx.last.date === today;
    const key = open ? A.day : nx.key === "rest" ? nx.after : nx.key, d = open ? A.plan : resolveDay(key);
    const ex = d.items.filter(x => !x.type), sets = ex.reduce((a, x) => a + x.sets, 0), sum = `${ex.length} تمارين، ${sets} مجموعة، حوالي ${Math.round(planTotal(d.items).sum / 60)} دقيقة`;
    let title, sub, note = "", cta;
    if (open) {
      title = "جلسة " + en(d.name) + " لسه مفتوحة"; sub = `خلصت ${doneAll()} من ${totalSets()} مجموعة${A.d0 && A.d0 !== today ? "، من يوم " + dmy(A.d0) : ""}`;
      cta = '<button type="button" class="btn" data-a="resume">كمّل الجلسة</button><button type="button" class="btn2" data-a="pick">غيرها</button>';
    } else if (nx.key === "rest") {
      title = nx.tomorrow ? "خلّصت " + en(nx.last.name) + "، وبكرة راحة" : "النهارده راحة"; sub = "وبعد الراحة: " + en(d.name);
      cta = '<button type="button" class="btn2" style="flex:1" data-a="pick">عايز أتمرن برضه</button>';
    } else {
      title = lastToday ? "التمرين الجاي: " + en(d.name) : "تمرين النهارده: " + en(d.name); sub = sum;
      if (lastToday) note = "خلّصت " + en(nx.last.name) + " النهارده.";
      else if (nx.restTaken) note = "ريّحت يوم في اللفة دي، فمفيش راحة بعد " + en(nx.last.name) + ".";
      cta = `<button type="button" class="btn" data-a="start" data-d="${nx.key}">ابدأ التمرين</button><button type="button" class="btn2" data-a="pick">يوم تاني</button>`;
    }
    homeG = groupsOf(d.items);
    const h = sortedHist(), l = h[h.length - 1];
    $("view").innerHTML = `<div class="hero"><div class="brand"><span>${ic("bell")}<span dir="ltr">gym</span></span><button type="button" class="ib" data-a="go" data-href="#settings" aria-label="الإعدادات">${ic("set")}</button></div><h1>${title}</h1><p>${sub}</p></div>
${homeG.map((g, i) => `<button type="button" class="it" data-a="grp" data-i="${i}"><span class="rnd">${"ABCDEFGHIJ"[i] || i + 1}</span><span class="n"><b>${en(g[0].name)}</b>${g[1] ? `<small>${g.slice(1).map(x => en(x.name)).join("، ")}</small>` : `<small>${esc(wLabel(g[0]))}</small>`}</span><span class="ct">${setsAr(g.reduce((a, x) => a + x.sets, 0))}</span><span class="go">${ic("go")}</span></button>`).join("")}
<div class="info">${note ? `<p class="muted" style="margin:0 0 4px">${note}</p>` : ""}${l ? kv("آخر جلسة", `${en(l.name)}، ${l.minutes} دقيقة، <bdi dir="ltr">${l.done}/${l.total}</bdi>`) : ""}${kv("الأسبوع", `${wi.week}، البلوك ${wi.block}`)}</div>
<div class="cta"><div>${cta}</div></div>`;
  }
  // start any day by hand; the rotation goes on from the day he picks
  function pickSheet() {
    const nx = nextDay(), open = A && A.touched && !A.finished;
    openSheet(`<h2>اختار اليوم</h2><p class="muted">اللفة هتكمّل من اليوم اللي هتختاره.</p>${PLAN.rotation.filter(k => k !== "rest").map(k => `<button type="button" class="it" data-a="start" data-d="${k}"><span class="rnd">${ic("bell")}</span><span class="n"><b><bdi>${esc(PLAN.days[k].name)}</bdi></b><small>${esc(PLAN.days[k].ar)}</small></span>${k === nx.key || (nx.key === "rest" && k === nx.after) ? '<span class="tag">عليه الدور</span>' : ""}<span class="go">${ic("go")}</span></button>`).join("")}${open ? '<button type="button" class="btn2 danger" data-a="cancel">الغي الجلسة المفتوحة</button>' : ""}`);
  }
  // throw the open session away: nothing goes to the history or to gym-data
  function cancelSession() {
    if (!A) return;
    if (!confirm(`تلغي جلسة ${A.plan.name}؟ كل اللي سجّلته فيها هيتمسح ومش هيتحفظ.`)) return;
    restSkip();
    if (A.hid) {
      LS.set(K.hist, getHist().filter(x => x.id !== A.hid));
      LS.set(SK.queue, getQ().filter(x => x !== A.hid));
    }
    A = null; LS.del(K.active);
    syncWake();
    if (location.hash === "#home" || !location.hash) route(); else location.hash = "#home";
  }
  function startDay(key) {
    if (A && A.touched && !A.finished) {
      if (A.day === key) { location.hash = "#session"; return; }
      if (!confirm(`جلسة ${A.plan.name} لسه مفتوحة. هتتحفظ في السجل زي ما هي، وتبدأ ${PLAN.days[key].name}. موافق؟`)) return;
      commitActive();
    }
    restSkip();
    A = newActive(key); saveA();
    location.hash = "#session";
  }
  function homeClick(b, a) {
    if (a === "resume") { location.hash = "#session"; return; }
    if (a === "cancel") { cancelSession(); return; }
    if (a === "start") { startDay(b.dataset.d); return; }
    if (a === "pick") { pickSheet(); return; }
    if (a === "grp") howSheet(homeG[+b.dataset.i]);
  }

  /* ================= history ================= */
  function weekCard() {
    return `<div class="card"><h2>المتابعة</h2><ol class="wk">${timeline().map(t => {
      const lbl = t.done.length ? t.done.map(x => esc(x.name)).join(" + ") : t.plan ? esc(dayName(t.plan)) : "راحة";
      const cls = (t.n === 0 ? "now" : t.n > 0 ? "fut" : "") + (t.done.length ? " did" : lbl === "راحة" ? " off" : "");
      return `<li class="${cls}"><small>${t.n === 0 ? "النهارده" : t.dow}</small><b>${+t.d.slice(8)}</b><span>${lbl}</span></li>`;
    }).join("")}</ol><p class="muted">الترتيب: ${PLAN.rotation.map(k => `<bdi>${esc(dayName(k))}</bdi>`).join(" ← ")}. أي يوم مالعبتش فيه بيتحسب راحة.</p></div>`;
  }
  function renderHistory() {
    topSimple("السجل");
    const h = sortedHist().reverse();
    $("view").innerHTML = weekCard() + (h.length ? h.map(r => {
      const up = r.up ? "" : upLabel(r), miss = r.total - r.done;
      return `<button type="button" class="it" data-a="hopen" data-id="${esc(r.id)}"><span class="rnd">${ic(miss ? "bell" : "ok")}</span><span class="n"><b><bdi>${esc(r.name)}</bdi>، ${DOW[new Date(dayNum(r.date) * DAY_MS).getUTCDay()]} ${dmy(r.date).slice(0, 5)}</b><small>${r.minutes} دقيقة، ${r.done} من ${r.total} مجموعة</small>${r.startedAt ? `<small>من ${fmtHM(r.startedAt)}${r.endedAt ? " لـ " + fmtHM(r.endedAt) : ""}${r.avgSetSec ? "، متوسط " + fmtRest(r.avgSetSec) : ""}</small>` : ""}${up ? `<small>${up}</small>` : ""}</span><span class="go">${ic("go")}</span></button>`;
    }).join("") : '<div class="empty">لسه مفيش جلسات خلصت.<br>لما تحفظ جلسة هتظهر هنا.</div>');
    const wk = document.querySelector(".wk"), now = wk.querySelector(".now");
    if (now) wk.scrollLeft += now.getBoundingClientRect().left + now.offsetWidth / 2 - wk.getBoundingClientRect().left - wk.clientWidth / 2;
  }
  // start, end, length, average set (sessions saved before 1.0.9 have only the length)
  function timeChips(r) {
    const c = r.startedAt ? [["بدأت", fmtHM(r.startedAt)], ["خلصت", r.endedAt ? fmtHM(r.endedAt) : "—"]] : [];
    c.push(["المدة", r.minutes + " د"], ["المجموعات", r.done + "/" + r.total]);
    if (r.avgSetSec) c.push(["متوسط المجموعة", fmtRest(r.avgSetSec)]);
    c.push(["الأسبوع", r.week]);
    return `<div class="tg4">${c.map(([l, v]) => `<span><small>${l}</small><b>${v}</b></span>`).join("")}</div>`;
  }
  function exTimesHTML(r) {
    const list = (r.exTimes || []).slice();
    if (r.walkSec != null) list.push({ name: "Incline Walk", sec: r.walkSec });
    if (!list.length) return "";
    return `<h2 class="sub2">وقت كل تمرين</h2><ol class="et">${list.map(e => `<li><span dir="ltr">${esc(e.name)}</span><b>${minDec(e.sec)} د</b></li>`).join("")}</ol>`;
  }
  function renderHistDetail(id) {
    const r = getHist().find(x => x.id === id);
    if (!r) { location.replace("#history"); return; }
    topBack(r.name + "، " + dmy(r.date), "#history");
    $("view").innerHTML = `<div class="card">${timeChips(r)}${exTimesHTML(r)}
<textarea class="code" id="hout" readonly aria-label="نص الجلسة">${esc(r.text)}</textarea>
<button type="button" class="btn2" data-a="hup" data-id="${esc(r.id)}">${r.up ? "ارفعها تاني" : "ارفع الجلسة"}</button>
<div class="msg" id="humsg" role="status">${upLabel(r)}${r.upPath ? ` <span dir="ltr">(${esc(r.upPath)})</span>` : ""}</div>
<button type="button" class="btn2 danger" data-a="hdel" data-id="${esc(r.id)}">امسح الجلسة دي من السجل</button></div>`;
  }
  function historyClick(b, a) {
    if (a === "hopen") { location.hash = "#history/" + b.dataset.id; return; }
    const r = getHist().find(x => x.id === b.dataset.id);
    if (!r) return;
    if (a === "hup") { $("humsg").textContent = queueUpload(r); return; }
    if (a === "hdel") {
      if (!confirm("تمسح الجلسة دي من السجل؟ مش هترجع تاني.")) return;
      LS.set(K.hist, getHist().filter(x => x.id !== r.id));
      if (A && A.hid === r.id) { A.hid = null; saveA(); }
      location.hash = "#history";
    }
  }

  /* ================= settings: coach plan ================= */
  const META_KEYS = ["blockstart", "block", "blockweeks", "week", "note", "version", "days", "meta"];
  function findDayKey(k) {
    const l = String(k).toLowerCase();
    return Object.keys(PLAN.days).find(d => d === l || PLAN.days[d].name.toLowerCase() === l) || null;
  }
  function findEx(dayKey, k) {
    const l = String(k).toLowerCase().trim(), strip = s => s.replace(/\s*\(.*?\)\s*/g, "").trim();
    const ex = PLAN.days[dayKey].items.filter(x => x.type !== "step");
    return ex.find(x => x.id === l) || ex.find(x => x.name.toLowerCase() === l) || ex.find(x => strip(x.name.toLowerCase()) === strip(l)) || null;
  }
  function parseFields(v) {
    const out = {}, bad = [];
    if (typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !isNaN(+v.replace(",", ".")))) { out.wt = normW(v); return { out, bad }; }
    if (!v || typeof v !== "object" || Array.isArray(v)) return { out, bad: ["قيمة مش مفهومة"] };
    Object.keys(v).forEach(k0 => {
      const k = k0.toLowerCase(), val = v[k0];
      if (["wt", "weight", "kg", "w"].indexOf(k) >= 0) { const n = Number(String(val).replace(",", ".")); if (isNaN(n) || n < 0) bad.push(k0); else out.wt = String(n); }
      else if (k === "reps") {
        if (typeof val === "number" && val > 0) { out.reps = String(val); out.rt = String(val); }
        else if (typeof val === "string" && /\d/.test(val)) { const s = val.replace(/\s*-\s*/g, "–").trim(); const nums = s.match(/\d+/g); out.reps = s; out.rt = nums[nums.length - 1]; }
        else bad.push(k0);
      }
      else if (k === "rt" || k === "target") { const n = parseInt(val, 10); if (n > 0) out.rt = String(n); else bad.push(k0); }
      else if (k === "sets") { const n = parseInt(val, 10); if (n >= 1 && n <= 10) out.sets = n; else bad.push(k0); }
      else if (k === "rest") { const n = parseInt(val, 10); if (n >= 15 && n <= 600) out.rest = n; else bad.push(k0); }
      else if (k === "min" || k === "incline" || k === "speed") { const n = Number(val); if (!isNaN(n) && n >= 0 && n <= 300) out[k] = n; else bad.push(k0); }
      else if (k === "note" || k === "ar") { if (typeof val === "string") out.ar = val; else bad.push(k0); }
      else if (k === "o" || k === "options") { if (Array.isArray(val) && val.length && val.every(n => !isNaN(Number(n)))) out.o = val.map(Number); else bad.push(k0); }
      else bad.push(k0);
    });
    return { out, bad };
  }
  const FIELD_AR = { wt: "الوزن", reps: "العدد", rt: "العدد الافتراضي", sets: "المجموعات", rest: "الراحة", ar: "الملاحظة", o: "أرقام الوزن", min: "المدة", incline: "الميل", speed: "السرعة" };
  function applyCoach(txt) {
    let j;
    try { j = JSON.parse(txt); } catch (e) { return { ok: false, msg: "ده مش JSON سليم: " + e.message }; }
    if (!j || typeof j !== "object" || Array.isArray(j)) return { ok: false, msg: "الـ JSON لازم يبقى object." };
    const ovr = LS.get(K.ovr, {}) || {};
    ovr.days = ovr.days || {}; ovr.meta = ovr.meta || {};
    const changes = [], problems = [];
    Object.keys(j).forEach(k => {
      const l = k.toLowerCase();
      if (l === "blockstart") { if (/^\d{4}-\d{2}-\d{2}$/.test(j[k])) { ovr.meta.blockStart = j[k]; changes.push("بداية البلوك: " + j[k]); } else problems.push("blockStart لازم يبقى YYYY-MM-DD"); }
      else if (l === "block") { const n = parseInt(j[k], 10); if (n > 0) { ovr.meta.block = n; changes.push("البلوك: " + n); } else problems.push("block"); }
      else if (l === "blockweeks") { const n = parseInt(j[k], 10); if (n > 0) { ovr.meta.blockWeeks = n; changes.push("أسابيع البلوك: " + n); } else problems.push("blockWeeks"); }
    });
    const days = j.days && typeof j.days === "object" ? j.days : j;
    Object.keys(days).forEach(dk => {
      if (META_KEYS.indexOf(dk.toLowerCase()) >= 0 && !findDayKey(dk)) return;
      const day = findDayKey(dk);
      if (!day) { problems.push("يوم مش معروف: " + dk); return; }
      const body = days[dk];
      if (!body || typeof body !== "object") { problems.push("اليوم " + dk + " لازم يبقى object"); return; }
      Object.keys(body).forEach(ek => {
        const x = findEx(day, ek);
        if (!x) { problems.push(PLAN.days[day].name + ": تمرين مش معروف \"" + ek + "\""); return; }
        const { out, bad } = parseFields(body[ek]);
        bad.forEach(b => problems.push(x.name + ": " + b));
        if (Object.keys(out).length) {
          ovr.days[day] = ovr.days[day] || {};
          ovr.days[day][x.id] = Object.assign(ovr.days[day][x.id] || {}, out);
          changes.push(PLAN.days[day].name + " › " + x.name + ": " + Object.keys(out).filter(f => f !== "rt" || !out.reps).map(f => FIELD_AR[f] + " " + (f === "ar" ? "اتغيّرت" : Array.isArray(out[f]) ? out[f].join("/") : out[f])).join("، "));
        }
      });
    });
    if (!changes.length) return { ok: false, msg: "مفيش ولا تغيير اتطبّق." + (problems.length ? "\n" + problems.join("\n") : "") };
    if (!LS.set(K.ovr, ovr)) return { ok: false, msg: "مقدرتش أحفظ (مساحة الموبايل؟)." };
    let tail = "";
    if (A && !A.touched) { A.plan = resolveDay(A.day); saveA(); }
    else if (A && !A.finished) tail = "\nالجلسة المفتوحة دلوقتي مش هتتغيّر، التغيير هيظهر من الجلسة الجاية.";
    return { ok: true, msg: "اتطبّق:\n" + changes.join("\n") + (problems.length ? "\n\nاتجاهلت:\n" + problems.join("\n") : "") + tail };
  }

  /* ================= sync with the private gym-data repo (GitHub Contents API) ================= */
  // sessions go to sessions/<date>-<day>.json; the coach's plan comes from plan/coach-plan.json
  const SK = { cfg: "gym.sync", queue: "gym.upq", planSha: "gym.planSha", planMsg: "gym.planMsg" };
  const PLAN_PATH = "plan/coach-plan.json";
  function syncCfg() { return Object.assign({ owner: "mohamedmaher98", repo: "gym-data", token: "" }, LS.get(SK.cfg, {}) || {}); }
  const syncReady = () => !!syncCfg().token;
  const getQ = () => { const q = LS.get(SK.queue, []); return Array.isArray(q) ? q : []; };
  const inQ = id => getQ().indexOf(id) >= 0;
  function b64(s) { const by = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < by.length; i++) bin += String.fromCharCode(by[i]); return btoa(bin); }
  function unb64(s) { const bin = atob(String(s).replace(/\s/g, "")); return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))); }
  function gh(method, path, body) {
    const c = syncCfg();
    const url = "https://api.github.com/repos/" + encodeURIComponent(c.owner) + "/" + encodeURIComponent(c.repo) + (path == null ? "" : "/contents/" + path);
    const h = { Authorization: "Bearer " + c.token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
    if (body) h["Content-Type"] = "application/json";
    return fetch(url, { method, headers: h, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  }
  function ghErr(st) {
    if (st === 401) return "الـ token غلط أو انتهى.";
    if (st === 403) return "الـ token ملوش صلاحية Contents read/write على الريبو.";
    if (st === 404) return "الريبو مش موجود، أو الـ token مش شايفه.";
    return "GitHub رد بـ " + st + ".";
  }

  let toastT = null;
  function toast(text, warn) {
    let el = $("toast");
    if (!el) { el = document.createElement("div"); el.id = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
    el.textContent = text; el.className = "on" + (warn ? " warn" : "");
    clearTimeout(toastT); toastT = setTimeout(() => { el.className = ""; }, 5000);
  }

  function enqueue(id) {
    const q = getQ(); if (q.indexOf(id) < 0) q.push(id); LS.set(SK.queue, q);
    flushQueue(true);
  }
  function queueUpload(rec) {
    if (!rec) return "مقدرتش أحفظ الجلسة في السجل الأول.";
    if (!syncReady()) return "حط الـ GitHub token في الإعدادات الأول. الجلسة محفوظة في السجل وتقدر ترفعها من هناك.";
    enqueue(rec.id);
    return navigator.onLine === false ? "مفيش نت دلوقتي. الجلسة في الطابور وهتترفع لوحدها أول ما النت يرجع." : "بترفع… لو النت قطع هتترفع لوحدها بعدين.";
  }
  function upLabel(r) { return r.up ? "اترفعت " + dmy(isoOf(new Date(r.up))) : inQ(r.id) ? "مستنية تترفع" : ""; }
  function sessionDoc(r) {
    return JSON.stringify({ app: "gym-log", v: 1, id: r.id, date: r.date, day: r.day, name: r.name, week: r.week, block: r.block, done: r.done, total: r.total, minutes: r.minutes, shoulder: r.shoulder || null, rows: r.rows || null, text: r.text,
      startedAt: r.startedAt ? new Date(r.startedAt).toISOString() : null, endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null,
      avgSetSec: r.avgSetSec == null ? null : r.avgSetSec, firstSetSec: r.firstSetSec == null ? null : r.firstSetSec, exTimes: r.exTimes || null, walkSec: r.walkSec == null ? null : r.walkSec, uploadedAt: new Date().toISOString() }, null, 1);
  }
  // returns {ok, path} | {ok:false, status} ; throws on network errors
  async function uploadRec(r) {
    for (let n = 1; n <= 9; n++) {
      const path = "sessions/" + r.date + "-" + r.day + (n > 1 ? "-" + n : "") + ".json";
      const g = await gh("GET", path);
      let sha;
      if (g.status === 200) {
        const j = await g.json();
        let same = false; try { same = JSON.parse(unb64(j.content)).id === r.id; } catch (e) {}
        if (!same) continue; // another session of the same day already has this name
        sha = j.sha;
      } else if (g.status !== 404) return { ok: false, status: g.status };
      const p = await gh("PUT", path, { message: "session " + r.date + " " + r.name, content: b64(sessionDoc(r)), sha });
      if (p.status === 200 || p.status === 201) return { ok: true, path };
      return { ok: false, status: p.status };
    }
    return { ok: false, status: 409 };
  }
  let flushing = false, lastSyncErr = "";
  async function flushQueue(loud) {
    if (flushing || !syncReady() || !getQ().length || navigator.onLine === false) return;
    flushing = true;
    let sent = 0;
    try {
      for (const id of getQ()) {
        const r = getHist().find(x => x.id === id);
        if (r) {
          let res;
          try { res = await uploadRec(r); } catch (e) { lastSyncErr = "مفيش نت، الجلسة مستنية."; break; }
          if (!res.ok) { lastSyncErr = ghErr(res.status); if (loud) toast("الرفع وقف: " + lastSyncErr, true); break; }
          const h = getHist(), cur = h.find(x => x.id === id);
          if (cur) { cur.up = Date.now(); cur.upPath = res.path; LS.set(K.hist, h); }
          sent++; lastSyncErr = "";
          toast("اترفعت جلسة " + r.name + " " + dmy(r.date) + " ✓");
        }
        LS.set(SK.queue, getQ().filter(x => x !== id));
      }
    } finally { flushing = false; }
    if (sent) refreshSyncViews();
  }
  function refreshSyncViews() {
    if (ROUTE === "history") route();
    else if (ROUTE === "settings") { const el = $("syncSt"); if (el) el.textContent = syncStatus(); }
  }

  let planChecking = false, lastPlanCheck = 0;
  async function checkPlan(force) {
    if (planChecking || !syncReady() || navigator.onLine === false || !PLAN) return null;
    if (!force && Date.now() - lastPlanCheck < 10 * 60 * 1000) return null;
    planChecking = true; lastPlanCheck = Date.now();
    try {
      const g = await gh("GET", PLAN_PATH);
      if (g.status === 404) return { ok: true, msg: "لسه مفيش " + PLAN_PATH + " في الريبو." };
      if (g.status !== 200) return { ok: false, msg: ghErr(g.status) };
      const j = await g.json();
      if (j.sha === LS.get(SK.planSha, "")) return { ok: true, msg: "مفيش خطة جديدة." };
      let txt; try { txt = unb64(j.content); } catch (e) { return { ok: false, msg: "مقدرتش أقرا ملف الخطة." }; }
      const r = applyCoach(txt);
      LS.set(SK.planSha, j.sha); // don't retry the same file over and over
      LS.set(SK.planMsg, { at: Date.now(), ok: r.ok, msg: r.msg });
      toast(r.ok ? "وصلت خطة جديدة ✓" : "وصلت خطة من الكوتش بس فيها مشكلة. شوف الإعدادات.", !r.ok);
      if (r.ok && ROUTE === "home") renderHome();
      return r;
    } catch (e) { return { ok: false, msg: "مفيش نت." }; }
    finally { planChecking = false; }
  }
  function syncStatus() {
    const q = getQ().length;
    return (syncReady() ? "متوصّل بـ " + syncCfg().owner + "/" + syncCfg().repo + "." : "لسه مفيش token.") +
      (q ? " فيه " + q + " جلسة مستنية تترفع." : " مفيش جلسات مستنية.") + (lastSyncErr ? " " + lastSyncErr : "");
  }

  /* ================= settings: backup ================= */
  function exportBackup() {
    const data = {};
    LS.keys().forEach(k => { if (k !== SK.cfg) data[k] = LS.raw(k); }); // the token never goes into a backup file
    const payload = { app: "gym-log", v: 1, exportedAt: new Date().toISOString(), data };
    const txt = JSON.stringify(payload, null, 1);
    if (APP) { try { APP.saveFile("gym-backup-" + todayISO() + ".json", txt); return { ok: true, msg: "اتحفظت في التنزيلات (" + getHist().length + " جلسة)." }; } catch (e) { return { ok: false, msg: "مقدرتش أحفظ الملف." }; } }
    try {
      const url = URL.createObjectURL(new Blob([txt], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url; a.download = "gym-backup-" + todayISO() + ".json";
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      return { ok: true, msg: "اتنزّل الملف gym-backup-" + todayISO() + ".json (" + getHist().length + " جلسة)." };
    } catch (e) { return { ok: false, msg: "مقدرتش أنزّل الملف: " + e.message }; }
  }
  function importBackup(txt) {
    let p;
    try { p = JSON.parse(txt); } catch (e) { return { ok: false, msg: "الملف مش JSON سليم." }; }
    if (!p || p.app !== "gym-log" || !p.data || typeof p.data !== "object") return { ok: false, msg: "ده مش ملف نسخة احتياطية من التطبيق ده." };
    const keys = Object.keys(p.data).filter(k => k.indexOf("gym.") === 0 && typeof p.data[k] === "string");
    let n = 0; try { n = (JSON.parse(p.data[K.hist] || "[]") || []).length; } catch (e) {}
    if (!confirm(`النسخة دي فيها ${n} جلسة (${p.exportedAt ? p.exportedAt.slice(0, 10) : "من غير تاريخ"}). هتمسح البيانات اللي على الموبايل دلوقتي وتحط دي مكانها. موافق؟`)) return { ok: false, msg: "اتلغى." };
    LS.keys().forEach(k => { if (k !== SK.cfg) LS.del(k); });
    let fail = 0;
    keys.filter(k => k !== SK.cfg).forEach(k => { if (!LS.setRaw(k, p.data[k])) fail++; });
    restSkip(); loadActive(); applyTheme();
    return fail ? { ok: false, msg: "اترجع جزء بس، " + fail + " مفتاح فشل." } : { ok: true, msg: "اترجعت النسخة: " + n + " جلسة." };
  }

  /* ================= settings screen ================= */
  // the colors themselves live in styles.css ([data-theme=…]); bg and go here are only for the status bar and the picker
  const THEMES = [
    { id: "gold", name: "دهبي", bg: "#0E0E0E", panel: "#181818", go: "#FFBE5C" },
    { id: "blue", name: "أزرق", bg: "#0C0E12", panel: "#161A20", go: "#7FC1FF" },
    { id: "green", name: "أخضر", bg: "#0C100D", panel: "#161C18", go: "#A9E07C" },
    { id: "purple", name: "بنفسجي", bg: "#100E14", panel: "#1B1822", go: "#C9A8FF" },
    { id: "light", name: "فاتح", bg: "#F4F3F1", panel: "#FFFFFF", go: "#F3AE45", light: true }
  ];
  const curTheme = () => { const t = LS.get(K.theme, "gold"); return THEMES.find(x => x.id === t) || THEMES[0]; };
  function applyTheme() {
    const t = curTheme(), root = document.documentElement;
    root.setAttribute("data-theme", t.id);
    root.style.colorScheme = t.light ? "light" : "dark";
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", t.bg);
    if (APP) { try { APP.bars(t.bg, !!t.light); } catch (e) {} } // older APKs have no bars(): the bar just stays dark
  }
  function themePicker() {
    const cur = curTheme().id;
    return `<div class="card"><h2>الألوان</h2><div class="themes">${THEMES.map(t => `<button type="button" data-a="theme" data-v="${t.id}" aria-pressed="${t.id === cur}"><span class="pv" style="background:${t.bg}"><i style="background:${t.panel}"><em style="background:${t.go}"></em></i></span><span>${t.name}</span></button>`).join("")}</div></div>`;
  }
  function renderSettings() {
    topSimple("الإعدادات");
    const ovrN = Object.values(((LS.get(K.ovr, {}) || {}).days) || {}).reduce((a, d) => a + Object.keys(d || {}).length, 0);
    $("view").innerHTML = themePicker() + `
<div class="card"><h2>المزامنة مع gym-data</h2>
<p class="muted">الجلسات بتترفع على ريبو private، والخطة الجديدة بتنزل منه لوحدها لما التطبيق يتفتح وفيه نت. الـ token بيتحفظ على الموبايل ده بس، ومش بيدخل في النسخة الاحتياطية.</p>
<label class="fld">صاحب الريبو<input id="sOwner" dir="ltr" autocomplete="off" spellcheck="false" value="${esc(syncCfg().owner)}"></label>
<label class="fld">اسم الريبو<input id="sRepo" dir="ltr" autocomplete="off" spellcheck="false" value="${esc(syncCfg().repo)}"></label>
<label class="fld">GitHub token (fine-grained، Contents read/write على gym-data بس)<input id="sToken" type="password" dir="ltr" autocomplete="off" spellcheck="false" placeholder="${syncReady() ? "محفوظ — اكتب واحد جديد عشان تغيّره" : "github_pat_…"}"></label>
<button type="button" class="btn" data-a="ssave">احفظ وجرّب الاتصال</button>
<button type="button" class="btn2" data-a="spull">اسحب خطة الكوتش دلوقتي</button>
<button type="button" class="btn2" data-a="sflush">ارفع الجلسات المستنية دلوقتي</button>
${ovrN ? `<button type="button" class="btn2 danger" data-a="creset">رجّع الخطة الأصلية (${ovrN} تمرين متعدّل)</button>` : ""}
${syncReady() ? `<button type="button" class="btn2 danger" data-a="sforget">امسح الـ token من الموبايل</button>` : ""}
<p class="muted" id="syncSt">${esc(syncStatus())}</p>
<pre class="code msg" id="smsg" role="status"${(LS.get(SK.planMsg, null) ? "" : " hidden")}>${(() => { const m = LS.get(SK.planMsg, null); return m ? esc("آخر خطة وصلت (" + dmy(isoOf(new Date(m.at))) + "):\n" + m.msg) : ""; })()}</pre>
</div>
<div class="card"><h2>نسخة احتياطية</h2>
<p class="muted">كل البيانات على الموبايل ده بس. صدّر نسخة كل فترة واحتفظ بيها.</p>
<button type="button" class="btn" data-a="bexp">صدّر نسخة احتياطية</button>
<button type="button" class="btn2" data-a="bimp">استورد نسخة احتياطية</button>
<input type="file" id="bfile" accept="application/json,.json" hidden>
<div class="msg" id="bmsg" role="status"></div>
</div>
<div class="card"><p class="muted" id="ver">النسخة: …</p>
<p class="credit">صور التمارين © Gym visual (gymvisual.com)، من مكتبة hasaneyldrm/exercises-dataset على GitHub</p></div>`;
    showVersion();
  }
  async function showVersion() {
    if (APP) { const el = $("ver"); if (el) { let v = "?"; try { v = APP.version(); } catch (e) {} el.textContent = "gym — النسخة " + v; } return; }
    let name = "مفيش كاش لسه";
    try { if (window.caches) { const ks = (await caches.keys()).filter(k => k.indexOf("gym-log-") === 0); if (ks.length) name = ks.join("، "); } } catch (e) {}
    const el = $("ver"); if (el) el.textContent = "الكاش: " + name;
  }
  function showMsg(el, r) { el.hidden = false; el.textContent = r.msg; el.className = el.className.replace(/\bwarn\b/, "").trim() + (r.ok ? "" : " warn"); }
  async function settingsClick(b, a) {
    if (a === "creset") {
      if (!confirm("ترجع كل الأوزان والعدات للخطة الأصلية؟")) return;
      const o = LS.get(K.ovr, {}) || {}; delete o.days; LS.set(K.ovr, o);
      if (A && !A.touched) { A.plan = resolveDay(A.day); saveA(); }
      renderSettings(); return;
    }
    if (a === "ssave") {
      const c = syncCfg(), tok = $("sToken").value.trim();
      c.owner = $("sOwner").value.trim() || c.owner; c.repo = $("sRepo").value.trim() || c.repo;
      if (tok) c.token = tok;
      LS.set(SK.cfg, c);
      if (!c.token) { showMsg($("smsg"), { ok: false, msg: "اتحفظ، بس لسه مفيش token." }); return; }
      showMsg($("smsg"), { ok: true, msg: "بجرّب…" });
      let res;
      try {
        const g = await gh("GET", null);
        if (g.status !== 200) res = { ok: false, msg: ghErr(g.status) };
        else { const j = await g.json(); res = { ok: true, msg: "تمام، شايف " + j.full_name + (j.private ? " (private)" : " — خلي بالك: الريبو ده public!") + "." }; }
      } catch (e) { res = { ok: false, msg: "مفيش نت، أو GitHub مش بيرد." }; }
      renderSettings(); showMsg($("smsg"), res);
      if (res.ok) { flushQueue(true); checkPlan(true); }
      return;
    }
    if (a === "spull") {
      if (!syncReady()) { showMsg($("smsg"), { ok: false, msg: "حط الـ token الأول." }); return; }
      showMsg($("smsg"), { ok: true, msg: "بدوّر على خطة جديدة…" });
      const r = await checkPlan(true);
      showMsg($("smsg"), r || { ok: false, msg: "فيه سحب شغال دلوقتي، جرّب كمان شوية." });
      return;
    }
    if (a === "sflush") { await flushQueue(true); const el = $("syncSt"); if (el) el.textContent = syncStatus(); return; }
    if (a === "sforget") {
      if (!confirm("تمسح الـ token من الموبايل؟ الرفع والسحب هيقفوا لحد ما تحطه تاني.")) return;
      const c = syncCfg(); c.token = ""; LS.set(SK.cfg, c); renderSettings(); return;
    }
    if (a === "bexp") { showMsg($("bmsg"), exportBackup()); return; }
    if (a === "bimp") {
      if (APP) {
        window.__onImport = txt => { window.__onImport = null; if (txt == null) return; const r = importBackup(String(txt)); renderSettings(); showMsg($("bmsg"), r); };
        APP.pickFile(); return;
      }
      $("bfile").click(); return;
    }
    if (a === "theme") {
      LS.set(K.theme, b.dataset.v); applyTheme();
      document.querySelectorAll('[data-a="theme"]').forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    }
  }

  /* ================= router & events ================= */
  function route() {
    const h = (location.hash || "#home").slice(1), parts = h.split("/"), r = parts[0] || "home", arg = parts.slice(1).join("/");
    ROUTE = r;
    const sess = r === "session";
    closeSheet();
    document.body.dataset.r = r === "history" || r === "settings" || sess ? r : "home";
    document.body.classList.toggle("has-tabs", !sess);
    $("tabs").hidden = sess;
    if (!sess) { etaOpen = false; $("eta").hidden = true; }
    document.querySelectorAll("#tabs a").forEach(a => { if (a.dataset.r === r) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    if (sess) {
      if (!A) { location.replace("#home"); return; }
      renderSession(); syncWake();
      window.scrollTo(0, 0);
      return;
    }
    syncWake();
    if (r === "history") { if (arg) renderHistDetail(decodeURIComponent(arg)); else renderHistory(); }
    else if (r === "settings") renderSettings();
    else { ROUTE = "home"; renderHome(); }
    window.scrollTo(0, 0);
  }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-a]"); if (!b) return;
    const a = b.dataset.a;
    if (a === "go") { location.hash = b.dataset.href; return; }
    if (a === "shut") { closeSheet(); return; }
    if (!PLAN) return;
    if (ROUTE === "session") { if (A) sessionClick(b, a); }
    else if (ROUTE === "home") homeClick(b, a);
    else if (ROUTE === "history") historyClick(b, a);
    else if (ROUTE === "settings") settingsClick(b, a);
  });
  document.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "bfile" && t.files && t.files[0]) {
      const fr = new FileReader();
      fr.onload = () => { const r = importBackup(String(fr.result)); renderSettings(); showMsg($("bmsg"), r); };
      fr.onerror = () => showMsg($("bmsg"), { ok: false, msg: "مقدرتش أقرا الملف." });
      fr.readAsText(t.files[0]);
    }
  });
  $("restAdd").addEventListener("click", restAdd);
  $("restSkip").addEventListener("click", restSkip);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { armBg(); return; }
    clearTimeout(bgT); clearRestNotice();
    checkIdle();
    if (A && A.restEnd) { if (!restTick) runTick(); else drawRest(); }
    tickClock();
    syncWake(); // the browser drops the wake lock when the app leaves the screen
    flushQueue(false); checkPlan(false);
  });
  window.addEventListener("online", () => { flushQueue(true); checkPlan(true); });

  // Android back button: history detail -> list, any other screen -> home, home -> close the app
  window.__back = () => {
    if (closeSheet()) return true;
    const h = location.hash || "#home";
    if (h.indexOf("#history/") === 0) { location.hash = "#history"; return true; }
    if (h !== "#home" && h !== "#" && h !== "") { location.hash = "#home"; return true; }
    return false;
  };

  /* ================= boot ================= */
  applyTheme();
  fetch("data/plan.json")
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(p => {
      PLAN = p;
      loadActive();
      checkIdle(); // the app may have been closed for hours: the clock ends at the last mark
      window.addEventListener("hashchange", route);
      route();
      if (A && A.restEnd) { if (A.restEnd > Date.now()) runTick(); else { A.freeAt = A.restEnd; A.restEnd = 0; saveA(); } }
      setInterval(tickClock, 1000);
      flushQueue(false); checkPlan(true);
      setInterval(() => { if (getQ().length) flushQueue(false); }, 60000); // the online event is not always reliable
    })
    .catch(err => {
      document.body.dataset.r = "error"; topSimple("gym");
      $("view").innerHTML = `<div class="empty">مقدرتش أحمّل خطة التمارين (${esc(err.message || err)}).<br>افتح التطبيق مرة وإنت متصل بالنت عشان يتحفظ.</div>`;
    });

  if (!APP && "serviceWorker" in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // a new version took over: reload once (all state is in localStorage, nothing is lost)
      if (!hadController || reloading) return;
      reloading = true; location.reload();
    });
    window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
  }
})();
