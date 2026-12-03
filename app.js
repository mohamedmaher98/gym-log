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
  const K = { active: "gym.active", hist: "gym.history", ovr: "gym.overrides", theme: "gym.theme" };

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const FEEL = [["light", "خفيف", "فاضلي 3 عدات أو أكتر"], ["on target", "مظبوط", "فاضلي عدتين"], ["heavy", "تقيل", "فاضلي عدة أو أقل أو التكنيك باظ"]];
  const CLOCK_CAP = 3 * 3600 * 1000;   // the session clock stops by itself after 3 hours
  const WALK_MS = 5 * 60 * 1000;       // the walk before the clock starts counts as 5 minutes

  /* ================= weight kinds: plates / dumbbells / bar ================= */
  const PLATE_IDS = ["lat", "scrow", "fp", "tp", "ohe", "pcp", "pd", "rdf", "le", "lc", "abd"]; // 1 plate = 5 kg
  const DB_IDS = ["idc", "hc", "idp", "lr"];
  const BAR_IDS = ["csr", "lp", "pc", "scr", "ht"]; // loaded with plates, counted in kg
  const DB_LADDER = [5, 7.5, 10, 12.5, 15, 17.5, 20, 25, 30, 35, 40]; // then +5 each step
  function wKind(x) {
    if (x.bw) return "bw";
    if (PLATE_IDS.indexOf(x.id) >= 0) return "plate";
    if (DB_IDS.indexOf(x.id) >= 0) return "db";
    if (BAR_IDS.indexOf(x.id) >= 0) return "bar";
    return "kg";
  }
  function stepW(x, w, dir) {
    const n = Number(w), E = 1e-9;
    if (isNaN(n)) return String(x.wt);
    if (wKind(x) === "db") {
      const top = DB_LADDER[DB_LADDER.length - 1];
      if (dir > 0) { const nx = DB_LADDER.find(v => v > n + E); return String(nx != null ? nx : Math.floor(n / 5 + E) * 5 + 5); }
      if (n > top + E) return String(Math.max(top, Math.ceil(n / 5 - E) * 5 - 5));
      const lo = DB_LADDER.filter(v => v < n - E);
      return String(lo.length ? lo[lo.length - 1] : n);
    }
    if (dir > 0) return String(Math.floor(n / 5 + E) * 5 + 5);
    const min = wKind(x) === "plate" ? 5 : 0;
    return String(Math.max(min, Math.ceil(n / 5 - E) * 5 - 5));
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
  const reduceMotion = () => { try { return matchMedia("(prefers-reduced-motion:reduce)").matches; } catch (e) { return false; } };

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
      if (x.type === "step") return;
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
  // The day in the rotation comes from the last finished session, not from the calendar.
  function nextDay() {
    const r = PLAN.rotation, h = sortedHist();
    const firstTrain = r.find(k => k !== "rest");
    if (!h.length) return { key: firstTrain };
    const last = h[h.length - 1];
    let i = r.indexOf(last.day);
    if (i < 0) return { key: firstTrain, last };
    let k = r[(i + 1) % r.length];
    if (k === "rest") {
      const gap = dayDiff(last.date, todayISO());
      if (gap >= 2) k = r[(r.indexOf("rest") + 1) % r.length]; // the rest day already passed
      else return { key: "rest", after: r[(r.indexOf("rest") + 1) % r.length], tomorrow: gap <= 0, last };
    }
    return { key: k, last };
  }

  /* ================= active session ================= */
  function loadActive() {
    A = LS.get(K.active, null);
    if (!A || typeof A !== "object" || !A.plan || !A.st || !PLAN.days[A.day]) A = null;
  }
  const saveA = () => { if (A) LS.set(K.active, A); };
  function newActive(key) {
    return { v: 1, day: key, plan: resolveDay(key), st: { open: "run" }, start: null, end: null, d0: null, touched: false, finished: false, hid: null, restEnd: 0 };
  }
  // called on every real mark (not on opening/closing rows)
  function touch() {
    if (!A.d0) A.d0 = todayISO();
    if (!A.start) A.start = Date.now();
    A.touched = true;
    A.end = null;
    A.finished = false;
  }
  const exList = () => A.plan.items.filter(x => x.type !== "step");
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
  function stopClock() { if (A.start && !A.end) A.end = Math.min(Date.now(), A.start + CLOCK_CAP); }

  function buildText() {
    const d = A.d0 || todayISO(), wi = weekInfo(d);
    let t = `${dmy(d)} — ${A.plan.name} — Week ${wi.week} | Block ${wi.block}\nWarm-up jog: ${A.st.step_run ? "done" : "not marked"}\n\n| Exercise | Set | Weight (kg) | Reps | Felt |\n|---|---|---|---|---|\n`;
    exList().forEach(x => {
      for (let i = 0; i < x.sets; i++) {
        const s = A.st[sk(x.id, i)];
        const p = s ? plateCount(x, s.w) : null;
        t += `| ${x.name} | ${i + 1} | ${s && s.f && s.w !== "" ? (x.bw ? "BW" : s.w + (p != null ? ` (${p} plate${p === 1 ? "" : "s"})` : "")) : "MISSING"} | ${s && s.f ? s.r : "MISSING"} | ${s && s.f ? s.f : "MISSING"} |\n`;
      }
    });
    t += `\nStretches: ${A.st.step_str ? "done" : "not marked"}\nShoulder pain today: ${A.st.shoulder || "—"}\nSession time: ${sessionMinutes()} min`;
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
    const rec = { id: A.hid || ("s" + Date.now()), day: A.day, name: A.plan.name, date: A.d0, week: wi.week, block: wi.block, done: doneAll(), total: totalSets(), minutes: sessionMinutes(), shoulder: A.st.shoulder || null, rows, text: buildText(), finishedAt: Date.now() };
    const old = getHist().find(r => r.id === rec.id);
    A.hid = rec.id;
    const ok = upsertHist(rec);
    saveA();
    if (ok && old && (old.up || inQ(rec.id))) enqueue(rec.id); // changed after upload: send the new version
    return ok ? rec : null;
  }

  /* ================= header ================= */
  function topSimple(title) {
    $("topRow").innerHTML = `<div class="ttl"><h1>${esc(title)}</h1></div>`;
  }
  function topBack(title, href) {
    $("topRow").innerHTML = `<div class="ttl"><button type="button" class="back" data-a="go" data-href="${esc(href)}" aria-label="رجوع">→</button><h1>${esc(title)}</h1></div>`;
  }
  function topSession() {
    const wi = weekInfo(A.d0 || todayISO());
    $("topRow").innerHTML = `<div class="ttl"><button type="button" class="back" data-a="go" data-href="#home" aria-label="الرئيسية">→</button><h1>${esc(A.plan.name)} — الأسبوع ${wi.week}</h1></div><div class="meta"><button type="button" class="clock idle" id="clock" data-a="clock" aria-label="ساعة الجلسة">▶ 0:00</button><span class="cnt" id="cnt">0/${totalSets()}</span></div>`;
    tickClock();
  }
  function capClock() {
    stopClock();
    const first = !A.capped; A.capped = true; saveA();
    if (first) setTimeout(() => alert("ساعة الجلسة وقفت لوحدها عند 3 ساعات. شكلك نسيت تنسخ الجلسة أو تعلّم آخر مجموعة."), 0);
  }
  function tickClock() {
    if (A && A.start && !A.end && Date.now() - A.start > CLOCK_CAP) capClock();
    const c = $("clock");
    if (!c || !A) return;
    if (!A.start) { c.textContent = "▶ 0:00"; c.className = "clock idle"; return; }
    c.textContent = fmtClock((A.end || Date.now()) - A.start);
    c.className = "clock" + (A.end ? " stopped" : "");
  }

  /* ================= session screen (logic from the reference) ================= */
  function setHTML(x, i) {
    const s = getSet(x, i), ok = isOk(s);
    let w = "";
    if (!x.bw) {
      const sug = String(s.w) === String(x.wt);
      w = `<div class="wst"><button type="button" data-a="wd" data-v="-1" aria-label="نقّص الوزن">−</button><button type="button" class="wv${sug ? " sug" : ""}" data-a="wtype" aria-label="اكتب الوزن بإيدك"><b>${esc(wShow(x, s.w))}</b>${sug ? "" : `<small>المقترح: ${esc(wShow(x, x.wt))}</small>`}</button><button type="button" data-a="wd" data-v="1" aria-label="زوّد الوزن">+</button></div>`;
    }
    const f = FEEL.map(([v, t, h]) => `<button type="button" data-a="f" data-v="${v}" aria-pressed="${s.f === v}">${t}<small>${h}</small></button>`).join("");
    return `<div class="set${ok ? " ok" : ""}" data-ex="${x.id}" data-i="${i}"><div class="sl"><span>مجموعة ${i + 1}</span>${ok ? "<em>✓</em>" : ""}</div>${w}<div class="rf"><div class="rp"><button type="button" data-a="r" data-v="1" aria-label="زوّد عدة">+</button><span>${s.r}</span><button type="button" data-a="r" data-v="-1" aria-label="نقّص عدة">−</button></div><div class="fl">${f}</div></div></div>`;
  }
  function exHTML(x) {
    const n = doneCount(x), tg = x.tg || [], open = A.st.open === x.id;
    const dots = Array.from({ length: x.sets }, (_, i) => `<span class="${i < n ? "on" : ""}"></span>`).join("");
    let sets = ""; for (let i = 0; i < x.sets; i++) sets += setHTML(x, i);
    return `<section class="ex${n === x.sets ? " done" : ""}${open ? " open" : ""}" id="ex-${x.id}">
<button type="button" class="head" data-a="toggle" data-id="${x.id}" aria-expanded="${open}"><span class="nm"><b>${esc(x.name)}</b><small>${esc(wLabel(x))} × ${esc(x.reps)} × ${x.sets}</small></span><span class="dots">${dots}</span><span class="chev">▾</span></button>
<div class="body"><p class="why">${esc(x.ar)}</p>
<div class="media">${x.gif ? `<img src="gifs/${esc(x.gif)}.gif" alt="${esc(x.name)}" data-a="zoom">` : ""}<details><summary>طريقة الأداء</summary><ol>${(x.steps || []).map(s => `<li>${esc(s)}</li>`).join("")}</ol>${x.tempo ? `<p><b>السرعة:</b> ${esc(x.tempo)}</p>` : ""}${x.mistake ? `<p><b>غلطة شائعة:</b> ${esc(x.mistake)}</p>` : ""}${tg.length ? `<p><b>العضلة:</b> ${esc(tg[0])}. <b>المفروض تحس بيه:</b> ${esc(tg[2])}</p>` : ""}</details></div>
${sets}</div></section>`;
  }
  function stepHTML(x) {
    const on = !!A.st["step_" + x.id], open = A.st.open === x.id;
    const items = x.items ? `<div class="gl">${x.items.map(it => `<figure>${it[3] ? `<img src="gifs/${esc(it[3])}.gif" alt="${esc(it[0])}">` : ""}<figcaption><b>${esc(it[1])}</b><span>${esc(it[2])}</span></figcaption></figure>`).join("")}</div>` : "";
    return `<section class="ex step${on ? " done" : ""}${open ? " open" : ""}" id="ex-${x.id}">
<button type="button" class="head" data-a="toggle" data-id="${x.id}" aria-expanded="${open}"><span class="nm"><b>${esc(x.name)}</b><small>${on ? "خلصت" : "دوس عشان تفتح"}</small></span><span class="dots"><span class="${on ? "on" : ""}"></span></span><span class="chev">▾</span></button>
<div class="body"><p class="why">${esc(x.ar)}</p>${items}<label class="tick"><input type="checkbox" data-a="step" data-id="${x.id}" ${on ? "checked" : ""}> خلصت ${esc(x.name)}</label></div></section>`;
  }
  const itemHTML = x => x.type === "step" ? stepHTML(x) : exHTML(x);
  function progress() {
    const n = doneAll(), T = totalSets();
    const c = $("cnt"); if (c) c.textContent = n + "/" + T;
    $("bar").style.width = (T ? 100 * n / T : 0) + "%";
  }
  function renderShoulder() {
    document.querySelectorAll("#shoulder button").forEach(b => b.setAttribute("aria-pressed", String(A.st.shoulder === b.dataset.v)));
  }
  function renderSession() {
    topSession();
    $("view").innerHTML = `<div id="list">${A.plan.items.map(itemHTML).join("")}</div>
<section class="ex open static">
<b>الكتف وجعك النهارده؟</b>
<div class="sh" id="shoulder"><button type="button" data-a="sh" data-v="no" aria-pressed="false">لأ</button><button type="button" data-a="sh" data-v="yes" aria-pressed="false">أيوه</button></div>
</section>
<button type="button" class="copy" id="copy" data-a="finish">خلّصت — انسخ الجلسة</button>
<textarea id="out" readonly aria-label="نص الجلسة"></textarea>
<div id="msg" role="status"></div>
<button type="button" class="btn2 up" data-a="upload">☁ ارفع الجلسة</button>
<div class="msg" id="umsg" role="status"></div>
<button type="button" class="reset" data-a="reset">امسح كل اللي سجّلته</button>
<p class="credit">صور التمارين © Gym visual (gymvisual.com)، من مكتبة hasaneyldrm/exercises-dataset على GitHub</p>`;
    renderShoulder();
    progress();
  }
  function rerenderEx(id) {
    const x = A.plan.items.find(e => e.id === id), el = $("ex-" + id);
    if (x && el) el.outerHTML = itemHTML(x);
    progress();
  }
  function scrollToEx(id, smooth) {
    const el = $("ex-" + id);
    if (!el) return;
    // the sticky header grows when the rest timer shows, so measure it instead of a fixed scroll-padding
    const head = document.querySelector(".top").getBoundingClientRect().bottom;
    const y = el.getBoundingClientRect().top + window.scrollY - head - 8;
    window.scrollTo({ top: Math.max(0, y), behavior: smooth && !reduceMotion() ? "smooth" : "auto" });
  }
  function openNext(id) {
    const items = A.plan.items, i = items.findIndex(e => e.id === id), nx = items[i + 1];
    if (!nx) { rerenderEx(id); return; }
    A.st.open = nx.id; saveA();
    rerenderEx(id); rerenderEx(nx.id);
    scrollToEx(nx.id, true);
  }
  // a weight change flows to the later sets that are not marked yet (the weight never changes by itself)
  function propagateW(x, i) {
    const w = A.st[sk(x.id, i)].w;
    for (let j = i + 1; j < x.sets; j++) { const s = A.st[sk(x.id, j)]; if (s && s.f) break; if (s) s.w = w; }
  }

  async function copyText(text, out, msg, okMsg) {
    out.value = text; out.style.display = "block";
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {
      try { out.focus(); out.select(); ok = document.execCommand("copy"); } catch (e2) { ok = false; }
    }
    if (ok) { msg.className = msg.className.replace(/\bwarn\b/, "").trim(); msg.textContent = okMsg; }
    else { out.select(); msg.className = (msg.className + " warn").trim(); msg.textContent = "النسخ التلقائي مش شغال. علّم على النص اللي تحت وانسخه بإيدك."; }
  }
  function finishSession() {
    if (!A.touched && doneAll() === 0 && !confirm("مفيش ولا حاجة متعلّمة. تحفظ الجلسة فاضية في السجل؟")) return;
    const rec = commitActive();
    tickClock(); syncWake();
    const miss = totalSets() - doneAll();
    const msg = $("msg");
    if (!rec) { msg.className = "warn"; msg.textContent = "مقدرتش أحفظ في السجل (مساحة الموبايل؟). انسخ النص ده واحتفظ بيه."; }
    copyText(buildText(), $("out"), msg, (miss ? `اتنسخت واتحفظت في السجل، بس فيه ${miss} مجموعة ناقصة.` : "اتنسخت واتحفظت في السجل. ابعتها للكوتش."));
  }

  function sessionClick(b, a) {
    unlockAudio();
    if (a === "clock") { if (!A.start) { A.start = Date.now(); A.end = null; saveA(); } tickClock(); return; }
    if (a === "toggle") {
      const id = b.dataset.id, old = A.st.open;
      A.st.open = old === id ? null : id; saveA();
      if (old && old !== id) rerenderEx(old);
      rerenderEx(id);
      if (A.st.open === id) scrollToEx(id, false);
      return;
    }
    if (a === "zoom") { b.classList.toggle("big"); b.parentElement.classList.toggle("zoom"); return; }
    if (a === "sh") { A.st.shoulder = b.dataset.v; touch(); saveA(); renderShoulder(); tickClock(); return; }
    if (a === "finish") { finishSession(); return; }
    if (a === "upload") {
      if (!A.touched && doneAll() === 0) { $("umsg").textContent = "مفيش حاجة متسجّلة لسه."; return; }
      const rec = (A.finished && A.hid && getHist().some(r => r.id === A.hid)) ? getHist().find(r => r.id === A.hid) : commitActive();
      tickClock(); syncWake();
      $("umsg").textContent = queueUpload(rec);
      return;
    }
    if (a === "reset") {
      if (!confirm("تمسح كل اللي سجّلته في الجلسة دي؟ (السجل نفسه مش هيتمسح)")) return;
      restSkip();
      A = newActive(A.day); saveA(); renderSession(); syncWake(); return;
    }
    const row = b.closest(".set"); if (!row) return;
    const id = row.dataset.ex, i = +row.dataset.i, x = exList().find(e => e.id === id);
    if (!x) return;
    const s = getSet(x, i);
    if (a === "wd") { s.w = stepW(x, s.w === "" ? x.wt : s.w, +b.dataset.v); propagateW(x, i); }
    else if (a === "wtype") {
      const v = prompt("الوزن بالكيلو" + (wKind(x) === "plate" ? " (البلطة = 5 كجم)" : ""), s.w);
      if (v == null) return;
      const n = Number(String(v).trim().replace(",", "."));
      if (String(v).trim() === "" || isNaN(n) || n < 0) { alert("اكتب رقم بالكيلو."); return; }
      s.w = String(n); propagateW(x, i);
    }
    else if (a === "r") { s.r = Math.max(0, s.r + (+b.dataset.v)); }
    else if (a === "f") {
      s.f = s.f === b.dataset.v ? null : b.dataset.v;
      if (s.f && i + 1 < x.sets) { const n = sk(id, i + 1); if (!A.st[n] || A.st[n].f == null) A.st[n] = { w: s.w, r: +x.rt, f: null }; }
    } else return;
    touch();
    const allDone = a === "f" && doneAll() === totalSets();
    if (allDone) stopClock();   // last set marked: the session is over
    saveA(); tickClock();
    if (a === "f" && isOk(s) && !allDone) startRest(x.rest);
    if (a === "f" && doneCount(x) === x.sets) openNext(id); else rerenderEx(id);
  }
  function sessionChange(t) {
    if (t.dataset.a === "wi") {
      const row = t.closest(".set"), x = exList().find(q => q.id === row.dataset.ex), i = +row.dataset.i;
      const v = t.value.trim().replace(",", ".");
      getSet(x, i).w = v; propagateW(x, i); touch(); saveA(); rerenderEx(x.id); tickClock();
    }
    if (t.dataset.a === "step") {
      A.st["step_" + t.dataset.id] = t.checked;
      // "done walking": the clock starts at 5:00 so the walk is counted
      if (t.dataset.id === "run" && t.checked && !A.start) A.start = Date.now() - WALK_MS;
      touch(); saveA(); tickClock();
      if (t.dataset.id === "run" && t.checked) { askNotify(); syncWake(); }
      if (t.checked) openNext(t.dataset.id); else rerenderEx(t.dataset.id);
    }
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
    try { navigator.vibrate && navigator.vibrate([400, 150, 400, 150, 400, 600, 400, 150, 400, 150, 400]); } catch (e) {}
  }
  function stopTick() { clearInterval(restTick); restTick = null; }
  function drawRest() {
    const el = $("rest");
    if (!A || !A.restEnd) { if (!el.classList.contains("end")) el.classList.remove("on"); return; }
    const left = (A.restEnd - Date.now()) / 1000;
    if (left <= 0) {
      stopTick();
      const late = -left;
      A.restEnd = 0; saveA();
      if (late < 60) { ring(); notifyRestEnd(); } else cancelBeeps();
      el.classList.add("on", "end");
      $("restL").textContent = "خلصت الراحة"; $("restT").textContent = "يلا المجموعة الجاية";
      clearTimeout(hideT); hideT = setTimeout(() => { if (!restTick) el.classList.remove("on", "end"); }, 8000);
      return;
    }
    el.classList.add("on"); el.classList.remove("end");
    $("restL").textContent = "راحة"; $("restT").textContent = fmtRest(left);
  }
  function runTick() { stopTick(); restTick = setInterval(drawRest, 250); drawRest(); }
  function startRest(sec) {
    unlockAudio();
    askNotify();
    A.restEnd = Date.now() + sec * 1000; saveA();
    clearTimeout(hideT);
    scheduleBeeps(sec);
    runTick();
  }
  function restAdd() {
    if (!A) return;
    unlockAudio();
    if (A.restEnd && A.restEnd > Date.now()) { A.restEnd += 30000; saveA(); scheduleBeeps((A.restEnd - Date.now()) / 1000); drawRest(); }
    else startRest(30);
  }
  function restSkip() {
    stopTick(); cancelBeeps(); clearTimeout(hideT); clearTimeout(bgT);
    if (A) { A.restEnd = 0; saveA(); }
    $("rest").classList.remove("on", "end");
  }

  /* ================= screen wake lock ================= */
  let wl = null;
  async function wakeOn() {
    try {
      if ("wakeLock" in navigator && !wl && document.visibilityState === "visible") {
        wl = await navigator.wakeLock.request("screen");
        wl.addEventListener("release", () => { wl = null; });
      }
    } catch (e) { wl = null; }
  }
  function wakeOff() { try { if (wl) wl.release(); } catch (e) {} wl = null; }
  // the screen stays on from "done walking" until the session is copied (on any screen of the app)
  const wantWake = () => !!(A && A.st && A.st.step_run && !A.finished);
  function syncWake() { if (wantWake()) wakeOn(); else wakeOff(); }

  /* ================= rest-end notification (when the app is not on screen) ================= */
  function askNotify() {
    try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch (e) {}
  }
  function notifyRestEnd() {
    try {
      if (!document.hidden || !("Notification" in window) || Notification.permission !== "granted" || !navigator.serviceWorker) return;
      navigator.serviceWorker.ready.then(r => r.showNotification("خلصت الراحة", {
        body: "يلا المجموعة الجاية", tag: "rest", renotify: true, requireInteraction: true, silent: false,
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
  let showPick = false;
  function renderHome() {
    topSimple("سجل الجيم");
    const nx = nextDay(), today = todayISO(), wi = weekInfo(today);
    const open = A && A.touched && !A.finished;
    let html = "";
    if (open) {
      html += `<div class="card"><h2>فيه جلسة لسه مفتوحة</h2><p class="muted" dir="rtl">${esc(A.plan.name)} — ${doneAll()}/${totalSets()} مجموعة${A.d0 ? " — " + dmy(A.d0) : ""}</p><button type="button" class="btn" data-a="resume">كمّل الجلسة</button></div>`;
    }
    const lastToday = nx.last && nx.last.date === today;
    if (nx.key === "rest") {
      const an = PLAN.days[nx.after] ? PLAN.days[nx.after].name : "";
      html += `<div class="card today"><div class="lbl">${nx.tomorrow ? "بكرة" : "النهارده"}</div><div class="big">راحة</div><div class="sub">${nx.tomorrow ? "خلّصت " + esc(nx.last.name) + " النهارده." : "بعد " + esc(nx.last.name) + "."} بعد الراحة: <span dir="ltr">${esc(an)}</span></div><div class="sub">الأسبوع ${wi.week} | Block ${wi.block}</div>
      <button type="button" class="btn2" data-a="pick">عايز أتمرن برضه — اختار يوم</button></div>`;
    } else {
      const d = PLAN.days[nx.key], r = resolveDay(nx.key);
      const exN = r.items.filter(x => x.type !== "step");
      const sets = exN.reduce((a, x) => a + x.sets, 0);
      html += `<div class="card today"><div class="lbl">${lastToday ? "خلّصت " + esc(nx.last.name) + " النهارده. الجلسة الجاية:" : "النهارده عليه الدور"}</div><div class="big">${esc(d.name)}</div><div class="sub">${esc(d.ar)}</div><div class="sub">${exN.length} تمارين · ${sets} مجموعة · الأسبوع ${wi.week} | Block ${wi.block}</div>
      ${open && A.day === nx.key ? "" : `<button type="button" class="btn" data-a="start" data-d="${nx.key}">ابدأ جلسة ${esc(d.name)}</button>`}
      <button type="button" class="btn2" data-a="pick">اختار يوم تاني</button></div>`;
    }
    const keys = PLAN.rotation.filter(k => k !== "rest");
    html += `<div class="card" id="pickCard"${showPick ? "" : " hidden"}><h2>اختار اليوم بإيدك</h2><p class="muted">اللفة هتكمّل من اليوم اللي هتختاره.</p><div class="pick">${keys.map(k => `<button type="button" data-a="start" data-d="${k}" class="${k === nx.key ? "next" : ""}">${esc(PLAN.days[k].name)}</button>`).join("")}</div></div>`;
    const h = sortedHist();
    if (h.length) {
      const l = h[h.length - 1];
      html += `<div class="card"><h2>آخر جلسة</h2><p><b dir="ltr">${esc(l.name)}</b> — ${dmy(l.date)} — ${l.done}/${l.total} مجموعة — ${l.minutes} دقيقة</p><a class="btn2" href="#history/${esc(l.id)}">افتحها</a></div>`;
    }
    $("view").innerHTML = html;
  }
  function startDay(key) {
    if (A && A.touched && !A.finished) {
      if (A.day === key) { location.hash = "#session"; return; }
      if (!confirm(`جلسة ${A.plan.name} لسه مفتوحة. هتتحفظ في السجل زي ما هي، وتبدأ ${PLAN.days[key].name}. موافق؟`)) return;
      commitActive();
    }
    restSkip();
    A = newActive(key); saveA();
    showPick = false;
    location.hash = "#session";
  }
  function homeClick(b, a) {
    if (a === "resume") { location.hash = "#session"; return; }
    if (a === "start") { startDay(b.dataset.d); return; }
    if (a === "pick") { showPick = !showPick; const c = $("pickCard"); if (c) { c.hidden = !showPick; if (showPick) c.scrollIntoView({ block: "nearest" }); } }
  }

  /* ================= history ================= */
  function renderHistory() {
    topSimple("السجل");
    const h = sortedHist().reverse();
    if (!h.length) { $("view").innerHTML = `<div class="empty">لسه مفيش جلسات خلصت.<br>لما تدوس "خلّصت — انسخ الجلسة" هتظهر هنا.</div>`; return; }
    $("view").innerHTML = h.map(r => `<button type="button" class="hl" data-a="hopen" data-id="${esc(r.id)}"><div class="r1"><b>${esc(r.name)}</b><span class="muted">${dmy(r.date)}</span></div><div class="r1"><span class="muted">الأسبوع ${r.week} | Block ${r.block} · ${r.minutes} دقيقة</span><span class="${r.done === r.total ? "ok" : "part"}">${r.done}/${r.total}</span></div>${upLabel(r) ? `<div class="r1"><span class="muted">${upLabel(r)}</span></div>` : ""}</button>`).join("");
  }
  function renderHistDetail(id) {
    const r = getHist().find(x => x.id === id);
    if (!r) { location.replace("#history"); return; }
    topBack(r.name + " — " + dmy(r.date), "#history");
    $("view").innerHTML = `<div class="card"><p class="muted">الأسبوع ${r.week} | Block ${r.block} · ${r.done}/${r.total} مجموعة · ${r.minutes} دقيقة</p>
<textarea class="code out-static" id="hout" readonly aria-label="نص الجلسة">${esc(r.text)}</textarea>
<button type="button" class="btn" data-a="hcopy" data-id="${esc(r.id)}">انسخ النص</button>
<div class="msg" id="hmsg" role="status"></div>
<button type="button" class="btn2" data-a="hup" data-id="${esc(r.id)}">☁ ${r.up ? "ارفعها تاني" : "ارفع الجلسة"}</button>
<div class="msg" id="humsg" role="status">${upLabel(r)}${r.upPath ? ` <span dir="ltr">(${esc(r.upPath)})</span>` : ""}</div>
<button type="button" class="btn2 danger" data-a="hdel" data-id="${esc(r.id)}">امسح الجلسة دي من السجل</button></div>`;
  }
  function historyClick(b, a) {
    if (a === "hopen") { location.hash = "#history/" + b.dataset.id; return; }
    const r = getHist().find(x => x.id === b.dataset.id);
    if (!r) return;
    if (a === "hcopy") { copyText(r.text, $("hout"), $("hmsg"), "اتنسخت."); return; }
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
      else if (k === "note" || k === "ar") { if (typeof val === "string") out.ar = val; else bad.push(k0); }
      else if (k === "o" || k === "options") { if (Array.isArray(val) && val.length && val.every(n => !isNaN(Number(n)))) out.o = val.map(Number); else bad.push(k0); }
      else bad.push(k0);
    });
    return { out, bad };
  }
  const FIELD_AR = { wt: "الوزن", reps: "العدد", rt: "العدد الافتراضي", sets: "المجموعات", rest: "الراحة", ar: "الملاحظة", o: "أرقام الوزن" };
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
  function upLabel(r) { return r.up ? "☁ اترفعت " + dmy(isoOf(new Date(r.up))) : inQ(r.id) ? "⏳ مستنية تترفع" : ""; }
  function sessionDoc(r) {
    return JSON.stringify({ app: "gym-log", v: 1, id: r.id, date: r.date, day: r.day, name: r.name, week: r.week, block: r.block, done: r.done, total: r.total, minutes: r.minutes, shoulder: r.shoulder || null, rows: r.rows || null, text: r.text, uploadedAt: new Date().toISOString() }, null, 1);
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
  function applyTheme() {
    const t = LS.get(K.theme, "auto");
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
    else document.documentElement.removeAttribute("data-theme");
  }
  function idsTable() {
    return Object.keys(PLAN.days).map(k => {
      const d = resolveDay(k);
      return `<p><b dir="ltr">${esc(d.name)}</b> <span class="muted" dir="ltr">("${k}")</span></p><table class="ids"><tr><th>id</th><th>name</th><th>kg</th><th>reps</th><th>sets</th></tr>${d.items.filter(x => x.type !== "step").map(x => `<tr><td>${esc(x.id)}</td><td>${esc(x.name)}</td><td>${esc(x.bw ? "-" : x.wt)}</td><td>${esc(x.reps)}</td><td>${x.sets}</td></tr>`).join("")}</table>`;
    }).join("");
  }
  const COACH_EXAMPLE = '{\n  "pull": {\n    "csr": { "wt": 40 },\n    "Seated Cable Row": { "wt": 65, "reps": "10-12" }\n  },\n  "push": {\n    "pcp": 50,\n    "lr": { "wt": 6, "note": "..." }\n  }\n}';
  function renderSettings() {
    topSimple("الإعدادات");
    const theme = LS.get(K.theme, "auto");
    const ovrN = Object.values(((LS.get(K.ovr, {}) || {}).days) || {}).reduce((a, d) => a + Object.keys(d || {}).length, 0);
    $("view").innerHTML = `
<div class="card"><h2>خطة الكوتش</h2>
<p class="muted">الصق الـ JSON اللي بيبعته الكوتش، وهو يحدّث الأوزان المقترحة والعدات. ${ovrN ? "متعدّل دلوقتي: " + ovrN + " تمرين." : "لسه شغال بالخطة الأصلية."}</p>
<button type="button" class="btn" data-a="cpaste">لصق خطة الكوتش</button>
<textarea class="code" id="coachIn" placeholder='{"pull":{"csr":{"wt":40}}}' aria-label="JSON خطة الكوتش" spellcheck="false"></textarea>
<button type="button" class="btn2" data-a="capply">طبّق اللي في الخانة</button>
<pre class="code msg" id="cmsg" role="status" hidden></pre>
<details><summary>شكل الـ JSON وأكواد التمارين</summary>
<p>المفتاح الأول اسم اليوم (push / legs / pull)، وجواه كود التمرين أو اسمه بالإنجليزي. الحقول: <span dir="ltr">wt</span> الوزن، <span dir="ltr">reps</span> العدد (رقم أو مدى زي 10-12)، <span dir="ltr">sets</span>، <span dir="ltr">rest</span> بالثواني و<span dir="ltr">note</span> الملاحظة. الوزن دايماً بالكيلو، والتطبيق بيحوّله لبلطات لوحده. ولو حطيت رقم بس يبقى الوزن. وممكن كمان <span dir="ltr">blockStart</span> و <span dir="ltr">block</span> فوق خالص لبلوك جديد.</p>
<pre class="code">${esc(COACH_EXAMPLE)}</pre>${idsTable()}</details>
${ovrN ? `<button type="button" class="btn2 danger" data-a="creset">رجّع الخطة الأصلية</button>` : ""}
</div>
<div class="card"><h2>المزامنة مع gym-data</h2>
<p class="muted">الجلسات بتترفع على ريبو private، والخطة الجديدة بتنزل منه لوحدها لما التطبيق يتفتح وفيه نت. الـ token بيتحفظ على الموبايل ده بس، ومش بيدخل في النسخة الاحتياطية.</p>
<label class="fld">صاحب الريبو<input id="sOwner" dir="ltr" autocomplete="off" spellcheck="false" value="${esc(syncCfg().owner)}"></label>
<label class="fld">اسم الريبو<input id="sRepo" dir="ltr" autocomplete="off" spellcheck="false" value="${esc(syncCfg().repo)}"></label>
<label class="fld">GitHub token (fine-grained، Contents read/write على gym-data بس)<input id="sToken" type="password" dir="ltr" autocomplete="off" spellcheck="false" placeholder="${syncReady() ? "محفوظ — اكتب واحد جديد عشان تغيّره" : "github_pat_…"}"></label>
<button type="button" class="btn" data-a="ssave">احفظ وجرّب الاتصال</button>
<button type="button" class="btn2" data-a="spull">اسحب خطة الكوتش دلوقتي</button>
<button type="button" class="btn2" data-a="sflush">ارفع الجلسات المستنية دلوقتي</button>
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
<div class="card"><h2>الشكل</h2>
<div class="seg">${[["auto", "تلقائي"], ["light", "فاتح"], ["dark", "غامق"]].map(([v, t]) => `<button type="button" data-a="theme" data-v="${v}" aria-pressed="${theme === v}">${t}</button>`).join("")}</div>
</div>
<div class="card"><p class="muted" id="ver">النسخة: …</p>
<p class="credit">صور التمارين © Gym visual (gymvisual.com)، من مكتبة hasaneyldrm/exercises-dataset على GitHub</p></div>`;
    showVersion();
  }
  async function showVersion() {
    let name = "مفيش كاش لسه";
    try { if (window.caches) { const ks = (await caches.keys()).filter(k => k.indexOf("gym-log-") === 0); if (ks.length) name = ks.join("، "); } } catch (e) {}
    const el = $("ver"); if (el) el.textContent = "الكاش: " + name;
  }
  function showMsg(el, r) { el.hidden = false; el.textContent = r.msg; el.className = el.className.replace(/\bwarn\b/, "").trim() + (r.ok ? "" : " warn"); }
  async function settingsClick(b, a) {
    if (a === "cpaste") {
      const ta = $("coachIn");
      let txt = "";
      try { txt = await navigator.clipboard.readText(); } catch (e) { txt = ""; }
      if (txt && txt.trim()) { ta.value = txt; showMsg($("cmsg"), applyCoach(txt)); }
      else { ta.focus(); showMsg($("cmsg"), { ok: false, msg: "مقدرتش أقرا الحافظة. الصق الـ JSON في الخانة بإيدك ودوس \"طبّق\"." }); }
      return;
    }
    if (a === "capply") { showMsg($("cmsg"), applyCoach($("coachIn").value)); return; }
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
    if (a === "bimp") { $("bfile").click(); return; }
    if (a === "theme") { LS.set(K.theme, b.dataset.v); applyTheme(); renderSettings(); }
  }

  /* ================= router & events ================= */
  function route() {
    const h = (location.hash || "#home").slice(1), parts = h.split("/"), r = parts[0] || "home", arg = parts.slice(1).join("/");
    ROUTE = r;
    const sess = r === "session";
    document.body.classList.toggle("has-tabs", !sess);
    $("tabs").hidden = sess;
    $("barWrap").hidden = !sess;
    document.querySelectorAll("#tabs a").forEach(a => { if (a.dataset.r === r) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    if (sess) {
      if (!A) { location.replace("#home"); return; }
      renderSession(); syncWake();
      const op = A.st.open;
      if (op && op !== "run") setTimeout(() => scrollToEx(op, false), 0); else window.scrollTo(0, 0);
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
    if (!PLAN) return;
    if (ROUTE === "session") { if (A) sessionClick(b, a); }
    else if (ROUTE === "home") homeClick(b, a);
    else if (ROUTE === "history") historyClick(b, a);
    else if (ROUTE === "settings") settingsClick(b, a);
  });
  document.addEventListener("change", e => {
    const t = e.target;
    if (ROUTE === "session" && A && t.dataset) sessionChange(t);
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
    if (A && A.restEnd) { if (!restTick) runTick(); else drawRest(); }
    tickClock();
    syncWake(); // the browser drops the wake lock when the app leaves the screen
    flushQueue(false); checkPlan(false);
  });
  window.addEventListener("online", () => { flushQueue(true); checkPlan(true); });

  /* ================= boot ================= */
  applyTheme();
  fetch("data/plan.json")
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(p => {
      PLAN = p;
      loadActive();
      window.addEventListener("hashchange", route);
      route();
      if (A && A.restEnd) { if (A.restEnd > Date.now()) runTick(); else { A.restEnd = 0; saveA(); } }
      setInterval(tickClock, 1000);
      flushQueue(false); checkPlan(true);
      setInterval(() => { if (getQ().length) flushQueue(false); }, 60000); // the online event is not always reliable
    })
    .catch(err => {
      topSimple("سجل الجيم");
      $("view").innerHTML = `<div class="empty">مقدرتش أحمّل خطة التمارين (${esc(err.message || err)}).<br>افتح التطبيق مرة وإنت متصل بالنت عشان يتحفظ.</div>`;
    });

  if ("serviceWorker" in navigator) {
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
