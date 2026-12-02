/* ============================================================================
   PROJECT DHULFIQAR — portal app
   ----------------------------------------------------------------------------
   A small hash-routed single-page app. Two experiences share one shell:

     Families  #/home  #/sessions  #/feedback  #/account  (payments & homework live within these)
     Coaches   #/home  #/sessions  #/feedback  #/members  #/account

   All reads and writes go through window.ZData (data.js). Wording about the
   programme comes from window.ZULFIQAR (config.js).
   ============================================================================ */
(function () {
  "use strict";

  // Refuse to run inside another site's frame, so nobody can overlay the
  // portal and trick a coach into clicking (GitHub Pages can't send the header).
  if (window.top !== window.self) {
    document.body.innerHTML = '<p style="padding:2rem;font-family:sans-serif">Please <a href="' + location.href + '" target="_top">open the portal directly</a>.</p>';
    return;
  }

  var CFG = window.ZULFIQAR || {};
  var P = CFG.programme || {};
  var D = window.ZData;
  var $main = document.getElementById("main");

  var state = { me: null, activeBoy: null, lastPath: null };
  var actions = {};  // data-action handlers for the current screen

  /* ======================================================================
     Helpers
     ====================================================================== */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(pence) {
    var p = Number(pence) || 0;
    return "£" + (p / 100).toLocaleString("en-GB", { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
  }
  function pad(n) { return String(n).padStart(2, "0"); }
  function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function todayISO() { return isoDate(new Date()); }
  function thisMonth() { return todayISO().slice(0, 7); }
  function addMonths(month, n) {
    var d = new Date(+month.slice(0, 4), +month.slice(5, 7) - 1 + n, 1);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1);
  }
  function parseDate(iso) {
    var p = String(iso).slice(0, 10).split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function fmtDate(iso, long) {
    if (!iso) return "";
    return parseDate(iso).toLocaleDateString("en-GB", long
      ? { weekday: "long", day: "numeric", month: "long", year: "numeric" }
      : { weekday: "short", day: "numeric", month: "short" });
  }
  function fmtStamp(ts) {
    if (!ts) return "";
    return new Date(ts).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  function monthLabel(month) {
    return new Date(+month.slice(0, 4), +month.slice(5, 7) - 1, 1)
      .toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  }
  function time12(hhmm) {
    var h = +hhmm.slice(0, 2), m = hhmm.slice(3, 5);
    return ((h % 12) || 12) + ":" + m + " " + (h < 12 ? "am" : "pm");
  }
  function fullName(s) { return s ? (s.first_name + " " + (s.last_name || "")).trim() : "—"; }
  function byId(rows) { var m = {}; rows.forEach(function (r) { m[r.id] = r; }); return m; }
  function sum(rows, k) { return rows.reduce(function (a, r) { return a + (Number(r[k]) || 0); }, 0); }
  function firstWord(s) { return String(s || "").trim().split(/\s+/)[0] || ""; }
  function joinNames(names) {
    return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  var toastTimer;
  function toast(msg, isError) {
    var t = document.getElementById("toast");
    t.textContent = msg;
    t.className = "toast is-on" + (isError ? " is-error" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = "toast"; }, 3800);
  }

  function parseHash() {
    var raw = location.hash.replace(/^#\/?/, "");
    var q = raw.indexOf("?");
    var path = (q === -1 ? raw : raw.slice(0, q)) || "home";
    var params = {};
    if (q !== -1) new URLSearchParams(raw.slice(q + 1)).forEach(function (v, k) { params[k] = v; });
    return { path: path, params: params };
  }
  function go(hash) {
    if (location.hash === hash) render(); else location.hash = hash;
  }

  /* Collect a form's named fields. Checkboxes with data-multi become arrays. */
  function fields(form) {
    var o = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.disabled) return;
      if (el.type === "checkbox") {
        if (el.hasAttribute("data-multi")) {
          o[el.name] = o[el.name] || [];
          if (el.checked) o[el.name].push(el.value);
        } else o[el.name] = el.checked;
      } else if (el.type === "radio") {
        if (el.checked) o[el.name] = el.value;
      } else o[el.name] = el.value.trim();
    });
    return o;
  }

  /* Resolves once the database has connected (or given up), so a form sent
     while the page is still starting waits for it. */
  var booting = Promise.resolve();

  /* Submit handler with busy state and inline error reporting. */
  function onSubmit(form, fn) {
    if (!form) return;
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      await booting.catch(function () {});
      var status = form.querySelector(".form-status");
      var btn = form.querySelector("[type=submit]");
      if (btn) btn.disabled = true;
      if (status) { status.textContent = ""; status.className = "form-status"; }
      try {
        await fn(fields(form), form);
      } catch (err) {
        console.error(err);
        if (status) { status.textContent = err.message || String(err); status.className = "form-status is-error"; }
        else toast(err.message || String(err), true);
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-action]");
    if (!el || !actions[el.getAttribute("data-action")]) return;
    e.preventDefault();
    var fn = actions[el.getAttribute("data-action")];
    booting.catch(function () {}).then(function () { return fn(el); }).catch(function (err) {
      console.error(err);
      toast(err.message || String(err), true);
    });
  });

  /* Load several tables at once, each in its natural order. */
  var ORDER = {
    sessions: { order: "date", desc: true },
    homework: { order: "created_at", desc: true },
    submissions: { order: "submitted_at", desc: true },
    feedback: { order: "created_at", desc: true },
    payments: { order: "created_at", desc: true },
    rsvps: { order: "date" },
    bookings: { order: "date" },
    expenses: { order: "session_date" },
    attendance_reviews: { order: "reviewed_at", desc: true },
    students: { order: "first_name" },
    notices: { order: "created_at", desc: true },
  };
  // Tables added after launch: if the database hasn't been updated yet, the
  // screens carry on without them rather than failing to load.
  var OPTIONAL = { notices: 1, bookings: 1, expenses: 1 };
  async function load(tables) {
    var lists = await Promise.all(tables.map(function (t) {
      var q = D.list(t, ORDER[t]);
      return OPTIONAL[t] ? q.catch(function (err) { console.warn("Couldn't load " + t + ":", err); return []; }) : q;
    }));
    var out = {};
    tables.forEach(function (t, i) { out[t] = lists[i]; });
    return scopeToView(out);
  }

  /* ======================================================================
     Icons & emblem
     ====================================================================== */
  var ICONS = {
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    book: '<path d="M3 5c3-1 6-1 9 1 3-2 6-2 9-1v14c-3-1-6-1-9 1-3-2-6-2-9-1z"/><path d="M12 6v14"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c.8-3.5 3.5-5.5 7-5.5s6.2 2 7 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14.5c2.5 0 4.3 1.5 5 4"/>',
    logout: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
    physical: '<path d="M6 7v10M3 9.5v5M18 7v10M21 9.5v5M6 12h12"/>',
    spiritual: '<path d="M12 3c-3 3-6 4-6 8h12c0-4-3-5-6-8z"/><path d="M5 11v9h14v-9M10 20v-4a2 2 0 0 1 4 0v4M3 20h18"/>',
    intellectual: '<path d="M3 5c3-1 6-1 9 1 3-2 6-2 9-1v14c-3-1-6-1-9 1-3-2-6-2-9-1z"/><path d="M12 6v14"/>',
    outdoors: '<path d="M2 20l7-11 4 6 3-4 6 9z"/>',
    emotional: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>',
    pin: '<path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    coins: '<ellipse cx="9" cy="7" rx="6" ry="2.5"/><path d="M3 7v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V7"/><path d="M9 16.5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-4c0-1.4-2.7-2.5-6-2.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>',
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICONS[name] || "") + "</svg>";
  }

  /* ---- scenery --------------------------------------------------------- */
  // Twelve natural places, each drawn in code. Pages and recaps draw from them
  // in rotation, so the portal keeps changing scene without repeating itself.
  var ALL_SCENES = window.ZScenery ? ZScenery.scenes.slice()
    : ["mountains", "alpine", "foothills", "forest", "hills", "meadow", "desert", "lake", "coast", "river", "marsh"];

  // Each page keeps its own place and time of day.
  var SCENES = {
    marketing:{ scene: "mountains", mood: "dawn" },
    landing:  { scene: "mountains", mood: "dusk" },
    home:     { scene: "lake",      mood: "dawn" },
    sessions: { scene: "foothills", mood: "ember" },
    homework: { scene: "forest",    mood: "night" },
    feedback: { scene: "meadow",    mood: "dusk" },
    payments: { scene: "coast",     mood: "day" },
    members:  { scene: "hills",     mood: "day" },
    admin:    { scene: "hills",     mood: "dusk" },
    account:  { scene: "river",     mood: "night" },
  };
  function setScene(key) {
    var host = document.getElementById("scene");
    var def = SCENES[key] || SCENES.home;
    var tag = def.scene + ":" + def.mood;
    if (!window.ZScenery || !host || host.getAttribute("data-scene") === tag) return;
    host.setAttribute("data-scene", tag);
    var layer = document.createElement("div");
    layer.className = "scene__layer";
    layer.innerHTML = ZScenery.svg("zulfiqar-" + key, def.mood, { scene: def.scene });
    host.appendChild(layer);
    requestAnimationFrame(function () { requestAnimationFrame(function () { layer.classList.add("is-on"); }); });
    Array.prototype.slice.call(host.children, 0, -1).forEach(function (old) {
      setTimeout(function () { old.remove(); }, 900);
    });
  }

  function hashOf(seed) {
    var h = 0;
    for (var i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
    return h;
  }
  // A session's place and the small landscapes rotate through all the scenes,
  // keyed on the id so each one keeps the same place every time.
  function artScene(seed) { return ALL_SCENES[hashOf(seed) % ALL_SCENES.length]; }
  function sceneFor(session) { return artScene(session.id); }
  /* A small landscape of its own for each session recap. */
  function recapArt(session) { return artFor(session.id, null, sceneFor(session)); }
  function artFor(seed, mood, scene) {
    if (!window.ZScenery) return "";
    var moods = ["ember", "dusk", "night", "dawn", "dusk", "ember"];
    var h = hashOf(seed);
    scene = scene || artScene(seed);
    // the flatter, low-horizon scenes show more sky above them
    var box = (scene === "desert" || scene === "meadow" || scene === "marsh") ? "0 330 1600 570" : "0 280 1600 620";
    return '<div class="art">' + ZScenery.svg(seed, mood || moods[h % moods.length], { scene: scene, layers: 4, fit: "xMidYMid slice", viewBox: box }) + "</div>";
  }

  function pillarMeta(key) {
    return (CFG.pillars || []).find(function (p) { return p.key === key; }) || { key: key, label: key };
  }
  function pillarChips(keys) {
    return (keys || []).map(function (k) {
      return '<span class="chip">' + icon(k) + esc(pillarMeta(k).label) + "</span>";
    }).join(" ");
  }
  function starsStatic(n) {
    var s = "";
    for (var i = 1; i <= 5; i++) s += i <= n ? "★" : '<span class="off">★</span>';
    return '<span class="stars-static" aria-label="' + n + ' out of 5">' + s + "</span>";
  }
  function methodLabel(m) { return m === "stripe" ? "Card" : m === "cash" ? "Cash" : "Bank transfer"; }
  function badge(text, kind) { return '<span class="badge badge--' + kind + '">' + esc(text) + "</span>"; }

  /* ======================================================================
     Programme logic
     ====================================================================== */

  /* How a boy stands for a month: monthly pass, or £/session for each evening
     he attended (counted from published session recaps). */
  /* A saying of Imam Ali (as) from Nahj al-Balagha, a different one each day. */
  function sayingOfTheDay() {
    var list = window.ZULFIQAR_SAYINGS || [];
    if (!list.length) return "";
    var day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
    var q = list[day % list.length];
    return '<figure class="saying">' +
      '<p class="saying__ar" lang="ar" dir="rtl">' + esc(q.ar) + "</p>" +
      '<blockquote class="saying__en">' + esc(q.en) + "</blockquote>" +
      '<figcaption class="saying__ref">Imam Ali (as) · Nahj al-Balagha, ' + esc(q.ref) + "</figcaption></figure>";
  }

  /* Every session a boy has been marked present at, ever. */
  function attendedEver(studentId, data) {
    var known = {};
    data.sessions.forEach(function (x) { known[x.id] = true; });
    return data.attendance.filter(function (a) { return a.student_id === studentId && a.present && known[a.session_id]; }).length;
  }

  function payStatus(studentId, month, data) {
    var inMonth = {};
    data.sessions.forEach(function (s) {
      if (s.published && String(s.date).slice(0, 7) === month) inMonth[s.id] = true;
    });
    var attended = data.attendance.filter(function (a) {
      return a.student_id === studentId && a.present && inMonth[a.session_id];
    }).length;
    var pays = data.payments.filter(function (p) {
      return p.student_id === studentId && p.period === month && p.status === "paid";
    });
    var monthPaid = pays.some(function (p) { return p.kind === "month"; });
    var sessionPaid = sum(pays.filter(function (p) { return p.kind === "session"; }), "amount_pence");
    var due = attended * P.prices.sessionPence;
    return {
      attended: attended,
      monthPaid: monthPaid,
      owed: monthPaid ? 0 : Math.max(0, due - sessionPaid),
      credit: monthPaid ? 0 : Math.max(0, sessionPaid - due),
    };
  }
  function payBadge(st) {
    if (st.monthPaid) return badge("Monthly pass", "ok");
    if (st.owed) return badge(money(st.owed) + " due", "bad");
    if (st.credit) return badge(money(st.credit) + " credit", "ok");
    return badge("Up to date", "mute");
  }

  function hwStatus(hw, sub) {
    if (sub) return sub.status === "reviewed" ? { label: "Reviewed", kind: "ok" } : { label: "Handed in", kind: "mute" };
    if (hw.due_date && hw.due_date < todayISO()) return { label: "Overdue", kind: "bad" };
    return { label: "To do", kind: "warn" };
  }

  /* ======================================================================
     Session plans, replies, register checks and booking confirmations
     ----------------------------------------------------------------------
     A session row can exist before the evening as a plan (theme = title,
     timetable, what to bring). Parents reply whether each son is coming
     (rsvps). Once the coach has taken the register, parents confirm it or
     flag a mistake (attendance_reviews), and coaches resolve flags.
     ====================================================================== */

  /* The next n scheduled evenings that haven't finished yet. */
  function upcomingDates(n) {
    var now = new Date(), out = [];
    if ((P.dates || []).length) {   // a fixed list of sessions
      var today = todayISO();
      P.dates.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; }).forEach(function (x) {
        var d = parseDate(x.date), end = new Date(d); end.setHours(+x.end.slice(0, 2), +x.end.slice(3, 5));
        if (end > now && out.length < n) out.push({ date: x.date, slot: { day: d.getDay(), start: x.start, end: x.end }, today: x.date === today });
      });
      return out;
    }
    var slots = (P.schedule || []).slice().sort(function (a, b) { return a.start < b.start ? -1 : 1; });
    for (var i = 0; i < 60 && out.length < n; i++) {
      var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      slots.forEach(function (s) {
        if (out.length >= n || s.day !== d.getDay()) return;
        var end = new Date(d); end.setHours(+s.end.slice(0, 2), +s.end.slice(3, 5));
        if (end > now) out.push({ date: isoDate(d), slot: s, today: i === 0 });
      });
    }
    return out;
  }
  function latestSessionDate() {
    var today = todayISO(), past = (P.dates || []).map(function (x) { return x.date; }).filter(function (dt) { return dt <= today; }).sort();
    return past.length ? past[past.length - 1] : today;
  }
  function planFor(date, sessions) {
    return sessions.find(function (s) { return s.date === date; }) || null;
  }
  function whenLabel(u) {
    return u.today ? "Tonight" : fmtDate(u.date, true).replace(/ \d{4}$/, "");
  }
  /* Past sessions: the register has been taken, or the day has gone. */
  function isPast(s) {
    return s.register_taken || s.date < todayISO();
  }
  function registeredOn(b) { return String(b.created_at || "").slice(0, 10) || "0000-00-00"; }

  /* "19:00 Warm-up" lines ⇄ [{ time, activity }] */
  function parseTimetable(text) {
    return String(text || "").split("\n").map(function (line) {
      line = line.trim();
      if (!line) return null;
      var m = line.match(/^(\d{1,2})[:.](\d{2})\s*(am|pm)?\s*[-–—:]?\s*(.*)$/i);
      if (!m) return { time: "", activity: line };
      var h = +m[1], ampm = (m[3] || "").toLowerCase();
      // Sessions run in the evening, so "7.30" means 7:30 pm unless "am" is written.
      if (ampm === "pm" || (!ampm && h < 12 && eveningProgramme())) h = h % 12 + 12;
      if (ampm === "am" && h === 12) h = 0;
      return { time: pad(h) + ":" + m[2], activity: m[4] };
    }).filter(Boolean);
  }
  function eveningProgramme() {
    return (P.schedule || []).every(function (s) { return +s.start.slice(0, 2) >= 12; });
  }
  function timetableText(rows) {
    return (rows || []).map(function (r) { return (r.time ? r.time + " " : "") + r.activity; }).join("\n");
  }
  function timetableHtml(rows) {
    if (!rows || !rows.length) return "";
    return '<ol class="timetable">' + rows.map(function (r) {
      return '<li><span class="timetable__time">' + (r.time ? esc(time12(r.time)) : "") + "</span><span>" + esc(r.activity) + "</span></li>";
    }).join("") + "</ol>";
  }

  /* What to bring, with ticks remembered on this device only. */
  function bringHtml(plan, date) {
    var items = plan && plan.bring && plan.bring.length ? plan.bring : (P.defaultBring || []);
    if (!items.length) return "";
    var ticked = [];
    try { ticked = JSON.parse(localStorage.getItem("zf-bring:" + date) || "[]"); } catch (e) { /* storage blocked */ }
    return '<ul class="bring">' + items.map(function (item) {
      return '<li><label class="check"><input type="checkbox" data-bring="' + esc(date) + '" value="' + esc(item) + '"' +
        (ticked.indexOf(item) !== -1 ? " checked" : "") + "> " + esc(item) + "</label></li>";
    }).join("") + "</ul>";
  }
  document.addEventListener("change", function (e) {
    var box = e.target.closest && e.target.closest("[data-bring]");
    if (!box) return;
    var date = box.getAttribute("data-bring");
    var all = document.querySelectorAll('[data-bring="' + date + '"]:checked');
    try { localStorage.setItem("zf-bring:" + date, JSON.stringify(Array.prototype.map.call(all, function (c) { return c.value; }))); } catch (err) { /* storage blocked */ }
  });

  /* Is this boy's place on this date paid for? */
  function coverage(boy, date, d) {
    var month = date.slice(0, 7);
    var st = payStatus(boy.id, month, d);
    if (st.monthPaid) return { paid: true, text: "Paid: monthly pass for " + monthLabel(month) };
    if (st.credit >= P.prices.sessionPence) return { paid: true, text: "Paid: this session is covered by a payment already made" };
    return {
      paid: false,
      text: money(P.prices.sessionPence) + " for this session not paid yet" + (st.owed ? " (" + money(st.owed) + " also outstanding)" : ""),
    };
  }
  function rsvpOf(boy, date, d) {
    return d.rsvps.find(function (r) { return r.student_id === boy.id && r.date === date; }) || null;
  }
  // Paid through the Hujjat booking system (hujj.at/ahy). Separate from attendance.
  function paidFor(boy, date, d) {
    return (d.bookings || []).find(function (b) { return b.student_id === boy.id && b.date === date; }) || null;
  }
  function paidSummary(boy, d) {
    var mine = (d.bookings || []).filter(function (x) { return x.student_id === boy.id; });
    if (!mine.length) return badge("Not paid", "warn");
    if (mine.some(function (x) { return x.booking_type === "block"; })) return badge("4-week block", "ok");
    return badge("Paid: " + mine.map(function (x) { return fmtDate(x.date); }).join(", "), "ok");
  }
  function bookingRef(boy, date) {
    return "ZF-" + date.replace(/-/g, "").slice(2) + "-" + String(boy.id).replace(/[^a-z0-9]/gi, "").slice(-4).toUpperCase();
  }

  /* One boy's reply for an upcoming evening. Once answered it collapses to a
     clear state with a "Change" link; the two choices only show when needed. */
  function replyRow(boy, date, d) {
    var r = rsvpOf(boy, date, d), cov = coverage(boy, date, d);
    var answered = !!r, going = r && r.going, confirmed = going && cov.paid;
    var key = ' data-boy="' + esc(boy.id) + '" data-date="' + esc(date) + '"';

    var options =
      '<div class="rsvp-options' + (answered ? " is-collapsed" : "") + '"' + key + ">" +
        '<button class="btn btn--sm' + (going ? " btn--primary is-on" : "") + '" type="button" data-action="rsvp-yes"' + key + ' data-covered="' + cov.paid + '">Yes, he\'s coming</button>' +
        '<button class="btn btn--sm' + (answered && !going ? " is-on" : "") + '" type="button" data-action="rsvp-no"' + key + ">Can't make it</button>" +
      "</div>";

    var stateLabel = !answered ? badge("Not answered yet", "warn")
      : going ? '<span class="rsvp-state rsvp-state--yes">' + icon("check") + "Coming</span>"
              : '<span class="rsvp-state rsvp-state--no">Not coming</span>';

    return (
      '<div class="reply">' +
        '<div class="row row--between"><div class="row"><strong>' + esc(boy.first_name) + "</strong>" + stateLabel +
          (going && (confirmed || !paymentsOn()) ? badge("Booking confirmed", "ok") : "") + "</div>" +
          (answered ? '<button class="linklike small" type="button" data-action="rsvp-change"' + key + ">Change</button>" : "") +
        "</div>" +
        options +
        (answered && !going && r.reason ? '<p class="small muted" style="margin:.5rem 0 0">' + esc(r.reason) + "</p>" : "") +
        '<form class="form inline-form rsvp-form"' + key + ' hidden>' +
          '<label class="field"><span>Reason (helps the coaches plan)</span><input type="text" name="reason" value="' + esc(r && r.reason) + '"></label>' +
          '<div><button class="btn btn--primary btn--sm" type="submit">Save</button></div><p class="form-status" aria-live="polite"></p>' +
        "</form>" +
        (going && paymentsOn()
          ? '<p class="small" style="margin:.6rem 0 0">' + (cov.paid
              ? '<span class="soft">' + esc(cov.text) + "</span>"
              : "<strong>" + esc(cov.text) + '</strong> · <a href="#/payments?boy=' + esc(boy.id) + '">Pay now</a>') +
            ' · <a href="#/confirmation?boy=' + esc(boy.id) + "&date=" + esc(date) + '">' + (confirmed ? "Booking confirmation" : "Booking status") + "</a></p>"
          : "") +
      "</div>"
    );
  }

  /* ---- noticeboard ---------------------------------------------------- */
  /* Notices show until the end of their expires_on day (or for good). */
  function activeNotices(list) {
    var today = todayISO();
    return (list || []).filter(function (n) { return !n.expires_on || n.expires_on >= today; });
  }
  var SEEN_KEY = "zulfiqar-notices-seen";
  function noticesSeenAt() { try { return localStorage.getItem(SEEN_KEY) || ""; } catch (e) { return ""; } }
  function markNoticesSeen() { try { localStorage.setItem(SEEN_KEY, new Date().toISOString()); } catch (e) {} }
  function noticeHtml(n, opts) {
    opts = opts || {};
    return '<div class="notice">' +
      '<div class="notice__head"><h3>' + (opts.isNew ? '<span class="badge badge--accent">New</span> ' : "") + esc(n.title) + "</h3>" +
        (opts.canRemove ? '<button type="button" class="btn btn--ghost btn--sm" data-action="notice-remove" data-id="' + esc(n.id) + '">Remove</button>' : "") + "</div>" +
      (n.body ? '<p class="notice__body">' + esc(n.body) + "</p>" : "") +
      '<p class="notice__meta">Posted ' + esc(fmtDate(String(n.created_at).slice(0, 10))) +
        (n.expires_on ? " · showing until " + esc(fmtDate(n.expires_on)) : "") + "</p>" +
    "</div>";
  }
  function familyNotices(list) {
    var live = activeNotices(list);
    if (!live.length) return "";
    var seen = noticesSeenAt();
    var html = '<section class="card noticeboard" aria-label="Noticeboard"><p class="label">' + icon("chat") + "Noticeboard</p>" +
      live.map(function (n) { return noticeHtml(n, { isNew: !seen || n.created_at > seen }); }).join("") + "</section>";
    markNoticesSeen();
    return html;
  }
  function coachNoticeboard(list) {
    var live = activeNotices(list), ends = new Date(); ends.setDate(ends.getDate() + 14);
    return '<div class="card"><h2>Noticeboard</h2>' +
      '<p class="soft small">Shown at the top of every family\'s home page.</p>' +
      '<form class="form" id="notice-form">' +
        '<label class="field"><span>Headline <span class="req">*</span></span><input type="text" name="title" required maxlength="120" placeholder="e.g. No session next Monday"></label>' +
        '<label class="field"><span>Details</span><textarea name="body" rows="3" maxlength="2000" placeholder="Anything families need to know"></textarea></label>' +
        '<label class="field"><span>Show until</span><input type="date" name="expires_on" value="' + isoDate(ends) + '"><small>Leave empty to keep it up until you remove it.</small></label>' +
        '<button class="btn btn--primary" type="submit">Post notice</button><p class="form-status" aria-live="polite"></p>' +
      "</form>" +
      (live.length ? '<hr class="divider"><p class="label">Showing now</p>' + live.map(function (n) { return noticeHtml(n, { canRemove: true }); }).join("") : "") +
    "</div>";
  }
  function bindNoticeboard() {
    onSubmit(document.getElementById("notice-form"), async function (f) {
      await D.insert("notices", { title: f.title, body: f.body || null, expires_on: f.expires_on || null });
      toast("Notice posted.");
      render();
    });
    actions["notice-remove"] = async function (el) {
      if (!confirm("Remove this notice? Families will no longer see it.")) return;
      await D.remove("notices", el.getAttribute("data-id"));
      toast("Notice removed.");
      render();
    };
  }

  /* ---- add to calendar -------------------------------------------------- */
  // Times are the programme's local (UK) times, so the files name the
  // Europe/London zone and carry its summer-time rules.
  var ICS_TZ = ["BEGIN:VTIMEZONE", "TZID:Europe/London",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0100", "TZNAME:BST", "DTSTART:19700329T010000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0000", "TZNAME:GMT", "DTSTART:19701025T020000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
    "END:VTIMEZONE"];
  function icsText(v) { return String(v || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
  function icsStamp(date, hhmm) { return date.replace(/-/g, "") + "T" + hhmm.replace(":", "") + "00"; }
  function icsFold(line) {   // lines over 75 characters continue with a leading space
    var out = [];
    while (line.length > 74) { out.push(line.slice(0, 74)); line = " " + line.slice(74); }
    out.push(line);
    return out.join("\r\n");
  }
  function icsEvent(ev) {
    return ["BEGIN:VEVENT",
      "UID:" + ev.uid + "@project-zulfiqar",
      "DTSTAMP:" + new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, ""),
      "DTSTART;TZID=Europe/London:" + icsStamp(ev.date, ev.start),
      "DTEND;TZID=Europe/London:" + icsStamp(ev.date, ev.end)]
      .concat(ev.rrule ? ["RRULE:" + ev.rrule] : [])
      .concat(["SUMMARY:" + icsText(ev.title), "LOCATION:" + icsText(ev.location), "DESCRIPTION:" + icsText(ev.details),
        "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + icsText(ev.title), "TRIGGER:-PT1H", "END:VALARM",
        "END:VEVENT"]);
  }
  function downloadIcs(name, events) {
    var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Project Dhulfiqar//Members portal//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"]
      .concat(ICS_TZ);
    events.forEach(function (ev) { lines = lines.concat(icsEvent(ev)); });
    lines.push("END:VCALENDAR");
    var blob = new Blob([lines.map(icsFold).join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name + ".ics";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function sessionEvent(date, slot, plan) {
    var title = (P.initiative ? P.initiative + " · " : "") + P.name + (plan && plan.title ? ": " + plan.title : "");
    return { uid: "session-" + date, date: date, start: slot.start, end: slot.end, title: title,
      location: plan ? plan.location : (P.locations || []).join(" / "),
      details: (plan && (plan.bring || []).length ? "Bring: " + plan.bring.join(", ") + "\n" : "") + "Details and replies: " + location.href.split("#")[0] };
  }
  function calButtons(u, plan) {
    var ev = sessionEvent(u.date, u.slot, plan);
    var g = "https://calendar.google.com/calendar/render?action=TEMPLATE" +
      "&text=" + encodeURIComponent(ev.title) +
      "&dates=" + icsStamp(ev.date, ev.start) + "/" + icsStamp(ev.date, ev.end) + "&ctz=Europe/London" +
      "&location=" + encodeURIComponent(ev.location) + "&details=" + encodeURIComponent(ev.details);
    return '<div class="row cal-row">' +
      '<button type="button" class="btn btn--sm" data-action="cal-ics" data-date="' + esc(u.date) + '">' + icon("calendar") + "Add to calendar</button>" +
      '<a class="btn btn--sm btn--ghost" href="' + esc(g) + '" target="_blank" rel="noopener">Google Calendar</a></div>';
  }
  // Every scheduled evening, repeating weekly, in one file.
  function seriesEvents() {
    if ((P.dates || []).length) return upcomingDates(50).map(function (u) { return sessionEvent(u.date, u.slot, null); });
    return (P.schedule || []).map(function (slot) {
      var d = new Date();
      while (d.getDay() !== slot.day) d.setDate(d.getDate() + 1);
      var days = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
      return { uid: "weekly-" + days[slot.day], date: isoDate(d), start: slot.start, end: slot.end, rrule: "FREQ=WEEKLY;BYDAY=" + days[slot.day],
        title: (P.initiative ? P.initiative + " · " : "") + P.name, location: (P.locations || []).join(" / "),
        details: "Weekly session. The theme, timetable and what to bring for each evening are in the members' portal: " + location.href.split("#")[0] };
    });
  }
  actions["cal-ics"] = async function (el) {
    var date = el.getAttribute("data-date");
    var u = upcomingDates(14).find(function (x) { return x.date === date; });
    if (!u) return;
    var sessions = await D.list("sessions", ORDER.sessions);
    downloadIcs("project-dhulfiqar-" + date, [sessionEvent(date, u.slot, planFor(date, sessions))]);
  };
  actions["cal-series"] = function () { downloadIcs("project-dhulfiqar-weekly", seriesEvents()); };

  function upcomingCard(u, d, boys, label) {
    var plan = planFor(u.date, d.sessions);
    var tt = plan && plan.timetable && plan.timetable.length ? plan.timetable : null;
    return (
      '<article class="card card--art">' + artFor("next-" + u.date, "dusk", plan ? sceneFor(plan) : artScene("next-" + u.date)) +
        '<p class="label">' + esc(label || "Next session") + "</p>" +
        '<div class="next-up__when">' + esc(whenLabel(u)) + "</div>" +
        (plan && plan.title ? '<p class="theme">' + esc(plan.title) + "</p>" : "") +
        '<div class="next-up__meta">' +
          "<span>" + icon("clock") + esc(time12(u.slot.start)) + " to " + esc(time12(u.slot.end)) + "</span>" +
          "<span>" + icon("pin") + esc(plan ? plan.location : (P.locations || []).join(" or ")) + "</span>" +
        "</div>" +
        calButtons(u, plan) +
        '<div class="plan-grid">' +
          "<div>" + '<p class="label">Timetable</p>' +
            (tt ? timetableHtml(tt) : '<p class="small muted">The coaches will post the plan for this evening soon.</p>') + "</div>" +
          "<div>" + '<p class="label">What to bring</p>' + bringHtml(plan, u.date) + "</div>" +
        "</div>" +
        (boys.length ? '<hr class="divider"><p class="label">Is he coming?</p><div class="stack stack--tight">' +
          boys.map(function (b) { return replyRow(b, u.date, d); }).join("") + "</div>" : "") +
      "</article>"
    );
  }

  /* Where a boy's register check stands for one past session. */
  function reviewOf(s, b, d) {
    var a = d.attendance.find(function (x) { return x.session_id === s.id && x.student_id === b.id; });
    var present = !!(a && a.present);
    var r = d.attendance_reviews.find(function (x) { return x.session_id === s.id && x.student_id === b.id; }) || null;
    var state = !r ? "todo" : r.status === "resolved" ? "resolved" : r.seen_present !== present ? "changed" : r.status;
    return { present: present, review: r, state: state };
  }
  function needsReview(s, b) {
    return s.published && s.register_taken && s.date <= todayISO() && registeredOn(b) <= s.date;
  }
  function pendingReviews(d, boys) {
    var out = [];
    d.sessions.forEach(function (s) {
      boys.forEach(function (b) {
        if (!needsReview(s, b)) return;
        var rv = reviewOf(s, b, d);
        if (rv.state === "todo" || rv.state === "changed") out.push({ session: s, boy: b, rv: rv });
      });
    });
    return out;
  }
  var REVIEW_BADGE = {
    todo: ["Please confirm", "warn"], changed: ["Register updated, please check again", "warn"],
    confirmed: ["Confirmed", "ok"], disputed: ["Flagged, waiting for the coach", "bad"], resolved: ["Sorted by the coach", "ok"],
  };
  function reviewRow(s, b, rv, showSession) {
    var bd = REVIEW_BADGE[rv.state];
    var ask = rv.state === "todo" || rv.state === "changed";
    return (
      '<div class="reply">' +
        '<div class="row row--between"><div>' +
          (showSession ? '<div class="small muted">' + esc(fmtDate(s.date) + " · " + s.title) + "</div>" : "") +
          "<strong>" + esc(b.first_name) + "</strong> " +
          '<span class="soft">' + (rv.present ? "was marked present" : "was marked absent") + "</span> " + badge(bd[0], bd[1]) +
        "</div>" +
        (ask ? '<div class="row">' +
          '<button class="btn btn--primary btn--sm" type="button" data-action="review-ok" data-session="' + esc(s.id) + '" data-boy="' + esc(b.id) + '" data-present="' + rv.present + '">That\'s right</button>' +
          '<button class="btn btn--sm" type="button" data-action="review-bad" data-session="' + esc(s.id) + '" data-boy="' + esc(b.id) + '">Something\'s wrong</button>' +
        "</div>" : rv.state === "confirmed"
          ? '<button class="linklike small" type="button" data-action="review-bad" data-session="' + esc(s.id) + '" data-boy="' + esc(b.id) + '">Not right?</button>' : "") +
        "</div>" +
        (rv.review && rv.review.note && rv.state !== "confirmed" ? '<div class="quote small">' + esc(rv.review.note) + "</div>" : "") +
        (rv.state === "resolved" && rv.review.coach_note ? '<div class="quote quote--coach small">Coach: ' + esc(rv.review.coach_note) + "</div>" : "") +
        '<form class="form inline-form review-form" data-session="' + esc(s.id) + '" data-boy="' + esc(b.id) + '" data-present="' + rv.present + '" hidden>' +
          '<label class="field"><span>What\'s wrong? The coach will see this.</span><textarea name="note" rows="2" required></textarea></label>' +
          '<div><button class="btn btn--primary btn--sm" type="submit">Send to the coach</button></div><p class="form-status" aria-live="polite"></p>' +
        "</form>" +
      "</div>"
    );
  }

  /* Wire up the reply and review buttons and forms on a family screen. */
  function bindFamilyAttendance() {
    var uid = famId();
    function reveal(sel) {
      var form = $main.querySelector(sel);
      if (!form) return;
      form.hidden = !form.hidden;
      if (!form.hidden) { var f = form.querySelector("input,textarea"); if (f) f.focus(); }
    }
    actions["rsvp-yes"] = async function (el) {
      var boyId = el.getAttribute("data-boy");
      await D.upsert("rsvps", { family_id: uid, student_id: boyId, date: el.getAttribute("data-date"),
        going: true, reason: null, updated_at: new Date().toISOString() }, "student_id,date");
      toast("Attendance confirmed.");
      render();
    };
    actions["rsvp-no"] = async function (el) {
      await D.upsert("rsvps", { family_id: uid, student_id: el.getAttribute("data-boy"), date: el.getAttribute("data-date"),
        going: false, reason: null, updated_at: new Date().toISOString() }, "student_id,date");
      toast("Thanks for letting us know.");
      render();
    };
    actions["rsvp-no-old"] = function (el) {
      // make sure the choices are visible, then open the reason box
      var opts = $main.querySelector('.rsvp-options[data-boy="' + el.getAttribute("data-boy") + '"][data-date="' + el.getAttribute("data-date") + '"]');
      if (opts) opts.classList.remove("is-collapsed");
      reveal('.rsvp-form[data-boy="' + el.getAttribute("data-boy") + '"][data-date="' + el.getAttribute("data-date") + '"]');
    };
    actions["rsvp-change"] = function (el) {
      var opts = $main.querySelector('.rsvp-options[data-boy="' + el.getAttribute("data-boy") + '"][data-date="' + el.getAttribute("data-date") + '"]');
      if (opts) opts.classList.toggle("is-collapsed");
    };
    actions["review-ok"] = async function (el) {
      await D.upsert("attendance_reviews", { family_id: uid, session_id: el.getAttribute("data-session"), student_id: el.getAttribute("data-boy"),
        status: "confirmed", seen_present: el.getAttribute("data-present") === "true", note: null }, "session_id,student_id");
      toast("Confirmed. Thank you.");
      render();
    };
    actions["review-bad"] = function (el) {
      reveal('.review-form[data-session="' + el.getAttribute("data-session") + '"][data-boy="' + el.getAttribute("data-boy") + '"]');
    };
    $main.querySelectorAll(".rsvp-form").forEach(function (form) {
      onSubmit(form, async function (f) {
        await D.upsert("rsvps", { family_id: uid, student_id: form.getAttribute("data-boy"), date: form.getAttribute("data-date"),
          going: false, reason: f.reason || null, updated_at: new Date().toISOString() }, "student_id,date");
        toast("Thanks for letting us know.");
        render();
      });
    });
    $main.querySelectorAll(".review-form").forEach(function (form) {
      onSubmit(form, async function (f) {
        if (!f.note) throw new Error("Tell the coach what's wrong.");
        await D.upsert("attendance_reviews", { family_id: uid, session_id: form.getAttribute("data-session"), student_id: form.getAttribute("data-boy"),
          status: "disputed", seen_present: form.getAttribute("data-present") === "true", note: f.note }, "session_id,student_id");
        toast("Sent to the coach.");
        render();
      });
    });
  }

  /* Coach view of replies for one evening. */
  function replySummary(date, d, boys) {
    var coming = [], notComing = [], none = [];
    boys.forEach(function (b) {
      var r = rsvpOf(b, date, d);
      if (!r) none.push(b); else if (r.going) coming.push({ b: b, r: r }); else notComing.push({ b: b, r: r });
    });
    // a name with a small button to take him off the list
    var paidTag = function (b) { return paidFor(b, date, d) ? ' <span class="paid-tag">paid</span>' : ' <span class="paid-tag paid-tag--no">not paid</span>'; };
    var paidN = boys.filter(function (b) { return paidFor(b, date, d); }).length;
    var chip = function (x, extra) {
      return '<span class="name-chip">' + esc(fullName(x.b)) + paidTag(x.b) + (extra || "") +
        '<button type="button" class="name-chip__x" data-action="rsvp-remove" data-id="' + esc(x.r.id) + '" data-name="' + esc(fullName(x.b)) + '" aria-label="Remove ' + esc(fullName(x.b)) + ' from this session" title="Remove">×</button></span>';
    };
    return (
      '<div class="row">' + badge(coming.length + " coming", "ok") + badge(notComing.length + " not coming", "mute") + badge(none.length + " no reply", none.length ? "warn" : "mute") + badge(paidN + " paid", "ok") + "</div>" +
      (boys.length ? '<details class="disclose" style="margin-top:.5rem"><summary>Who\'s coming</summary><div class="small">' +
        (coming.length ? '<p><strong>Coming:</strong> <span class="name-chips">' + coming.map(function (x) { return chip(x); }).join("") + "</span></p>" : "") +
        (notComing.length ? '<p><strong>Not coming:</strong> <span class="name-chips">' + notComing.map(function (x) {
          return chip(x, x.r.reason ? ' <span class="muted">(' + esc(x.r.reason) + ")</span>" : "");
        }).join("") + "</span></p>" : "") +
        (none.length ? '<p style="margin:0"><strong>No reply:</strong> ' + none.map(function (b) { return esc(fullName(b)) + paidTag(b); }).join(", ") + "</p>" : "") +
      "</div></details>" : "") +
      emailButtons(date, d, coming.map(function (x) { return x.b; }), none)
    );
  }

  /* Email the parents of the boys coming, or nudge those who haven't replied.
     Opens the coach's own email app with the parents in BCC (they can't see each other). */
  function parentEmails(boys, d) {
    var seen = {}, out = [];
    boys.forEach(function (b) {
      var p = (d.profiles || []).find(function (x) { return x.id === b.family_id; });
      var e = p && p.email && String(p.email).indexOf("@") > 0 && String(p.email).slice(-SON_DOMAIN.length) !== SON_DOMAIN ? p.email : null;
      if (e && !seen[e]) { seen[e] = 1; out.push(e); }
    });
    return out;
  }
  function emailButtons(date, d, coming, none) {
    if (!d.profiles) return "";
    var when = fmtDate(date, true), link = location.href.split("#")[0];
    var a = parentEmails(coming, d), r = parentEmails(none, d);
    var btn = function (emails, label, subject, body) {
      if (!emails.length) return "";
      return '<button type="button" class="btn btn--sm" data-action="mail-group" data-emails="' + esc(emails.join(",")) + '" data-subject="' + esc(subject) + '" data-body="' + esc(body) + '">' + icon("chat") + esc(label) + " (" + emails.length + ")</button>";
    };
    var html =
      btn(a, "Email those coming", (P.initiative || P.name) + " on " + when,
        "Assalamu alaykum,\n\nA message about " + (P.initiative || "the session") + " on " + when + ", " + (P.locations || [])[0] + ", 7:00–9:30pm.\n\n\n\nJazakAllah khair,\n" + P.name) +
      btn(r, "Remind those who haven't replied", "Is your son coming on " + when + "?",
        "Assalamu alaykum,\n\nPlease let us know if your son is coming to " + (P.initiative || "the session") + " on " + when + " (" + (P.locations || [])[0] + ", 7:00–9:30pm).\n\nConfirm attendance, or say he can't make it, here: " + link + "\n\nJazakAllah khair,\n" + P.name);
    return html ? '<div class="row mail-row">' + html + "</div>" : "";
  }

  /* Coach view of parents' register checks for one past session. */
  function checkSummary(s, d, boys, open) {
    var counts = { confirmed: 0, waiting: 0, disputed: 0, resolved: 0 }, flagged = [], waiting = [];
    boys.forEach(function (b) {
      if (registeredOn(b) > s.date) return;
      var rv = reviewOf(s, b, d);
      if (rv.state === "todo" || rv.state === "changed") { counts.waiting++; waiting.push(b); }
      else counts[rv.state]++;
      if (rv.state === "disputed") flagged.push({ b: b, rv: rv });
    });
    return (
      '<div class="row" style="margin-top:.6rem"><span class="small muted">Parents\' check:</span>' +
        badge(counts.confirmed + " confirmed", "ok") + badge(counts.waiting + " waiting", counts.waiting ? "warn" : "mute") +
        (counts.disputed ? badge(counts.disputed + " flagged", "bad") : "") + (counts.resolved ? badge(counts.resolved + " resolved", "mute") : "") + "</div>" +
      (flagged.length || waiting.length ? '<details class="disclose" style="margin-top:.5rem"' + (open ? " open" : "") + "><summary>Details</summary><div class=\"stack stack--tight\">" +
        flagged.map(function (x) {
          return (
            '<form class="form inline-form resolve-form" data-id="' + esc(x.rv.review.id) + '">' +
              "<div><strong>" + esc(fullName(x.b)) + '</strong> <span class="soft small">marked ' + (x.rv.present ? "present" : "absent") + "</span> " + badge("Flagged", "bad") + "</div>" +
              '<div class="quote small">' + esc(x.rv.review.note) + "</div>" +
              '<label class="field"><span>Reply to the family (optional)</span><input type="text" name="coach_note"></label>' +
              '<div class="row"><a class="btn btn--sm" href="#/sessions?edit=' + esc(s.id) + '">Fix the register</a>' +
                '<button class="btn btn--primary btn--sm" type="submit">Mark resolved</button></div>' +
              '<p class="form-status" aria-live="polite"></p>' +
            "</form>"
          );
        }).join("") +
        (waiting.length ? '<p class="small muted" style="margin:0">Waiting on: ' + esc(waiting.map(fullName).join(", ")) + "</p>" : "") +
      "</div></details>" : "")
    );
  }
  function bindResolveForms(back) {
    $main.querySelectorAll(".resolve-form").forEach(function (form) {
      onSubmit(form, async function (f) {
        await D.update("attendance_reviews", form.getAttribute("data-id"), { status: "resolved", coach_note: f.coach_note || null });
        toast("Marked resolved.");
        go(back);
      });
    });
  }

  /* ======================================================================
     Shell: banner, top bar, footer
     ====================================================================== */
  var FAMILY_NAV = [
    { path: "home", label: "Sessions", icon: "calendar" },
    { path: "history", label: "History", icon: "book" },
    { path: "account", label: "Account", icon: "user" },
  ];
  var COACH_NAV = [
    { path: "home", label: "Dashboard", icon: "home" },
    { path: "sessions", label: "Sessions", icon: "calendar" },
    { path: "feedback", label: "Feedback", icon: "chat" },
    { path: "members", label: "Members", icon: "users" },
    { path: "admin", label: "Admin", icon: "coins" },
    { path: "account", label: "Account", icon: "user" },
  ];

  // the member portal is closed to families until programme.portalOpen is true
  function portalClosed() { return P.portalOpen === false; }

  /* A son without an email signs in with a username, stored as username + SON_DOMAIN. */
  var SON_DOMAIN = "@sons.projectdhulfiqar.org";
  function loginLabel(email) { email = String(email || ""); return email.slice(-SON_DOMAIN.length) === SON_DOMAIN ? email.slice(0, -SON_DOMAIN.length) : email; }
  function realRole() { return state.me && state.me.profile && state.me.profile.role; }
  /* Coaches can look at the portal as a parent or a son ("View as"). */
  var VIEW_KEY = "zf-view-as";
  try { state.viewAs = JSON.parse(sessionStorage.getItem(VIEW_KEY) || "null"); } catch (e) { state.viewAs = null; }
  function previewing() { return !!(state.viewAs && realRole() === "coach"); }
  function viewRole() { return previewing() ? state.viewAs.role : realRole(); }   // "coach" | "family" | "son"
  function famId() { return previewing() ? state.viewAs.family : (state.me.profile.family_of || state.me.user.id); }
  function setViewAs(v) {
    state.viewAs = v; state.activeBoy = v && v.student ? v.student : null;
    try { if (v) sessionStorage.setItem(VIEW_KEY, JSON.stringify(v)); else sessionStorage.removeItem(VIEW_KEY); } catch (e) {}
  }
  /* In "View as", keep only that family's (or that son's) rows; coaches can read everything. */
  function scopeToView(out) {
    if (!previewing()) return out;
    var v = state.viewAs;
    var ids = v.student ? [v.student] : (out.students || []).filter(function (b) { return b.family_id === v.family; }).map(function (b) { return b.id; });
    Object.keys(out).forEach(function (t) {
      var rows = out[t];
      if (t === "students") out[t] = rows.filter(function (b) { return b.family_id === v.family && (!v.student || b.id === v.student); });
      else if (t === "rsvps" || t === "bookings" || t === "feedback" || t === "payments" || t === "attendance_reviews")
        out[t] = rows.filter(function (r) { return r.family_id === v.family && (!v.student || r.student_id === v.student); });
      else if (t === "attendance" || t === "submissions") out[t] = rows.filter(function (r) { return ids.indexOf(r.student_id) !== -1; });
      else if (t === "profiles") out[t] = rows.filter(function (r) { return r.id === v.family || r.family_of === v.family; });
    });
    return out;
  }
  var SOON_TEXT = "The member portal, with all the session information, is coming soon.";

  function renderChrome(path) {
    var me = state.me;
    var role = me && me.profile && viewRole();
    var nav = role === "coach" ? COACH_NAV : role && (!portalClosed() || previewing()) ? FAMILY_NAV : [];
    // payments and confirmation live under Account now, so light that tab
    if (path === "payments" || path === "confirmation") path = "account";
    if (role !== "coach" && path === "sessions") path = "home";
    if (role !== "coach" && path === "feedback") path = "history";
    document.body.classList.toggle("has-nav", nav.length > 0);

    document.getElementById("banner").innerHTML = (D.mode === "demo"
      ? '<div class="demo-banner">Demo mode — data is saved only in this browser. ' +
        '<button type="button" data-action="demo-reset">Reset demo data</button></div>'
      : "") +
      (previewing() ? '<div class="demo-banner viewas-banner">Viewing as ' + (state.viewAs.role === "son" ? "the son " : "the parent ") + "<strong>" + esc(state.viewAs.name) + "</strong>. " +
        "Changes you make here are saved for them. " +
        '<button type="button" data-action="view-as-pick">Switch</button> <button type="button" data-action="view-as-exit">Back to coach view</button></div>' : "");

    var html =
      '<div class="topbar__inner">' +
        '<a class="brand" href="#/welcome" aria-label="' + esc(P.name) + ': the main page">' +
          '<img class="brand__logo" src="assets/img/logo-small.png?v=7" alt="" width="44" height="44">' +
          '<span class="brand__word">' + esc(P.name) + "</span></a>";
    if (nav.length) {
      html += '<nav class="nav" aria-label="Main">' + nav.map(function (n) {
        return '<a href="#/' + n.path + '"' + (n.path === path ? ' aria-current="page"' : "") + ">" +
          icon(n.icon) + "<span>" + n.label + "</span></a>";
      }).join("") + "</nav>" +
        '<div class="who">' + (realRole() === "coach" && !previewing() ? '<button class="btn btn--ghost btn--sm" type="button" data-action="view-as-pick">' + icon("users") + "View as</button>" : "") +
          '<span class="who__name">' + esc(previewing() ? state.viewAs.name : role === "coach" ? "Coach" : me.profile.parent_name || loginLabel(me.user.email)) + "</span>" +
        '<button class="btn btn--ghost btn--sm" type="button" data-action="sign-out" aria-label="Sign out">' + icon("logout") + "</button></div>";
    }
    document.getElementById("topbar").innerHTML = html + "</div>";

    document.getElementById("topbar").hidden = !nav.length;
    document.getElementById("foot").hidden = !nav.length;
    document.getElementById("foot").innerHTML =
      '<div class="values-line">' + esc((P.values || []).join(" · ")) + "</div>";
  }

  actions["view-as-pick"] = function () { setViewAs(null); go("#/viewas"); };
  // coach: open their own email app, parents in BCC; the addresses are also copied
  // coach: group email. Opens a short preview; Send goes out from the programme
  // Gmail (send-group-email function). Falls back to the coach's own email app.
  function openMailApp(emails, subject, body) {
    try { navigator.clipboard.writeText(emails.split(",").join(", ")); } catch (e) {}
    location.href = "mailto:?bcc=" + encodeURIComponent(emails) + "&subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
    toast("Opening your email app. The addresses are also copied, in case it doesn't open.");
  }
  actions["mail-group"] = function (el) {
    var emails = el.getAttribute("data-emails"), list = emails.split(",");
    var old = document.getElementById("mail-dialog"); if (old) old.remove();
    var dlg = document.createElement("dialog");
    dlg.id = "mail-dialog"; dlg.className = "mail-dialog";
    dlg.innerHTML =
      '<form method="dialog" class="form">' +
        "<h2>" + esc(el.textContent.replace(/\s*\(\d+\)\s*$/, "")) + "</h2>" +
        '<p class="small soft">To ' + list.length + (list.length === 1 ? " parent" : " parents") + ", in BCC (they can't see each other)." +
          '<details class="disclose"><summary>Who</summary><span class="small muted">' + esc(list.join(", ")) + "</span></details></p>" +
        '<label class="field"><span>Subject</span><input type="text" name="subject" required maxlength="200" value="' + esc(el.getAttribute("data-subject")) + '"></label>' +
        '<label class="field"><span>Message</span><textarea name="body" rows="11" required>' + esc(el.getAttribute("data-body")) + "</textarea></label>" +
        '<p class="form-status" aria-live="polite"></p>' +
        '<div class="row">' +
          '<button class="btn btn--primary" type="submit" value="send">' + icon("chat") + "Send now</button>" +
          '<button class="btn btn--ghost" type="button" data-x="app">Use my email app</button>' +
          '<button class="btn btn--ghost" type="button" data-x="close">Cancel</button>' +
        "</div>" +
      "</form>";
    document.body.appendChild(dlg);
    var form = dlg.querySelector("form"), status = dlg.querySelector(".form-status");
    var val = function (n) { return form.elements[n].value.trim(); };
    dlg.querySelector('[data-x="close"]').onclick = function () { dlg.close(); dlg.remove(); };
    dlg.querySelector('[data-x="app"]').onclick = function () { openMailApp(emails, val("subject"), val("body")); dlg.close(); dlg.remove(); };
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var btn = form.querySelector('[type="submit"]');
      btn.disabled = true; status.textContent = "Sending…"; status.classList.remove("is-error");
      try {
        var res = await D.sendGroupEmail(list, val("subject"), val("body"));
        dlg.close(); dlg.remove();
        toast("Sent to " + res.sent + (res.sent === 1 ? " parent" : " parents") + (res.demo ? " (demo: nothing really sent)." : "."));
      } catch (err) {
        btn.disabled = false;
        status.classList.add("is-error");
        status.textContent = err.notConfigured
          ? "Sending from the portal isn't switched on yet. Use your email app for now."
          : "Couldn't send: " + err.message;
      }
    });
    dlg.showModal();
  };
  // coach: take a boy off a session's list (his reply is deleted; he can sign up again)
  actions["rsvp-remove"] = async function (el) {
    if (!confirm("Remove " + el.getAttribute("data-name") + " from this session's list?")) return;
    await D.remove("rsvps", el.getAttribute("data-id"));
    toast(el.getAttribute("data-name") + " removed from the list.");
    render();
  };
  // coach: remove a registered boy and everything recorded for him
  actions["boy-remove"] = async function (el) {
    var name = el.getAttribute("data-name");
    if (!confirm("Remove " + name + " from the programme? His registration, session replies, attendance and his own login (if he has one) will be deleted. This can't be undone.")) return;
    await D.remove("students", el.getAttribute("data-id"));
    toast(name + " has been removed.");
    render();
  };
  actions["view-as-exit"] = function () { setViewAs(null); go("#/home"); };
  actions["sign-out"] = async function () {
    setViewAs(null);
    await D.signOut();
    state.activeBoy = null;
    go("#/");
  };
  actions["demo-reset"] = function () {
    if (!confirm("Reset all demo data? Anything you added will be cleared.")) return;
    D.reset(); state.activeBoy = null;
    go("#/");
    toast("Demo data reset.");
  };

  /* ======================================================================
     Router
     ====================================================================== */
  var FAMILY_VIEWS, COACH_VIEWS;

  async function render() {
    actions = { "mail-group": actions["mail-group"], "rsvp-remove": actions["rsvp-remove"], "boy-remove": actions["boy-remove"], "view-as-pick": actions["view-as-pick"], "view-as-exit": actions["view-as-exit"], "sign-out": actions["sign-out"], "demo-reset": actions["demo-reset"], "cal-ics": actions["cal-ics"], "cal-series": actions["cal-series"] };
    var r = parseHash();
    state.me = D.me();
    renderChrome(r.path);
    var where = (state.me ? "in:" : "out:") + r.path;
    if (where !== state.lastPath) window.scrollTo(0, 0);
    setScene(state.me && r.path !== "welcome" ? r.path : (({ signin: 1, register: 1, forgot: 1 }[r.path]) ? "landing" : "marketing"));
    // random weather over the scenery on every page, the portal included (weather.js)
    if (window.ZWeather) ZWeather.start();
    state.lastPath = where;

    if (r.path === "welcome") return viewMarketing();   // the main page, even when signed in (the logo links here)
    if (!state.me) {
      if ({ signin: 1, register: 1, forgot: 1 }[r.path]) return viewLanding(r);
      return viewMarketing();
    }
    if (!state.me.profile) {
      $main.innerHTML = '<div class="card"><h1>Almost there</h1><p>Your account exists but its profile is missing. Please contact the coaches.</p></div>';
      return;
    }
    if (realRole() !== "coach" && portalClosed()) return viewComingSoon();
    var views = viewRole() === "coach" ? COACH_VIEWS : FAMILY_VIEWS;
    var view = views[r.path] || views.home;
    $main.innerHTML = '<div class="loading">Loading…</div>';
    try {
      await view(r.params);
    } catch (err) {
      console.error(err);
      $main.innerHTML = '<div class="card"><h1>Something went wrong</h1><p class="soft">' + esc(err.message || err) +
        '</p><button class="btn" type="button" data-action="retry">Try again</button></div>';
      actions.retry = render;
    }
  }

  /* ======================================================================
     Member portal coming soon (while programme.portalOpen is false)
     ====================================================================== */
  function viewComingSoon(opts) {
    opts = opts || {};
    var head = opts.checkEmail ? "Check your email"
      : opts.names ? "Thank you, " + esc(opts.names) + (opts.many ? " are" : " is") + " registered"
      : "Member portal coming soon";
    var body = opts.checkEmail
      ? "<p class=\"soft\">We've sent a confirmation link to <strong>" + esc(opts.checkEmail) + "</strong>. Please click it to confirm your email address.</p>"
      : opts.names
        ? "<p class=\"soft\">We look forward to seeing " + (opts.many ? "them" : "him") + " on a Monday evening at " + esc((P.locations || [])[0] || "") + ".</p>"
        : "<p class=\"soft\">Thank you for registering.</p>";
    $main.innerHTML =
      publicHeader("home") +
      '<div class="card card--strong soon-card">' +
        '<img src="assets/img/logo.webp?v=9" alt="" width="720" height="830">' +
        "<h1>" + head + "</h1>" + body +
        '<p class="soon-note">' + SOON_TEXT + " We'll let you know as soon as it opens. You'll sign in with the email and password you registered with.</p>" +
        (state.me ? '<button class="btn btn--sm" type="button" data-action="sign-out">Sign out</button>' : '<a class="btn btn--sm" href="#/">Back to the home page</a>') +
      "</div>";
  }

  /* ======================================================================
     Landing: sign in / register
     ====================================================================== */
  function boyBlock(i) {
    var years = (P.yearGroups || []).map(function (y) { return '<option value="' + y + '">Year ' + y + "</option>"; }).join("");
    return (
      '<fieldset class="boy-block" data-boy>' +
        "<legend>Boy " + (i + 1) + "</legend>" +
        (i > 0 ? '<button type="button" class="btn btn--ghost btn--sm remove-boy" data-action="remove-boy">Remove</button>' : "") +
        '<div class="cols-2">' +
          '<label class="field"><span>First name <span class="req">*</span></span><input type="text" name="first_name" required autocomplete="off"></label>' +
          '<label class="field"><span>Last name <span class="req">*</span></span><input type="text" name="last_name" required autocomplete="off"></label>' +
        "</div>" +
        '<div class="cols-2">' +
          '<label class="field"><span>School year <span class="req">*</span></span><select name="year_group" required><option value="">Choose…</option>' + years + "</select></label>" +
          '<label class="field"><span>Date of birth</span><input type="date" name="date_of_birth"></label>' +
        "</div>" +
        '<label class="field"><span>School</span><input type="text" name="school"></label>' +
        '<label class="field"><span>Medical needs or allergies</span><textarea name="medical_notes" rows="2" placeholder="e.g. asthma — inhaler in bag. Leave blank if none."></textarea></label>' +
        '<label class="check"><input type="checkbox" name="photo_consent"> I consent to photos of my son being used in programme updates.</label>' +
      "</fieldset>"
    );
  }

  function publicHeader(cta) {
    return (
      '<header class="site-top"><div class="site-top__inner">' +
        '<a class="brand" href="#/" aria-label="' + esc(P.name) + '"><img class="brand__logo" src="assets/img/logo-small.png?v=7" alt="" width="40" height="40">' +
          '<span class="brand__word">' + esc(P.name) + "</span></a>" +
        (cta === "home" ? '<a class="btn btn--sm" href="#/">← Home</a>'
          : portalClosed() ? '<a class="btn btn--sm btn--primary" href="#/register">Register your son</a>'
          : '<a class="btn btn--sm btn--primary" href="#/signin">Member sign in</a>') +
      "</div></header>"
    );
  }

  // Drive the wrestlers from the scroll position through `track`: 0 as it
  // reaches the top of the screen, 1 as its end leaves the bottom. Each svg
  // in `stages` is played by its own engine (ZWrestle). onT gets
  // the same progress, for pages that pace other things to it.
  function wireWrestle(stages, track, onT) {
    stages = stages.filter(function (st) { return st.svg && st.engine; });
    if (!stages.length || !track) return;
    stages.forEach(function (st) { st.engine.init(st.svg); if (st.viewBox) st.svg.setAttribute("viewBox", st.viewBox); });
    var onScroll = function () {
      if (!document.body.contains(track)) { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); return; }
      var r = track.getBoundingClientRect(), total = r.height - window.innerHeight;
      var t = total > 0 ? Math.max(0, Math.min(1, -r.top / total)) : 0;
      stages.forEach(function (st) { st.engine.frame(st.svg, t); });
      if (onT) onT(t);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    onScroll();
  }

  function landingFacts() {
    var first = (P.schedule || [])[0];
    return {
      days: (P.schedule || []).map(function (x) { return ["Sundays","Mondays","Tuesdays","Wednesdays","Thursdays","Fridays","Saturdays"][x.day]; }).join(" & "),
      time: first ? time12(first.start) + "–" + time12(first.end) : "",
      where: (P.locations || []).join(" / "),
    };
  }
  function lpFoot() {
    return '<footer class="lp-foot"><img src="assets/img/logo-small.png?v=7" width="64" height="64" alt="">' +
      "<span>" + esc(P.name) + "</span><span class=\"soft\">" + esc((P.values || []).join(" · ")) + "</span>" +
      '<span class="soft">改善 · kaizen</span></footer>';
  }

  // The public landing page: one big statement beside the wrestlers, then
  // open, card-free sections with large type.
  function viewMarketing() {
    var F = landingFacts();
    var lines = ["Strong in body.", "Firm in faith.", "Sharp in mind."];
    $main.innerHTML =
      '<div class="lpA">' +
      '<section class="lpA-track"><div class="lpA-pin">' +
        '<div class="lpA-brand">' +
          '<div class="lpA-kaizen" title="Kaizen: continual improvement"><p class="kaizen" lang="ja">改善</p></div>' +
          '<img class="lpA-mark" src="assets/img/logo.webp?v=9" width="720" height="830" alt="' + esc(P.name) + '">' +
        "</div>" +
        '<div class="lpA-copy">' +
          '<h1 class="lpA-h1">' + lines.map(function (l, i) { return '<span data-line="' + i + '">' + l + "</span>"; }).join("") + "</h1>" +
          '<p class="lpA-lede">' + "Weekly coaching sessions for our Mahdawi youth.</p>" +
          '<div class="row lpA-actions"><a class="btn btn--primary" href="#/register">Register your son</a>' + (portalClosed() ? '<span class="lpA-soon">Member portal coming soon</span>' : (state.me ? '<a class="btn btn--ghost" href="#/home">Go to your portal</a>' : '<a class="btn btn--ghost" href="#/signin">Member sign in</a>')) + "</div>" +
        "</div>" +
        '<div class="lpA-stage">' +
          '<svg class="lpA-anim" aria-hidden="true"></svg>' +
        "</div>" +
        '<button type="button" class="lpA-cue" data-action="lp-more"><span>Scroll to find out more</span><i aria-hidden="true"></i></button>' +
      "</div></section>" +

      '<section class="lpA-sec"><p class="lpA-kicker">Our purpose</p>' +
        '<p class="lpA-quote">Creating a movement of youth ready for the reappearance of <em>The Awaited Saviour</em></p></section>' +

      '<section class="lpA-sec lpA-info">' +
        (P.initiative ? '<div class="lpA-initiative"><p class="lpA-kicker">Our first initiative</p><h2 class="lpA-h2">' + esc(P.initiative) + "</h2>" +
          '<p class="lpA-purpose"><span class="lpA-kicker">The purpose of this initiative</span>To create a group of young men who are <em>disciplined, resilient and talented</em>, through holistic growth, brotherhood and mentorship.</p></div>' : "") +
        '<div class="lpA-facts">' + [["users", "Who", "Boys, Years 7–11"], ["calendar", "When", F.days], ["clock", "Time", F.time], ["pin", "Where", F.where]].map(function (f) {
          return '<div class="lpA-fact">' + icon(f[0]) + '<div><p class="lpA-kicker">' + f[1] + "</p><p>" + esc(f[2]) + "</p></div></div>";
        }).join("") + "</div>" +
        ((P.evening || []).length ? '<div class="lpA-evening">' + P.evening.map(function (e) {
          return '<div class="lpA-part"><p class="lpA-kicker">' + esc(e.part) + '</p><h3>' + esc(e.name) + '</h3><p class="soft">' + esc(e.text) + "</p></div>";
        }).join("") + "</div>" : "") +
        '<div class="lpA-growth">' + [["physical", "Physical"], ["spiritual", "Spiritual"], ["emotional", "Emotional"], ["intellectual", "Intellectual"]].map(function (g) {
          return '<div class="lpA-grow"><span class="lpA-grow__icon">' + icon(g[0]) + "</span><span>" + g[1] + "</span></div>";
        }).join("") + "</div></section>" +

      '<section class="lpA-sec lpA-cta"><h2 class="lpA-h2 lpA-values">' + (P.values || []).map(function (v) { return "<span>" + esc(v) + "</span>"; }).join(" ") + "</h2>" +
        '<a class="btn btn--primary" href="#/register">Join Project Dhulfiqar</a></section>' +
      "</div>" + lpFoot();
    if (window.ZSmoke) ZSmoke.start($main.querySelector(".lpA-mark"));
    var spans = $main.querySelectorAll(".lpA-h1 span");
    wireWrestle([
      { svg: $main.querySelector("svg.lpA-anim"), engine: window.ZWrestle, viewBox: "38 44 168 150" },   // frame the drawn action closely
    ], $main.querySelector(".lpA-track"), function (t) {
      spans.forEach(function (sp, i) { sp.classList.toggle("is-on", t >= i * 0.33 - 0.01); });
      var cue = $main.querySelector(".lpA-cue"); if (cue) cue.classList.toggle("is-gone", t > 0.12);
    });
    actions["lp-more"] = function () {
      var next = $main.querySelector(".lpA-track + .lpA-sec");
      if (next) next.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    };
  }

  function viewLanding(r) {
    var tab = r.path === "register" ? "register" : r.path === "forgot" ? "forgot" : "signin";
    var auth;
    var down = state.offline ? '<p class="form-status is-error" style="margin:0 0 1rem">The members\' area can\'t be reached right now. Please try again a little later.</p>' : "";
    if (tab === "register") {
      auth =
        "<h2>Register your son</h2>" +
        '<p class="small muted">A parent or guardian creates the account. You can add brothers too.</p>' +
        '<form class="form" id="register-form" novalidate>' +
          '<div class="reg-grid">' +
          "<fieldset><legend>Parent / guardian</legend>" +
            '<label class="field"><span>Full name <span class="req">*</span></span><input type="text" name="parent_name" required autocomplete="name"></label>' +
            '<div class="cols-2">' +
              '<label class="field"><span>Email <span class="req">*</span></span><input type="email" name="email" required autocomplete="email"></label>' +
              '<label class="field"><span>Mobile <span class="req">*</span></span><input type="tel" name="phone" required autocomplete="tel"></label>' +
            "</div>" +
            '<div class="cols-2">' +
              '<label class="field"><span>Emergency contact (if not you)</span><input type="text" name="emergency_name" placeholder="Name"></label>' +
              '<label class="field"><span>Emergency contact number</span><input type="tel" name="emergency_phone"></label>' +
            "</div>" +
          "</fieldset>" +
          '<div class="reg-boys"><div id="boys">' + boyBlock(0) + "</div>" +
          '<button type="button" class="btn btn--sm" data-action="add-boy">' + icon("plus") + "Add a brother</button></div>" +
          "</div>" +
          '<fieldset class="reg-account"><legend>Account</legend>' +
            '<label class="field"><span>Password <span class="req">*</span></span><input type="password" name="password" required minlength="8" autocomplete="new-password"><small>At least 8 characters.' + (portalClosed() ? " You'll use this to sign in when the member portal opens." : "") + "</small></label>" +
            '<div class="disclaimer" role="note"><p class="label">Physical activity disclaimer</p>' +
              "<p>" + esc(P.initiative || "Our sessions") + " is a contact sport. Like any physical activity, it carries a risk of injury, including sprains, strains, bruising and, rarely, more serious injury. " +
              "Sessions are led by an experienced coach, with a warm-up and close supervision, but injuries can still happen.</p>" +
              "<p>By registering, you confirm that your son is fit and healthy enough to take part, that you have told us above about any medical condition, injury or allergy, and that you will tell the coaches if this changes. " +
              "Your son should stop and tell a coach straight away if he feels unwell or is hurt.</p>" +
              "<p>You accept that your son takes part at his own risk, and that " + esc(P.name) + " and its coaches are not responsible for injury, loss or damage, except where caused by our negligence.</p></div>" +
            '<label class="check"><input type="checkbox" name="agree_risk" required> I have read the physical activity disclaimer and accept the risks of taking part.</label>' +
            '<label class="check"><input type="checkbox" name="agree_values" required> My son agrees to uphold the programme values: ' + esc((P.values || []).join(", ")) + ".</label>" +
            '<label class="check"><input type="checkbox" name="agree_medical" required> I confirm the details above are correct and consent to first aid being given if needed.</label>' +
          "</fieldset>" +
          '<button class="btn btn--primary btn--block" type="submit">Create account</button>' +
          '<p class="form-status" aria-live="polite"></p>' +
          (portalClosed() ? '<p class="small muted" style="text-align:center">' + SOON_TEXT + "</p>"
            : '<p class="small muted" style="text-align:center">Already registered? <a href="#/signin">Sign in</a></p>') +
        "</form>";
    } else if (tab === "forgot") {
      auth =
        "<h2>Reset your password</h2>" +
        '<form class="form" id="forgot-form">' +
          '<label class="field"><span>Email</span><input type="email" name="email" required autocomplete="email"></label>' +
          '<button class="btn btn--primary btn--block" type="submit">Send reset link</button>' +
          '<p class="form-status" aria-live="polite"></p>' +
          '<p class="small muted" style="text-align:center"><a href="#/signin">Back to sign in</a></p>' +
        "</form>";
    } else {
      auth =
        "<h2>Sign in</h2>" +
        '<form class="form" id="signin-form">' +
          '<label class="field"><span>Email or username</span><input type="text" name="email" required autocomplete="username" autocapitalize="none" spellcheck="false"></label>' +
          '<label class="field"><span>Password</span><input type="password" name="password" required autocomplete="current-password"></label>' +
          '<button class="btn btn--primary btn--block" type="submit">Sign in</button>' +
          '<p class="form-status" aria-live="polite"></p>' +
          '<div class="row row--between small"><a href="#/forgot">Forgot password?</a><a href="#/register">New here? Register</a></div>' +
        "</form>" +
        (D.mode === "demo"
          ? '<hr class="divider"><p class="label">Or have a look around first</p>' +
            '<div class="grid" style="grid-template-columns:1fr 1fr">' +
              '<button class="btn" type="button" data-action="demo-as" data-role="family">As a family</button>' +
              '<button class="btn" type="button" data-action="demo-as" data-role="coach">As a coach</button>' +
            "</div>"
          : "") +
        (P.contactEmail ? '<p class="small muted" style="margin-top:1rem">Questions? <a href="mailto:' + esc(P.contactEmail) + '">' + esc(P.contactEmail) + "</a></p>" : "");
    }

    $main.innerHTML =
      publicHeader("home") +
      '<div class="login' + (tab === "register" ? " login--wide" : "") + '">' +
        '<section class="card card--strong auth-card" aria-label="Account">' + down + auth + "</section>" +
        (tab === "register" ? "" :
        '<section class="login-brand">' +
          '<h1><img class="login-brand__logo" src="assets/img/logo.webp?v=9" width="720" height="830" alt="' + esc(P.name) + '"></h1>' +
          '<p class="kaizen" lang="ja" title="Kaizen: continual improvement">改善</p>' +
        "</section>") +
      "</div>";

    actions["demo-as"] = async function (el) {
      await D.loginAs(el.getAttribute("data-role"));
      go("#/home");
    };
    actions["add-boy"] = function () {
      var wrap = document.getElementById("boys");
      wrap.insertAdjacentHTML("beforeend", boyBlock(wrap.children.length));
    };
    actions["remove-boy"] = function (el) {
      el.closest("[data-boy]").remove();
      Array.prototype.forEach.call(document.querySelectorAll("#boys legend"), function (lg, i) { lg.textContent = "Boy " + (i + 1); });
    };

    onSubmit(document.getElementById("signin-form"), async function (f) {
      var login = String(f.email || "").trim().toLowerCase();
      await D.signIn(login.indexOf("@") === -1 ? login + SON_DOMAIN : login, f.password);
      go("#/home");
    });

    onSubmit(document.getElementById("forgot-form"), async function (f, form) {
      await D.resetPassword(f.email);
      var s = form.querySelector(".form-status");
      s.textContent = D.mode === "demo" ? "Demo mode doesn't send emails — the demo password is demo1234." : "If that email is registered, a reset link is on its way.";
      s.className = "form-status is-ok";
    });

    onSubmit(document.getElementById("register-form"), async function (f, form) {
      if (!form.checkValidity()) {
        var bad = form.querySelector(":invalid");
        if (bad) bad.focus();
        throw new Error(bad && bad.type === "checkbox" ? "Please tick the agreements to continue." : "Please fill in the highlighted fields.");
      }
      if (f.password.length < 8) throw new Error("Password must be at least 8 characters.");
      var boys = Array.prototype.map.call(form.querySelectorAll("[data-boy]"), function (block) {
        var get = function (n) { var el = block.querySelector('[name="' + n + '"]'); return el.type === "checkbox" ? el.checked : el.value.trim(); };
        return {
          first_name: get("first_name"), last_name: get("last_name"),
          year_group: Number(get("year_group")), date_of_birth: get("date_of_birth") || null,
          school: get("school"), medical_notes: get("medical_notes"),
          emergency_name: f.emergency_name || f.parent_name, emergency_phone: f.emergency_phone || f.phone,
          photo_consent: get("photo_consent"),
        };
      });
      var res = await D.signUp({ email: f.email, password: f.password, parent_name: f.parent_name, phone: f.phone, boys: boys });
      if (portalClosed()) {
        var first = boys.map(function (b) { return b.first_name; }).filter(Boolean);
        var names = first.length > 1 ? first.slice(0, -1).join(", ") + " and " + first[first.length - 1] : first[0] || "your son";
        if (res.needsConfirmation) return viewComingSoon({ checkEmail: f.email });
        await D.signOut(); state.me = null;
        window.scrollTo(0, 0);
        return viewComingSoon({ names: names, many: first.length > 1 });
      }
      if (res.needsConfirmation) {
        $main.innerHTML = '<div class="card" style="max-width:520px;margin:2rem auto;text-align:center">' +
          '<img src="assets/img/logo.webp?v=9" alt="" width="160" height="160" style="margin:0 auto .5rem;width:160px;height:auto">' +
          "<h1>Check your email</h1><p class=\"soft\">We've sent a confirmation link to <strong>" + esc(f.email) +
          "</strong>. Click it to finish setting up your account, then sign in.</p></div>";
        return;
      }
      toast("Welcome to " + P.name + "!");
      go("#/home");
    });
  }

  /* ======================================================================
     FAMILY screens
     ====================================================================== */
  function boySwitcher(boys) {
    if (!boys.length) return "";
    if (!boys.some(function (b) { return b.id === state.activeBoy; })) state.activeBoy = boys[0].id;
    if (boys.length < 2) return "";
    actions["pick-boy"] = function (el) { state.activeBoy = el.getAttribute("data-id"); render(); };
    return '<div class="tabs" role="group" aria-label="Choose which son">' + boys.map(function (b) {
      return '<button type="button" data-action="pick-boy" data-id="' + esc(b.id) + '" aria-pressed="' + (b.id === state.activeBoy) + '">' + esc(b.first_name) + "</button>";
    }).join("") + "</div>";
  }
  function noBoys() {
    return '<div class="empty">No boys on this account yet. <a href="#/account">Add one in Account</a>.</div>';
  }

  /* ---- family page 1: upcoming sessions ---------------------------------
     Each session shows one of three states for the chosen son: confirm
     attendance, then pay, then confirmed and paid. Tapping a session opens
     its timetable and what to bring. */
  // Payments are switched off site-wide while programme.payments is false: no prices,
  // pay buttons or payment pages. Turn it back on in config.js.
  function paymentsOn() { return P.payments !== false; }
  function payLinksReady() { return D.mode === "demo" || !!(CFG.stripe && (CFG.stripe.sessionLink || CFG.stripe.monthLink)); }
  function sessionStep(boy, date, d) {
    var r = rsvpOf(boy, date, d), cov = coverage(boy, date, d);
    return { r: r, cov: cov, step: !r || !r.going ? 0 : (!paymentsOn() || cov.paid) ? 2 : 1 };
  }
  function sessionCard(u, d, boy, open) {
    var plan = planFor(u.date, d.sessions);
    var tt = plan && plan.timetable && plan.timetable.length ? plan.timetable : null;
    var st = sessionStep(boy, u.date, d);
    var key = ' data-boy="' + esc(boy.id) + '" data-date="' + esc(u.date) + '"';
    var id = "sess-" + u.date;
    var status;
    if (st.step === 0) {
      status = (st.r && !st.r.going ? badge("Not coming this week", "mute") : "") +
        '<button class="btn btn--primary" type="button" data-action="rsvp-yes"' + key + ">" + icon("check") + "Confirm attendance</button>" +
        (st.r && !st.r.going ? "" : '<button class="btn btn--ghost" type="button" data-action="rsvp-no"' + key + ">Not coming this week</button>");
    } else if (st.step === 1) {
      status = badge("Attendance confirmed", "ok") +
        (payLinksReady()
          ? '<button class="btn btn--primary" type="button" data-action="pay" data-kind="session"' + key + ">Pay here · " + money(P.prices.sessionPence) + "</button>"
          : '<span class="small soft">Please pay the coaches on the night.</span>');
    } else {
      status = paymentsOn() ? badge("Attendance confirmed and paid", "ok") + '<span class="small soft">' + esc(st.cov.text) + "</span>" : badge("Attendance confirmed", "ok");
    }
    return (
      '<article class="card sess' + (open ? " is-open" : "") + '" id="' + id + '">' +
        '<button type="button" class="sess__head" data-action="sess-toggle" data-target="' + id + '" aria-expanded="' + !!open + '" aria-controls="' + id + '-body">' +
          '<span class="sess__when">' + esc(whenLabel(u)) + "</span>" +
          '<span class="sess__meta">' + icon("clock") + esc(time12(u.slot.start) + " to " + time12(u.slot.end)) + " · " + esc(plan ? plan.location : (P.locations || []).join(" or ")) + "</span>" +
          (plan && plan.title ? '<span class="sess__theme">' + esc(plan.title) + "</span>" : "") +
          '<span class="sess__chev" aria-hidden="true"></span>' +
        "</button>" +
        '<div class="sess__status">' + status + "</div>" +
        (d.bookings ? (paidFor(boy, u.date, d) ? '<p class="sess__paid">' + icon("check") + "<span>Paid for this session</span></p>"
          : '<p class="sess__paid sess__paid--no">' + icon("card") + '<span>Not paid yet. Book and pay at <a href="https://hujj.at/ahy" target="_blank" rel="noopener">hujj.at/ahy</a>.</span></p>') : "") +
        '<p class="sess__reg">' + icon("users") + '<span>All participants should have already registered via <a href="https://hujj.at/ahy" target="_blank" rel="noopener">hujj.at/ahy</a>.</span></p>' +
        '<div class="sess__body" id="' + id + '-body"' + (open ? "" : " hidden") + ">" +
          '<div class="plan-grid">' +
            '<div><p class="label">Timetable</p>' + (tt ? timetableHtml(tt) : timetableHtml(P.defaultTimetable || []) + '<p class="small muted">The usual evening. The coaches will add the plan for this one nearer the time.</p>') + "</div>" +
            '<div><p class="label">What to bring</p>' + bringHtml(plan, u.date) + "</div>" +
          "</div>" +
          calButtons(u, plan) +
          (st.step === 1 && payLinksReady() ? '<p class="small soft" style="margin:.6rem 0 0">Coming every week? The <a href="#/account?pay=1">monthly pass</a> covers every session in the month for ' + money(P.prices.monthPence) + ".</p>" : "") +
          (st.step
            ? '<div class="sess__cancel"><button class="linklike small" type="button" data-action="rsvp-no"' + key + ">Can't make it after all?</button></div>"
            : "") +
        "</div>" +
      "</article>"
    );
  }
  function pastRecap(s) {
    return (
      '<div class="past-item">' +
        '<div class="card__meta"><span>' + esc(fmtDate(s.date, true)) + "</span>" + (s.location ? "<span>" + esc(s.location) + "</span>" : "") + "</div>" +
        "<h3>" + esc(s.title) + "</h3>" +
        (s.pillars && s.pillars.length ? '<div style="margin:.3rem 0 .5rem">' + pillarChips(s.pillars) + "</div>" : "") +
        (s.recap ? '<p class="recap__body">' + esc(s.recap) + "</p>" : '<p class="muted small">The coaches haven\'t written this one up yet.</p>') +
        ((s.takeaways || []).length ? '<p class="label" style="margin-top:.8rem">Worth remembering</p><ul class="takeaways">' +
          s.takeaways.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul>" : "") +
      "</div>"
    );
  }

  async function familyHome() {
    var d = await load(["students", "sessions", "attendance", "payments", "rsvps", "bookings", "notices"]);
    var boys = d.students;
    var switcher = boySwitcher(boys);
    var boy = boys.find(function (b) { return b.id === state.activeBoy; }) || boys[0];
    var coming = upcomingDates(6);
    var past = d.sessions.filter(function (s) { return s.published && isPast(s); });

    $main.innerHTML =
      '<div class="page-head"><div><h1>Upcoming sessions</h1><p class="sub">' +
        (boy ? (viewRole() === "son" ? "Confirm which sessions you're coming to. Tap a session to see the timetable and what to bring." : "Confirm which sessions " + esc(boy.first_name) + " is coming. Tap a session to see the timetable and what to bring.") : "") + "</p></div>" +
        '<div class="row">' + switcher + '<button type="button" class="btn btn--sm" data-action="cal-series">' + icon("calendar") + "Add every session to my calendar</button></div></div>" +
      sayingOfTheDay() +
      familyNotices(d.notices) +
      (boy
        ? '<div class="stack">' + coming.map(function (u, i) { return sessionCard(u, d, boy, i === 0); }).join("") + "</div>"
        : noBoys()) +
      '<details class="card past-drop"><summary><span>Past sessions</span><span class="badge badge--mute">' + past.length + "</span></summary>" +
        (past.length ? '<div class="past-list">' + past.map(pastRecap).join("") + "</div>" : '<p class="muted small" style="margin:.8rem 0 0">No sessions yet. Recaps appear here after each one.</p>') +
      "</details>";

    actions["sess-toggle"] = function (el) {
      var card = document.getElementById(el.getAttribute("data-target"));
      var body = card && card.querySelector(".sess__body");
      if (!body) return;
      body.hidden = !body.hidden;
      card.classList.toggle("is-open", !body.hidden);
      el.setAttribute("aria-expanded", String(!body.hidden));
    };
    bindFamilyAttendance();
    bindPay(d);
  }

  /* A formal confirmation that a boy is signed up for an evening and it's paid. */
  async function viewConfirmation(params) {
    var d = await load(["students", "profiles", "sessions", "attendance", "payments", "rsvps"]);
    var boy = d.students.find(function (b) { return b.id === params.boy; }) || d.students[0];
    var u = upcomingDates(8).find(function (x) { return x.date === params.date; }) || upcomingDates(1)[0];
    if (!boy || !u) { $main.innerHTML = '<div class="empty">Nothing to confirm yet.</div>'; return; }
    var date = u.date;
    var plan = planFor(date, d.sessions);
    var parent = d.profiles.find(function (p) { return p.id === boy.family_id; }) || state.me.profile;
    var r = rsvpOf(boy, date, d), cov = coverage(boy, date, d);
    var signedUp = !!(r && r.going), ok = signedUp && (cov.paid || !paymentsOn());
    var row = function (k, v) { return "<div><dt>" + esc(k) + "</dt><dd>" + v + "</dd></div>"; };

    $main.innerHTML =
      '<div class="confirmation card card--strong">' +
        '<div class="confirmation__head">' +
          '<img src="assets/img/logo-small.png?v=7" alt="" width="72" height="72">' +
          '<div><p class="label">Booking confirmation' + (P.initiative ? " · " + esc(P.initiative) : "") + "</p><h1>" + (ok ? (paymentsOn() ? "Signed up and paid" : "Signed up") : "Not confirmed yet") + "</h1></div>" +
          (ok ? badge("Confirmed", "ok") : badge("Action needed", "warn")) +
        "</div>" +
        '<dl class="confirmation__grid">' +
          row("Name", esc(fullName(boy)) + ", Year " + esc(boy.year_group)) +
          row("Parent or guardian", esc(parent.parent_name || parent.email || "")) +
          row("Session", esc(plan && plan.title ? plan.title : P.name + " session")) +
          row("Date", esc(fmtDate(date, true))) +
          row("Time", esc(time12(u.slot.start) + " to " + time12(u.slot.end))) +
          row("Place", esc(plan ? plan.location : (P.locations || []).join(" or "))) +
          row("Attending", signedUp ? "Yes, confirmed by " + esc(firstWord(parent.parent_name) || "parent") + " on " + esc(fmtStamp(r.updated_at)) : esc(r ? "No, not coming" : "Not confirmed yet")) +
          (paymentsOn() ? row("Payment", esc(cov.text)) : "") +
          row("Reference", "<strong>" + esc(bookingRef(boy, date)) + "</strong>") +
          row("Member since", esc(fmtDate(registeredOn(boy), true))) +
        "</dl>" +
        (ok
          ? '<p class="confirmation__note">This confirms that ' + esc(boy.first_name) + " is signed up for this session" + (paymentsOn() ? " and it has been paid for" : "") + ". Show this page if asked.</p>"
          : '<p class="confirmation__note">To confirm this booking: ' +
              [!signedUp ? 'tell us he\'s coming on the <a href="#/sessions">Sessions</a> page' : "", !cov.paid && paymentsOn() ? 'pay on the <a href="#/payments">Payments</a> page' : ""].filter(Boolean).join(", and ") + ".</p>") +
        '<div class="row no-print"><button class="btn btn--primary" type="button" data-action="print">Print or save as PDF</button>' +
          '<a class="btn btn--ghost" href="#/sessions">Back to sessions</a></div>' +
      "</div>";
    actions.print = function () { window.print(); };
  }

  /* ---- family page 2: history -------------------------------------------
     The sessions the chosen son was at, the recap of each, and the feedback
     given or still to give. */
  function feedbackForm(sessionId, boyId) {
    var key = sessionId || "general", stars = "";
    for (var i = 5; i >= 1; i--) {
      stars += '<input type="radio" id="st-' + key + "-" + i + '" name="rating" value="' + i + '"><label for="st-' + key + "-" + i + '" title="' + i + " star" + (i > 1 ? "s" : "") + '">★</label>';
    }
    return (
      '<form class="form fb-form" data-session="' + esc(sessionId || "") + '" data-boy="' + esc(boyId || "") + '">' +
        '<div class="field"><span>Rating <span class="req">*</span></span><div class="stars">' + stars + "</div></div>" +
        '<label class="field"><span>What did he enjoy?</span><textarea name="enjoyed" rows="2"></textarea></label>' +
        '<label class="field"><span>What could be better?</span><textarea name="improve" rows="2"></textarea></label>' +
        '<label class="check"><input type="checkbox" name="anonymous"> Hide my name from the coaches</label>' +
        '<div><button class="btn btn--primary btn--sm" type="submit">Send feedback</button></div>' +
        '<p class="form-status" aria-live="polite"></p>' +
      "</form>"
    );
  }
  function feedbackShown(f) {
    return (
      '<div class="fb-given"><div class="row row--between"><span class="label" style="margin:0">Your feedback</span>' + starsStatic(f.rating) + "</div>" +
        (f.enjoyed ? '<p class="small" style="margin:.4rem 0 0"><strong>Enjoyed:</strong> ' + esc(f.enjoyed) + "</p>" : "") +
        (f.improve ? '<p class="small" style="margin:.2rem 0 0"><strong>Could be better:</strong> ' + esc(f.improve) + "</p>" : "") +
      "</div>"
    );
  }

  async function familyHistory() {
    var d = await load(["students", "sessions", "attendance", "feedback", "payments"]);
    var boys = d.students;
    var switcher = boySwitcher(boys);
    var boy = boys.find(function (b) { return b.id === state.activeBoy; }) || boys[0];
    if (!boy) { $main.innerHTML = '<div class="page-head"><div><h1>History</h1></div></div>' + noBoys(); return; }

    var present = {};
    d.attendance.forEach(function (a) { if (a.student_id === boy.id && a.present) present[a.session_id] = true; });
    var attended = d.sessions.filter(function (s) { return present[s.id]; });
    var given = function (s) { return d.feedback.find(function (f) { return f.session_id === s.id && f.student_id === boy.id; }); };
    var month = thisMonth(), st = payStatus(boy.id, month, d);
    var toGive = attended.filter(function (s) { return !given(s); }).length;

    var list = attended.map(function (s) {
      var fb = given(s);
      return (
        '<article class="card">' +
          '<div class="card__meta"><span>' + esc(fmtDate(s.date, true)) + "</span>" + (s.location ? "<span>" + esc(s.location) + "</span>" : "") + "</div>" +
          '<h2 style="margin:.2rem 0 .4rem">' + esc(s.title) + "</h2>" +
          (s.pillars && s.pillars.length ? '<div style="margin-bottom:.6rem">' + pillarChips(s.pillars) + "</div>" : "") +
          (s.recap ? '<details class="disclose"><summary>Read the recap</summary><div><p class="recap__body">' + esc(s.recap) + "</p></div></details>" : "") +
          '<hr class="divider">' +
          (fb ? feedbackShown(fb) : '<details class="disclose"><summary>Give feedback on this session</summary><div>' + feedbackForm(s.id, boy.id) + "</div></details>") +
        "</article>"
      );
    }).join("");

    $main.innerHTML =
      '<div class="page-head"><div><h1>History</h1><p class="sub">' + esc(boy.first_name) + "'s sessions and " + (viewRole() === "son" ? "his" : "your") + " feedback.</p></div>" + switcher + "</div>" +
      '<div class="card boy-card history-stats">' +
        '<div><div class="stat__num">' + attended.length + '</div><div class="stat__label">Sessions attended</div></div>' +
        '<div><div class="stat__num">' + st.attended + '</div><div class="stat__label">In ' + esc(monthLabel(month).split(" ")[0]) + "</div></div>" +
        '<div><div class="stat__num">' + toGive + '</div><div class="stat__label">Feedback to give</div></div>' +
        (window.ZGarden ? ZGarden.svg(boy.id, attendedEver(boy.id, d)) : "") +
      "</div>" +
      '<h2 class="section-title">Sessions attended</h2>' +
      (list ? '<div class="stack">' + list + "</div>" : '<div class="empty">No sessions yet. They appear here once ' + esc(boy.first_name) + " has been to one.</div>") +
      '<details class="card past-drop" style="margin-top:1.4rem"><summary><span>Anything else to tell the coaches?</span></summary><div style="margin-top:.9rem">' + feedbackForm(null, boy.id) + "</div></details>";

    Array.prototype.forEach.call($main.querySelectorAll(".fb-form"), function (form) {
      onSubmit(form, async function (f) {
        if (!f.rating) throw new Error("Pick a star rating.");
        await D.insert("feedback", {
          family_id: famId(), student_id: form.getAttribute("data-boy") || null, session_id: form.getAttribute("data-session") || null,
          rating: Number(f.rating), enjoyed: f.enjoyed, improve: f.improve, anonymous: f.anonymous,
        });
        toast("Thank you. Your feedback has been sent.");
        render();
      });
    });
  }

  /* ---- payments: shared by the session cards and the account page ------- */
  function bindPay(d) {
    actions.pay = async function (el) {
      var kind = el.getAttribute("data-kind"), boyId = el.getAttribute("data-boy");
      var sel = $main.querySelector('[data-month-for="' + boyId + '"]');
      var period = kind === "month" ? (sel ? sel.value : thisMonth()) : (el.getAttribute("data-date") || todayISO()).slice(0, 7);
      var amount = kind === "month" ? P.prices.monthPence : P.prices.sessionPence;
      if (D.mode === "demo") {
        if (!confirm("Demo mode: pretend to pay " + money(amount) + " by card?")) return;
        await D.insert("payments", { family_id: famId(), student_id: boyId, kind: kind, period: period, amount_pence: amount, method: "stripe", status: "paid" });
        toast("Demo payment recorded.");
        return render();
      }
      var link = kind === "month" ? CFG.stripe.monthLink : CFG.stripe.sessionLink;
      if (!link) throw new Error("That payment option isn't switched on yet. Please pay the coaches in person.");
      var url = new URL(link);
      url.searchParams.set("client_reference_id", boyId + "_" + period);
      url.searchParams.set("prefilled_email", state.me.user.email);
      location.href = url.toString();
    };
  }
  function paymentsSection(d, boys, focusBoy) {
    var month = thisMonth();
    var monthOpts = [0, 1].map(function (n) { var m = addMonths(month, n); return '<option value="' + m + '">' + esc(monthLabel(m)) + "</option>"; }).join("");
    var cards = boys.map(function (b) {
      var st = payStatus(b.id, month, d);
      return (
        '<div class="card' + (b.id === focusBoy ? " card--accent" : "") + '">' +
          '<div class="row row--between"><h3 style="margin:0">' + esc(b.first_name) + "</h3>" + payBadge(st) + "</div>" +
          '<p class="small muted" style="margin:.4rem 0 .9rem">' + esc(monthLabel(month)) + ": " + st.attended + " session" + (st.attended === 1 ? "" : "s") + " so far" +
            (st.monthPaid ? ", covered by the monthly pass." : ".") + "</p>" +
          (payLinksReady()
            ? '<div class="row"><select aria-label="Month for the monthly pass" data-month-for="' + esc(b.id) + '">' + monthOpts + "</select>" +
                '<button class="btn btn--primary btn--sm" type="button" data-action="pay" data-kind="month" data-boy="' + esc(b.id) + '">Monthly pass · ' + money(P.prices.monthPence) + "</button></div>" +
              '<p class="small soft" style="margin:.5rem 0 0">Covers every session in that month. Or pay ' + money(P.prices.sessionPence) + " per session from the Sessions page.</p>"
            : '<p class="small soft" style="margin:0">Online payment isn\'t switched on yet. Please pay the coaches in person.</p>') +
        "</div>"
      );
    }).join("");
    var names = byId(boys);
    var rows = d.payments.map(function (p) {
      return "<tr><td>" + esc(fmtStamp(p.created_at)) + "</td><td>" + esc(names[p.student_id] ? names[p.student_id].first_name : "—") + "</td><td>" +
        esc(p.kind === "month" ? "Monthly pass · " + monthLabel(p.period) : "Session · " + monthLabel(p.period)) + "</td><td>" +
        money(p.amount_pence) + (p.status === "refunded" ? " " + badge("Refunded", "mute") : "") + "</td><td>" + esc(methodLabel(p.method)) + "</td></tr>";
    }).join("");
    return (
      '<section id="payments"><h2 class="section-title">Payments</h2>' +
        '<p class="soft small" style="margin:-.4rem 0 1rem">' + money(P.prices.sessionPence) + " a session, or " + money(P.prices.monthPence) + " for the whole month.</p>" +
        (boys.length ? '<div class="grid grid-2">' + cards + "</div>" : "") +
        '<p class="label" style="margin-top:1.2rem">Payment history</p>' +
        (rows ? '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Son</th><th>For</th><th>Amount</th><th>Method</th></tr></thead><tbody>' + rows + "</tbody></table></div>"
              : '<div class="empty">No payments yet.</div>') +
      "</section>"
    );
  }

  /* ---- account (shared by families and coaches) ------------------------ */
  function boyEditForm(b) {
    var years = (P.yearGroups || []).map(function (y) { return '<option value="' + y + '"' + (Number(b.year_group) === y ? " selected" : "") + ">Year " + y + "</option>"; }).join("");
    return (
      '<form class="form boy-form" data-id="' + esc(b.id || "") + '">' +
        '<div class="cols-2">' +
          '<label class="field"><span>First name</span><input type="text" name="first_name" required value="' + esc(b.first_name) + '"></label>' +
          '<label class="field"><span>Last name</span><input type="text" name="last_name" required value="' + esc(b.last_name) + '"></label>' +
        "</div>" +
        '<div class="cols-2">' +
          '<label class="field"><span>School year</span><select name="year_group" required><option value="">Choose…</option>' + years + "</select></label>" +
          '<label class="field"><span>Date of birth</span><input type="date" name="date_of_birth" value="' + esc(b.date_of_birth || "") + '"></label>' +
        "</div>" +
        '<label class="field"><span>School</span><input type="text" name="school" value="' + esc(b.school) + '"></label>' +
        '<label class="field"><span>Medical needs or allergies</span><textarea name="medical_notes" rows="2">' + esc(b.medical_notes) + "</textarea></label>" +
        '<div class="cols-2">' +
          '<label class="field"><span>Emergency contact</span><input type="text" name="emergency_name" value="' + esc(b.emergency_name) + '"></label>' +
          '<label class="field"><span>Emergency number</span><input type="tel" name="emergency_phone" value="' + esc(b.emergency_phone) + '"></label>' +
        "</div>" +
        '<label class="check"><input type="checkbox" name="photo_consent"' + (b.photo_consent ? " checked" : "") + "> Photo consent</label>" +
        '<div class="row"><button class="btn btn--primary btn--sm" type="submit">' + (b.id ? "Save changes" : "Add boy") + "</button></div>" +
        '<p class="form-status" aria-live="polite"></p>' +
      "</form>"
    );
  }
  function boyRow(f) {
    return {
      first_name: f.first_name, last_name: f.last_name, year_group: Number(f.year_group),
      date_of_birth: f.date_of_birth || null, school: f.school, medical_notes: f.medical_notes,
      emergency_name: f.emergency_name, emergency_phone: f.emergency_phone, photo_consent: f.photo_consent,
    };
  }

  /* A son's own login, managed by his parent from Account. */
  function sonLoginBlock(b, prof) {
    if (prof) {
      return '<div class="son-login"><p class="small" style="margin:0">' + esc(b.first_name) + ' signs in with <strong>' + esc(loginLabel(prof.email)) + "</strong>.</p>" +
        '<button type="button" class="btn btn--ghost btn--sm" data-action="son-login-remove" data-id="' + esc(b.id) + '" data-name="' + esc(b.first_name) + '">Remove his login</button></div>';
    }
    return '<details class="disclose"><summary>Give ' + esc(b.first_name) + ' his own login</summary><div>' +
      '<form class="form son-login-form" data-id="' + esc(b.id) + '" data-name="' + esc(b.first_name) + '">' +
        '<p class="small soft" style="margin:0">He\'ll see his sessions, confirm his own attendance, see his history and give feedback. He can\'t change the family\'s details.</p>' +
        '<div class="cols-2">' +
          '<label class="field"><span>His email, or a username</span><input type="text" name="login" required autocapitalize="none" spellcheck="false" placeholder="e.g. ' + esc(String(b.first_name || "ali").toLowerCase().replace(/[^a-z0-9]/g, "")) + '.dhulfiqar"></label>' +
          '<label class="field"><span>Password for him</span><input type="text" name="password" required minlength="8" autocomplete="off"><small>At least 8 characters. Tell him it; he can change it later.</small></label>' +
        "</div>" +
        '<div><button class="btn btn--primary btn--sm" type="submit">Create his login</button></div><p class="form-status" aria-live="polite"></p>' +
      "</form></div></details>";
  }

  async function viewAccount(params) {
    var role = viewRole(), isCoach = role === "coach", isSon = role === "son", preview = previewing();
    var pd = isCoach ? null : await load(["students", "sessions", "attendance", "payments", "profiles"]);
    var boys = isCoach ? [] : pd.students;
    var p = preview ? (pd.profiles.find(function (x) { return x.id === state.viewAs.family; }) || {}) : state.me.profile;

    if (isSon) {
      var me = boys[0] || {};
      $main.innerHTML =
        '<div class="page-head"><div><h1>Account</h1><p class="sub">' + (preview ? "Viewing as " + esc(state.viewAs.name) : "Signed in as " + esc(loginLabel(state.me.user.email))) + "</p></div></div>" +
        '<div class="grid grid-2" style="align-items:start">' +
          '<div class="card"><h2>You</h2><p style="margin:0"><strong>' + esc(fullName(me)) + '</strong></p><p class="soft small" style="margin:.2rem 0 0">Year ' + esc(me.year_group) + "</p>" +
            '<p class="soft small">Your parent looks after your details. Ask them if anything needs changing.</p></div>' +
          (preview ? '<div class="card"><h2>Password</h2><p class="soft small" style="margin:0">' + esc(state.viewAs.name) + " changes his password here.</p></div>"
            : '<form class="card form" id="password-form"><h2>Password</h2>' +
                '<label class="field"><span>New password</span><input type="password" name="password" required minlength="8" autocomplete="new-password"></label>' +
                '<div><button class="btn btn--sm" type="submit">Change password</button></div>' +
                '<p class="form-status" aria-live="polite"></p></form>') +
        "</div>";
      var pf = document.getElementById("password-form");
      if (pf) onSubmit(pf, async function (f, form) {
        if (f.password.length < 8) throw new Error("Use at least 8 characters.");
        await D.updatePassword(f.password); form.reset();
        var st = form.querySelector(".form-status"); st.textContent = "Password changed."; st.className = "form-status is-ok";
      });
      return;
    }
    var sonLogins = {};
    (pd ? pd.profiles : []).forEach(function (x) { if (x.role === "son" && x.student_id) sonLogins[x.student_id] = x; });

    $main.innerHTML =
      '<div class="page-head"><div><h1>Account</h1><p class="sub">' + (preview ? "Viewing as " + esc(state.viewAs.name) : "Signed in as " + esc(state.me.user.email)) + "</p></div></div>" +
      (params.recover ? '<div class="card card--accent" style="margin-bottom:1rem">Choose a new password below to finish resetting it.</div>' : "") +
      '<div class="grid grid-2" style="align-items:start">' +
        '<div class="stack">' +
          (preview ? '<div class="card"><h2>Parent / guardian</h2><p style="margin:0"><strong>' + esc(p.parent_name || "—") + '</strong></p><p class="soft small" style="margin:.3rem 0 0">' + esc(p.phone || "") + "<br>" + esc(p.email || "") + "</p>" +
              '<p class="small muted">Their name, email and password are only changed by them.</p></div>' : "") +
          (preview ? "" : '<form class="card form" id="profile-form"><h2>' + (isCoach ? "Your details" : "Parent / guardian") + "</h2>" +
            '<label class="field"><span>Name</span><input type="text" name="parent_name" required value="' + esc(p.parent_name) + '"></label>' +
            '<label class="field"><span>Mobile</span><input type="tel" name="phone" value="' + esc(p.phone) + '"></label>' +
            '<div><button class="btn btn--primary btn--sm" type="submit">Save</button></div>' +
            '<p class="form-status" aria-live="polite"></p></form>' +
          '<form class="card form" id="email-form"><h2>Email</h2>' +
            '<p class="soft small" style="margin-top:-.3rem">You sign in with this address.</p>' +
            '<label class="field"><span>Email address</span><input type="email" name="email" required autocomplete="email" value="' + esc(state.me.user.email) + '"></label>' +
            '<div><button class="btn btn--sm" type="submit">Change email</button></div>' +
            '<p class="form-status" aria-live="polite"></p></form>' +
          '<form class="card form" id="password-form"><h2>Password</h2>' +
            '<label class="field"><span>New password</span><input type="password" name="password" required minlength="8" autocomplete="new-password"></label>' +
            '<div><button class="btn btn--sm" type="submit">Change password</button></div>' +
            '<p class="form-status" aria-live="polite"></p></form>') +
        "</div>" +
        (isCoach ? '<div class="card"><h2>Coach tools</h2><p class="soft">Plan sessions, write recaps, take the register and set homework in <a href="#/sessions">Sessions</a>. Keep the roster and payments in <a href="#/members">Members</a>.</p></div>' :
        '<div class="stack">' +
          '<h2 class="section-title" style="margin-top:0">Your sons</h2>' +
          boys.map(function (b) {
            return '<div class="card"><details class="disclose"><summary><strong>' + esc(fullName(b)) + "</strong> · Year " + esc(b.year_group) + "</summary><div>" + boyEditForm(b) + "</div></details>" +
              '<hr class="divider">' + sonLoginBlock(b, sonLogins[b.id]) + "</div>";
          }).join("") +
          '<div class="card card--accent"><details class="disclose"' + (boys.length ? "" : " open") + "><summary><strong>Add a son</strong></summary><div>" +
            boyEditForm({ emergency_name: p.parent_name, emergency_phone: p.phone }) + "</div></details></div>" +
        "</div>") +
      "</div>" +
      (isCoach || !paymentsOn() ? "" : paymentsSection(pd, boys, params.boy));
    if (!isCoach) {
      bindPay(pd);
      if (params.pay || params.boy || parseHash().path === "payments") { var pay = document.getElementById("payments"); if (pay) pay.scrollIntoView(); }
      if (params.paid) toast("Thank you! Your payment can take a minute to appear here.");
    }

    Array.prototype.forEach.call($main.querySelectorAll(".son-login-form"), function (form) {
      onSubmit(form, async function (f) {
        var login = String(f.login || "").trim().toLowerCase();
        if (!login) throw new Error("Enter his email or a username.");
        if (String(f.password || "").length < 8) throw new Error("Use at least 8 characters for the password.");
        await D.createSonLogin(form.getAttribute("data-id"), login, f.password);
        toast(form.getAttribute("data-name") + " can now sign in with " + login + ".");
        render();
      });
    });
    actions["son-login-remove"] = async function (el) {
      if (!confirm("Remove " + el.getAttribute("data-name") + "'s login? He won't be able to sign in. His sessions and history stay on your account.")) return;
      await D.removeSonLogin(el.getAttribute("data-id"));
      toast("Login removed.");
      render();
    };
    var ef = document.getElementById("email-form");
    if (ef) onSubmit(ef, async function (f, form) {
      var email = String(f.email || "").trim().toLowerCase();
      if (!email || email === state.me.user.email) throw new Error("Enter the new email address.");
      await D.updateEmail(email);
      var s = form.querySelector(".form-status");
      s.textContent = D.mode === "demo" ? "Email changed." : "Check both inboxes: we've sent a link to confirm the change.";
      s.className = "form-status is-ok";
      if (D.mode === "demo") { await D.refreshMe(); state.me = D.me(); }
    });
    var prf = document.getElementById("profile-form");
    if (prf) onSubmit(prf, async function (f, form) {
      await D.update("profiles", state.me.user.id, { parent_name: f.parent_name, phone: f.phone });
      await D.refreshMe();
      state.me = D.me();
      renderChrome("account");
      var s = form.querySelector(".form-status"); s.textContent = "Saved."; s.className = "form-status is-ok";
    });
    var pwf = document.getElementById("password-form");
    if (pwf) onSubmit(pwf, async function (f, form) {
      if (f.password.length < 8) throw new Error("Use at least 8 characters.");
      await D.updatePassword(f.password);
      form.reset();
      var s = form.querySelector(".form-status"); s.textContent = "Password changed."; s.className = "form-status is-ok";
    });
    Array.prototype.forEach.call($main.querySelectorAll(".boy-form"), function (form) {
      onSubmit(form, async function (f) {
        if (!f.first_name || !f.last_name || !f.year_group) throw new Error("Name and school year are required.");
        var id = form.getAttribute("data-id");
        if (id) await D.update("students", id, boyRow(f));
        else await D.insert("students", Object.assign({ family_id: famId() }, boyRow(f)));
        toast(id ? "Saved." : f.first_name + " has been added.");
        render();
      });
    });
  }

  /* ======================================================================
     COACH screens
     ====================================================================== */
  async function coachHome() {
    var d = await load(["students", "sessions", "attendance", "homework", "submissions", "feedback", "payments", "rsvps", "bookings", "attendance_reviews", "notices", "profiles"]);
    var month = thisMonth();
    var next = upcomingDates(1)[0];
    var nextPlan = next ? planFor(next.date, d.sessions) : null;
    var flagged = [];   // parents no longer confirm the register, so nothing can be flagged
    // programme sessions that have happened but have no register yet
    var regTodo = (P.dates || []).map(function (x) { return x.date; }).filter(function (dt) {
      if (dt >= todayISO()) return false;
      var se = d.sessions.find(function (x) { return x.date === dt; });
      return !se || !(se.register_taken || d.attendance.some(function (a) { return a.session_id === se.id; }));
    });
    var owing = d.students.map(function (b) { return payStatus(b.id, month, d); }).filter(function (s) { return s.owed > 0; });
    var toReview = d.submissions.filter(function (s) { return s.status === "submitted"; });
    var cutoff = new Date(Date.now() - 30 * 864e5).toISOString();
    var recentFb = d.feedback.filter(function (f) { return f.created_at >= cutoff; });
    var avg = recentFb.length ? (sum(recentFb, "rating") / recentFb.length).toFixed(1) : "—";
    var students = byId(d.students), hw = byId(d.homework), sessions = byId(d.sessions);
    var drafts = d.sessions.filter(function (s) { return !s.published; });

    $main.innerHTML =
      '<div class="page-head"><div><h1>Dashboard</h1><p class="sub">The state of things at a glance.</p></div>' +
        '<div class="row"><a class="btn btn--primary" href="#/sessions?new=1">' + icon("plus") + "Session recap</a>" +
        '<a class="btn" href="#/sessions">' + icon("plus") + "Set homework</a></div></div>" +
      '<div class="grid grid-4">' +
        '<div class="card stat"><div class="stat__num">' + d.students.length + '</div><div class="stat__label">Boys registered</div></div>' +
        (paymentsOn() ? '<a class="card stat" href="#/members" style="text-decoration:none;color:inherit"><div class="stat__num">' + money(sum(owing, "owed")) + '</div><div class="stat__label">Owed · ' + owing.length + " boy" + (owing.length === 1 ? "" : "s") + "</div></a>" : "") +
        '<a class="card stat" href="#/sessions" style="text-decoration:none;color:inherit"><div class="stat__num">' + toReview.length + '</div><div class="stat__label">Answers to review</div></a>' +
        '<a class="card stat" href="#/feedback" style="text-decoration:none;color:inherit"><div class="stat__num">' + avg + '</div><div class="stat__label">Avg rating · 30 days</div></a>' +
      "</div>" +
      '<div class="grid grid-2" style="margin-top:1rem;align-items:start">' +
        '<div class="stack">' + (next
          ? '<div class="card card--art">' + artFor("next-" + next.date, "dusk", nextPlan ? sceneFor(nextPlan) : artScene("next-" + next.date)) +
              '<p class="label">Next session</p><div class="next-up__when">' + esc(whenLabel(next)) + "</div>" +
              (nextPlan && nextPlan.title ? '<p class="theme">' + esc(nextPlan.title) + "</p>" : '<p class="small muted">No plan yet.</p>') +
              replySummary(next.date, d, sortBoys(d.students)) +
              '<div class="row" style="margin-top:.8rem">' + (nextPlan
                ? '<a class="btn btn--sm" href="#/sessions?edit=' + esc(nextPlan.id) + '">Edit the plan</a>'
                : '<a class="btn btn--primary btn--sm" href="#/sessions?new=1&date=' + esc(next.date) + '">Plan this session</a>') +
                (next.today ? '<a class="btn btn--primary btn--sm" href="#/sessions?register=' + esc(next.date) + '">' + icon("check") + "Take tonight's register</a>" : "") + "</div>" +
            "</div>"
          : "") +
          (drafts.length ? '<div class="card"><h2>Unpublished recaps</h2>' + drafts.map(function (s) {
            return '<p class="small" style="margin:.2rem 0"><a href="#/sessions?edit=' + esc(s.id) + '">' + esc(fmtDate(s.date) + " — " + s.title) + "</a></p>";
          }).join("") + "</div>" : "") +
          '<div class="card"><h2>Needs your attention</h2>' + (flagged.length || toReview.length || regTodo.length
            ? regTodo.map(function (dt) {
                return '<p class="small" style="margin:.2rem 0">' + badge("Register not taken", "warn") + ' <a href="#/sessions?register=' + esc(dt) + '">' + esc(fmtDate(dt, true)) + "</a></p>";
              }).join("") +
              flagged.map(function (r) {
                var s = sessions[r.session_id];
                return '<p class="small" style="margin:.2rem 0">' + badge("Register flagged", "bad") + ' <a href="#/sessions?open=' + esc(r.session_id) + '">' +
                  esc(fullName(students[r.student_id])) + "</a> — " + esc(s ? fmtDate(s.date) : "") + "</p>";
              }).join("") +
              toReview.slice(0, 6).map(function (s) {
                return '<p class="small" style="margin:.2rem 0">' + badge("Homework", "mute") + ' <a href="#/sessions?hwopen=' + esc(s.homework_id) + '">' + esc(fullName(students[s.student_id])) + "</a> — " + esc(hw[s.homework_id] ? hw[s.homework_id].title : "") + "</p>";
              }).join("")
            : '<p class="muted small">All caught up.</p>') + "</div>" +
        "</div>" +
        '<div class="stack">' + coachNoticeboard(d.notices) +
        '<div class="card"><h2>Latest feedback</h2>' + (d.feedback.length ? d.feedback.slice(0, 4).map(function (f) {
          return '<div style="margin-bottom:.8rem">' + starsStatic(f.rating) + ' <span class="small muted">' +
            esc((f.anonymous ? "Name hidden" : fullName(students[f.student_id])) + " · " + (f.session_id && sessions[f.session_id] ? sessions[f.session_id].title : "General")) + "</span>" +
            (f.enjoyed ? '<p class="small" style="margin:.2rem 0 0">' + esc(f.enjoyed) + "</p>" : "") +
            (f.improve ? '<p class="small soft" style="margin:.1rem 0 0">Better: ' + esc(f.improve) + "</p>" : "") + "</div>";
        }).join("") : '<p class="muted small">No feedback yet.</p>') + "</div></div>" +
      "</div>";
    bindNoticeboard();
  }

  function sortBoys(boys) {
    return boys.slice().sort(function (a, b) {
      return a.year_group - b.year_group || fullName(a).localeCompare(fullName(b));
    });
  }

  async function coachSessions(params) {
    var d = await load(["students", "sessions", "attendance", "homework", "submissions", "rsvps", "bookings", "attendance_reviews", "profiles"]);
    var editing = params.edit ? d.sessions.find(function (s) { return s.id === params.edit; }) : null;
    var showEditor = params.new || editing;
    var hwEditing = params.hwedit ? d.homework.find(function (h) { return h.id === params.hwedit; }) : null;
    var hwSessionId = params.hw || (hwEditing && hwEditing.session_id) || null;
    var hwSession = hwSessionId ? d.sessions.find(function (x) { return x.id === hwSessionId; }) : null;
    var showHwEditor = !!(params.hw || hwEditing);
    var boys = sortBoys(d.students);
    var s = editing || {
      date: params.date || todayISO(), location: (P.locations || [])[0], pillars: [], takeaways: [], published: true,
      timetable: P.defaultTimetable || [], bring: P.defaultBring || [],
    };
    s.register_taken = editing ? !!editing.register_taken : s.date <= todayISO();
    // Tick from the register if there is one; for a new session, from who said they're coming.
    var present = {};
    if (editing) {
      d.attendance.forEach(function (a) { if (a.session_id === editing.id && a.present) present[a.student_id] = true; });
      // register never taken for this session: start from who said they were coming
      if (!editing.register_taken && !d.attendance.some(function (a) { return a.session_id === editing.id; }))
        boys.forEach(function (b) { var r = rsvpOf(b, editing.date, d); if (r && r.going) present[b.id] = true; });
    }
    else if (s.register_taken) boys.forEach(function (b) { var r = rsvpOf(b, s.date, d); if (r && r.going) present[b.id] = true; });
    var next = upcomingDates(1)[0];
    var nextPlan = next ? planFor(next.date, d.sessions) : null;
    var planHref = nextPlan ? "#/sessions?edit=" + nextPlan.id : next ? "#/sessions?new=1&date=" + next.date : "#/sessions?new=1";

    // the register: one big tile per boy, grouped by what his parents said
    function registerTiles(date, present) {
      var groups = [["Said coming", []], ["No reply", []], ["Said not coming", []]];
      boys.forEach(function (b) { var r = rsvpOf(b, date, d); groups[!r ? 1 : r.going ? 0 : 2][1].push({ b: b, r: r }); });
      var tile = function (x) {
        var b = x.b, paid = paidFor(b, date, d);
        return '<label class="reg-tile' + (present[b.id] ? " is-on" : "") + '" data-name="' + esc(fullName(b).toLowerCase()) + '">' +
          '<input type="checkbox" name="present" data-multi value="' + esc(b.id) + '"' + (present[b.id] ? " checked" : "") + ">" +
          '<span class="reg-tile__tick" aria-hidden="true">' + icon("check") + "</span>" +
          '<span class="reg-tile__name">' + esc(fullName(b)) + "</span>" +
          '<span class="reg-tile__meta">Y' + esc(b.year_group) + (d.bookings ? (paid ? ' · <span class="ok-ink">paid</span>' : ' · <span class="warn-ink">not paid</span>') : "") +
            (x.r && !x.r.going && x.r.reason ? " · " + esc(x.r.reason) : "") + "</span>" +
        "</label>";
      };
      return '<div class="reg-bar">' +
          '<strong class="reg-count" id="reg-count">' + Object.keys(present).length + " of " + boys.length + " present</strong>" +
          '<input type="search" class="reg-search" id="reg-search" placeholder="Find a boy…" aria-label="Find a boy">' +
          '<button type="button" class="btn btn--sm" data-action="tick-all">Tick all</button><button type="button" class="btn btn--ghost btn--sm" data-action="tick-none">Clear</button>' +
        "</div>" +
        groups.filter(function (g) { return g[1].length; }).map(function (g) {
          return '<p class="label reg-group">' + esc(g[0]) + " (" + g[1].length + ")</p>" + '<div class="reg-grid">' + g[1].map(tile).join("") + "</div>";
        }).join("");
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(params.register || "")) return registerPage(params.register);

    // One screen just for the register: tiles, then one button to confirm it.
    function registerPage(date) {
      var se = d.sessions.find(function (x) { return x.date === date; }) || null;
      var taken = !!se && (se.register_taken || d.attendance.some(function (a) { return a.session_id === se.id; }));
      var pres = {};
      if (taken) d.attendance.forEach(function (a) { if (a.session_id === se.id && a.present) pres[a.student_id] = true; });
      else boys.forEach(function (b) { var r = rsvpOf(b, date, d); if (r && r.going) pres[b.id] = true; });
      var n = Object.keys(pres).length;
      $main.innerHTML =
        '<div class="page-head"><div><h1>Register</h1><p class="sub">' + esc(fmtDate(date, true)) + (se && se.title ? " · " + esc(se.title) : "") + "</p></div>" +
          '<div class="row"><a class="btn btn--ghost" href="#/sessions">Back to sessions</a></div></div>' +
        '<p class="small soft">' + (taken
          ? badge("Register taken", "ok") + " Change anything below, then confirm again."
          : "Everyone who said they were coming is already ticked. Tap a name to change it, then confirm.") + "</p>" +
        '<form class="card card--accent form" id="register-form">' +
          (boys.length ? registerTiles(date, pres) : '<p class="muted">No boys registered yet.</p>') +
          '<div class="reg-confirm"><button class="btn btn--primary reg-confirm__btn" type="submit">' + icon("check") +
            'Confirm register · <span id="reg-confirm-n">' + n + "</span> present</button></div>" +
          '<p class="form-status" aria-live="polite"></p>' +
        "</form>";
      var refresh = function () {
        var all = $main.querySelectorAll('[name="present"]'), on = 0;
        all.forEach(function (c) { c.closest(".reg-tile").classList.toggle("is-on", c.checked); if (c.checked) on++; });
        document.getElementById("reg-count").textContent = on + " of " + all.length + " present";
        document.getElementById("reg-confirm-n").textContent = on;
      };
      actions["tick-all"] = function () { $main.querySelectorAll('[name="present"]').forEach(function (c) { c.checked = true; }); refresh(); };
      actions["tick-none"] = function () { $main.querySelectorAll('[name="present"]').forEach(function (c) { c.checked = false; }); refresh(); };
      $main.querySelectorAll('[name="present"]').forEach(function (c) { c.addEventListener("change", refresh); });
      var q = document.getElementById("reg-search");
      if (q) q.addEventListener("input", function () {
        var v = q.value.trim().toLowerCase();
        $main.querySelectorAll(".reg-tile").forEach(function (t) { t.hidden = !!v && t.getAttribute("data-name").indexOf(v) === -1; });
      });
      onSubmit(document.getElementById("register-form"), async function (f) {
        var ticked = f.present || [];
        var saved = se ? await D.update("sessions", se.id, { register_taken: true })
          : await D.insert("sessions", { created_by: state.me.user.id, date: date, location: (P.locations || [])[0] || "", title: P.initiative || "Session",
              pillars: [], takeaways: [], recap: null, timetable: P.defaultTimetable || [], bring: P.defaultBring || [], register_taken: true, published: true });
        var had = {};
        if (se) d.attendance.forEach(function (a) { if (a.session_id === se.id) had[a.student_id] = true; });
        var rows = boys.filter(function (b) { return ticked.indexOf(b.id) !== -1 || had[b.id]; }).map(function (b) {
          return { session_id: saved.id, student_id: b.id, present: ticked.indexOf(b.id) !== -1 };
        });
        if (rows.length) await D.upsertMany("attendance", rows, "session_id,student_id");
        toast("Register confirmed: " + ticked.length + " present.");
        go("#/sessions");
      });
    }

    var editor = !showEditor ? "" :
      '<form class="card card--accent form" id="session-form" style="margin-bottom:1.5rem">' +
        "<h2>" + (editing ? "Edit session" : s.date > todayISO() ? "Plan a session" : "New session") + "</h2>" +
        '<div class="cols-2">' +
          '<label class="field"><span>Date</span><input type="date" name="date" required value="' + esc(s.date) + '"></label>' +
          '<label class="field"><span>Location</span><select name="location">' + (P.locations || []).map(function (l) {
            return "<option" + (l === s.location ? " selected" : "") + ">" + esc(l) + "</option>";
          }).join("") + "</select></label>" +
        "</div>" +
        '<label class="field"><span>Theme</span><input type="text" name="title" required value="' + esc(s.title) + '" placeholder="e.g. Takedowns & the meaning of sabr"></label>' +
        "<fieldset><legend>Plan</legend>" +
          '<div class="cols-2">' +
            '<label class="field"><span>Timetable</span><textarea name="timetable" rows="7" placeholder="19:00 Arrive and warm-up">' + esc(timetableText(s.timetable)) + "</textarea><small>One line each: a time, then what happens.</small></label>" +
            '<label class="field"><span>What to bring</span><textarea name="bring" rows="7" placeholder="Water bottle">' + esc((s.bring || []).join("\n")) + "</textarea><small>One item per line.</small></label>" +
          "</div>" +
        "</fieldset>" +
        '<label class="field"><span>What we did (the recap, after the session)</span><textarea name="recap" rows="6" placeholder="A few sentences parents and boys can read afterwards.">' + esc(s.recap) + "</textarea></label>" +
        '<label class="field"><span>Key takeaways</span><textarea name="takeaways" rows="3" placeholder="One per line">' + esc((s.takeaways || []).join("\n")) + "</textarea></label>" +
        "<fieldset id=\"reg-fieldset\"><legend>Register</legend>" +
          (boys.length ? registerTiles(s.date, present) : '<p class="muted small">No boys registered yet.</p>') +
          '<label class="check"><input type="checkbox" name="register_taken"' + (s.register_taken ? " checked" : "") + "> I've taken the register.</label>" +
        "</fieldset>" +
        '<label class="check"><input type="checkbox" name="published"' + (s.published ? " checked" : "") + "> Show to families (hidden sessions are only visible to coaches)</label>" +
        '<div class="row"><button class="btn btn--primary" type="submit">Save</button><a class="btn btn--ghost" href="#/sessions">Cancel</a></div>' +
        '<p class="form-status" aria-live="polite"></p>' +
      "</form>";

    var hwEd = hwEditing || { pillar: "", due_date: "", instructions: "", title: "" };
    var hwEditor = !showHwEditor ? "" :
      '<form class="card card--accent form" id="hw-form" data-session="' + esc(hwSessionId || "") + '" style="margin-bottom:1.5rem">' +
        "<h2>" + (hwEditing ? "Edit homework" : "Set homework") + "</h2>" +
        (hwSession ? '<p class="small muted" style="margin:-.3rem 0 .4rem">For: ' + esc(fmtDate(hwSession.date) + " — " + hwSession.title) + "</p>" : "") +
        '<label class="field"><span>Title</span><input type="text" name="title" required value="' + esc(hwEd.title) + '"></label>' +
        '<div class="cols-2">' +
          '<label class="field"><span>Pillar</span><select name="pillar"><option value="">—</option>' + (CFG.pillars || []).map(function (pp) {
            return '<option value="' + esc(pp.key) + '"' + (hwEd.pillar === pp.key ? " selected" : "") + ">" + esc(pp.label) + "</option>";
          }).join("") + "</select></label>" +
          '<label class="field"><span>Due date</span><input type="date" name="due_date" value="' + esc(hwEd.due_date || "") + '"></label>' +
        "</div>" +
        '<label class="field"><span>Instructions</span><textarea name="instructions" required rows="5">' + esc(hwEd.instructions) + "</textarea></label>" +
        '<div class="row"><button class="btn btn--primary" type="submit">Save homework</button><a class="btn btn--ghost" href="#/sessions">Cancel</a></div>' +
        '<p class="form-status" aria-live="polite"></p>' +
      "</form>";

    function coachHwBlock(x) {
      var items = d.homework.filter(function (h) { return h.session_id === x.id; });
      var head = '<hr class="divider"><div class="row row--between"><p class="label" style="margin:0">Homework</p>' +
        '<a class="btn btn--sm" href="#/sessions?hw=' + esc(x.id) + '">' + icon("plus") + "Set homework</a></div>";
      if (!items.length) return head + '<p class="small muted" style="margin:.4rem 0 0">None set for this session.</p>';
      return head + '<div class="stack stack--tight" style="margin-top:.6rem">' + items.map(function (hw) {
        var subs = d.submissions.filter(function (q) { return q.homework_id === hw.id; });
        var pend = subs.filter(function (q) { return q.status === "submitted"; }).length;
        var missing = boys.filter(function (b) { return !subs.some(function (q) { return q.student_id === b.id; }); });
        return (
          '<div class="reply">' +
            '<div class="row row--between"><strong>' + esc(hw.title) + "</strong>" +
              '<div class="row">' + badge(subs.length + "/" + boys.length + " in", "mute") + (pend ? badge(pend + " to review", "warn") : "") + "</div></div>" +
            '<p class="recap__body small" style="margin:.3rem 0">' + esc(hw.instructions) + "</p>" +
            '<details class="disclose"' + (params.hwopen === hw.id ? " open" : "") + "><summary>Answers (" + subs.length + ")</summary><div class=\"stack stack--tight\">" +
              subs.map(function (q) {
                return (
                  '<form class="form inline-form review-form" data-id="' + esc(q.id) + '">' +
                    '<div class="row row--between"><strong class="small">' + esc(fullName(students[q.student_id])) + "</strong>" + badge(q.status === "reviewed" ? "Reviewed" : "To review", q.status === "reviewed" ? "ok" : "warn") + "</div>" +
                    '<div class="quote small">' + esc(q.answer) + "</div>" +
                    '<label class="field"><span>Your comment</span><textarea name="coach_comment" rows="2">' + esc(q.coach_comment) + "</textarea></label>" +
                    '<div><button class="btn btn--sm btn--primary" type="submit">' + icon("check") + 'Save review</button></div><p class="form-status" aria-live="polite"></p>' +
                  "</form>"
                );
              }).join("") +
              (missing.length ? '<p class="small muted">Not handed in: ' + esc(missing.map(function (b) { return b.first_name; }).join(", ")) + "</p>" : "") +
            "</div></details>" +
            '<div class="row"><a class="btn btn--sm btn--ghost" href="#/sessions?hwedit=' + esc(hw.id) + '">Edit</a>' +
              '<button class="btn btn--sm btn--danger" type="button" data-action="delete-hw" data-id="' + esc(hw.id) + '">Delete</button></div>' +
          "</div>"
        );
      }).join("") + "</div>";
    }

    // who was marked present (parents are no longer asked to confirm the register)
    function attendedList(x) {
      var here = boys.filter(function (b) { return d.attendance.some(function (a) { return a.session_id === x.id && a.student_id === b.id && a.present; }); });
      return here.length ? '<details class="disclose" style="margin-top:.6rem"><summary>Who came (' + here.length + ')</summary><p class="small">' +
        esc(here.map(fullName).join(", ")) + "</p></details>" : "";
    }
    function sessionCard(x) {
      var past = isPast(x);
      var count = d.attendance.filter(function (a) { return a.session_id === x.id && a.present; }).length;
      return (
        '<article class="card">' +
          '<div class="row row--between"><div class="card__meta" style="margin:0"><span>' + esc(fmtDate(x.date, true)) + "</span><span>" + esc(x.location) + "</span>" +
            (x.register_taken ? "<span>" + count + " attended</span>" : "") + "</div>" +
            (x.published ? badge(past ? "Published" : "Shown to families", "ok") : badge("Hidden", "warn")) + "</div>" +
          '<h3 style="margin:.5rem 0">' + esc(x.title) + "</h3>" + pillarChips(x.pillars) +
          (past
            ? (x.recap || (x.takeaways || []).length ? '<details class="disclose" style="margin-top:.6rem"><summary>Recap</summary><div><p class="recap__body small">' + esc(x.recap) + "</p>" +
                ((x.takeaways || []).length ? '<ul class="takeaways small">' + x.takeaways.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul>" : "") + "</div></details>"
                : '<p class="small muted" style="margin:.6rem 0 0">No recap written yet.</p>') +
              (x.register_taken ? attendedList(x) : '<p class="small" style="margin:.6rem 0 0">' + badge("Register not taken", "warn") + "</p>") +
              coachHwBlock(x)
            : ((x.timetable || []).length ? '<details class="disclose" style="margin-top:.6rem"><summary>Timetable and kit list</summary><div class="plan-grid">' +
                "<div>" + timetableHtml(x.timetable) + "</div><div><ul class=\"takeaways small\">" + (x.bring || []).map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul></div></div></details>" : "") +
              '<div style="margin-top:.6rem">' + replySummary(x.date, d, boys) + "</div>") +
          '<div class="row" style="margin-top:.8rem">' +
            (past || x.date === todayISO() ? '<a class="btn btn--sm' + (x.register_taken ? "" : " btn--primary") + '" href="#/sessions?register=' + esc(x.date) + '">' + icon("check") + (x.register_taken ? "Change register" : "Take register") + "</a>" : "") +
            '<a class="btn btn--sm" href="#/sessions?edit=' + esc(x.id) + '">' + (past ? "Edit recap" : "Edit plan") + "</a>" +
            '<button class="btn btn--sm btn--danger" type="button" data-action="delete-session" data-id="' + esc(x.id) + '">Delete</button></div>' +
        "</article>"
      );
    }
    var students = byId(d.students);
    var upcoming = d.sessions.filter(function (x) { return !isPast(x); }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var past = d.sessions.filter(isPast);
    // programme dates that have gone by without a saved session still belong under past sessions
    var saved = {}, stillAhead = {};
    d.sessions.forEach(function (x) { saved[x.date] = 1; });
    upcomingDates(50).forEach(function (u) { stillAhead[u.date] = 1; });
    var missed = (P.dates || []).map(function (x) { return x.date; }).filter(function (dt) { return !saved[dt] && !stillAhead[dt]; });
    function missedCard(dt) {
      return '<article class="card">' +
        '<div class="row row--between"><div class="card__meta" style="margin:0"><span>' + esc(fmtDate(dt, true)) + "</span></div>" + badge("Not saved yet", "warn") + "</div>" +
        '<h3 style="margin:.5rem 0">' + esc(P.initiative || "Session") + "</h3>" +
        '<p class="small" style="margin:.4rem 0 0">' + badge("Register not taken", "warn") + "</p>" +
        '<div class="row" style="margin-top:.8rem"><a class="btn btn--sm btn--primary" href="#/sessions?register=' + esc(dt) + '">' + icon("check") + 'Take register</a></div>' +
      "</article>";
    }
    var pastItems = past.map(function (x) { return { date: x.date, html: sessionCard(x) }; })
      .concat(missed.map(function (dt) { return { date: dt, html: missedCard(dt) }; }))
      .sort(function (a, b) { return a.date < b.date ? 1 : -1; });

    $main.innerHTML =
      '<div class="page-head"><div><h1>Sessions</h1><p class="sub">Plan each evening, then write it up and take the register.</p></div>' +
        (showEditor ? "" : '<div class="row"><a class="btn btn--primary" href="' + planHref + '">' + icon("plus") + "Plan next session</a>" +
          '<a class="btn" href="#/sessions?register=' + latestSessionDate() + '">' + icon("check") + "Take register</a></div>") + "</div>" +
      (showHwEditor ? hwEditor : editor) +
      (upcoming.length ? '<h2 class="section-title" style="margin-top:0">Coming up</h2><div class="stack">' + upcoming.map(sessionCard).join("") + "</div>" : "") +
      '<h2 class="section-title">Past sessions</h2>' +
      (pastItems.length ? '<div class="stack">' + pastItems.map(function (x) { return x.html; }).join("") + "</div>" : '<div class="empty">No sessions yet.</div>');
    bindResolveForms("#/sessions");
    // for a session that has already happened, the register is what the coach came for: put it first
    var regFs = document.getElementById("reg-fieldset"), sForm = document.getElementById("session-form");
    if (regFs && sForm && s.date <= todayISO()) sForm.insertBefore(regFs, sForm.querySelector("h2").nextSibling);

    function regRefresh() {
      var all = $main.querySelectorAll('[name="present"]'), on = 0;
      all.forEach(function (c) { c.closest(".reg-tile") && c.closest(".reg-tile").classList.toggle("is-on", c.checked); if (c.checked) on++; });
      var n = document.getElementById("reg-count"); if (n) n.textContent = on + " of " + all.length + " present";
    }
    actions["tick-all"] = function () { $main.querySelectorAll('[name="present"]').forEach(function (c) { c.checked = true; }); regRefresh(); };
    actions["tick-none"] = function () { $main.querySelectorAll('[name="present"]').forEach(function (c) { c.checked = false; }); regRefresh(); };
    $main.querySelectorAll('[name="present"]').forEach(function (c) { c.addEventListener("change", regRefresh); });
    var regSearch = document.getElementById("reg-search");
    if (regSearch) regSearch.addEventListener("input", function () {
      var q = regSearch.value.trim().toLowerCase();
      $main.querySelectorAll(".reg-tile").forEach(function (t) { t.hidden = !!q && t.getAttribute("data-name").indexOf(q) === -1; });
    });
    actions["delete-session"] = async function (el) {
      if (!confirm("Delete this session and its register? This can't be undone.")) return;
      await D.remove("sessions", el.getAttribute("data-id"));
      toast("Session deleted.");
      render();
    };

    onSubmit(document.getElementById("session-form"), async function (f) {
      var ticked = f.present || [];
      var row = {
        date: f.date, location: f.location, title: f.title, pillars: s.pillars || [], recap: f.recap,
        takeaways: f.takeaways.split("\n").map(function (t) { return t.trim(); }).filter(Boolean),
        timetable: parseTimetable(f.timetable),
        bring: f.bring.split("\n").map(function (t) { return t.trim(); }).filter(Boolean),
        register_taken: f.register_taken || ticked.length > 0,
        published: f.published,
      };
      var saved = editing ? await D.update("sessions", editing.id, row)
                          : await D.insert("sessions", Object.assign({ created_by: state.me.user.id }, row));
      if (!row.register_taken) {
        toast(row.published ? "Plan saved. Families can see it." : "Plan saved.");
        return go("#/sessions");
      }
      // Write a row for everyone ticked, and for anyone who already had one (so un-ticking sticks).
      var had = {};
      d.attendance.forEach(function (a) { if (a.session_id === saved.id) had[a.student_id] = true; });
      var rows = boys.filter(function (b) { return ticked.indexOf(b.id) !== -1 || had[b.id]; }).map(function (b) {
        return { session_id: saved.id, student_id: b.id, present: ticked.indexOf(b.id) !== -1 };
      });
      await D.upsertMany("attendance", rows, "session_id,student_id");
      toast("Register saved.");
      go("#/sessions");
    });

    actions["delete-hw"] = async function (el) {
      if (!confirm("Delete this homework and all answers to it?")) return;
      await D.remove("homework", el.getAttribute("data-id"));
      toast("Homework deleted.");
      render();
    };
    onSubmit(document.getElementById("hw-form"), async function (f, form) {
      var row = { title: f.title, pillar: f.pillar || null, due_date: f.due_date || null, session_id: form.getAttribute("data-session") || null, instructions: f.instructions };
      if (hwEditing) await D.update("homework", hwEditing.id, row); else await D.insert("homework", row);
      toast(hwEditing ? "Homework updated." : "Homework set — families can see it now.");
      go("#/sessions?hwopen=" + encodeURIComponent(hwEditing ? hwEditing.id : ""));
    });
    Array.prototype.forEach.call($main.querySelectorAll(".review-form"), function (form) {
      onSubmit(form, async function (f) {
        var sub = d.submissions.find(function (q) { return q.id === form.getAttribute("data-id"); }) || {};
        await D.update("submissions", form.getAttribute("data-id"), { coach_comment: f.coach_comment, status: "reviewed", reviewed_at: new Date().toISOString() });
        toast("Review saved.");
        go("#/sessions?hwopen=" + encodeURIComponent(sub.homework_id || ""));
      });
    });
  }

  async function coachFeedback(params) {
    var d = await load(["students", "sessions", "feedback"]);
    var students = byId(d.students), sessions = byId(d.sessions);
    var filter = params.session || "";
    var rows = filter ? d.feedback.filter(function (f) { return (f.session_id || "general") === filter; }) : d.feedback;
    var avg = d.feedback.length ? (sum(d.feedback, "rating") / d.feedback.length).toFixed(1) : "—";

    var perSession = d.sessions.map(function (s) {
      var fb = d.feedback.filter(function (f) { return f.session_id === s.id; });
      return fb.length ? { s: s, n: fb.length, avg: sum(fb, "rating") / fb.length } : null;
    }).filter(Boolean);

    $main.innerHTML =
      '<div class="page-head"><div><h1>Feedback</h1><p class="sub">What families and boys are saying.</p></div>' +
        '<label class="field" style="min-width:240px"><span>Show</span><select id="fb-filter"><option value="">All feedback</option><option value="general"' + (filter === "general" ? " selected" : "") + ">General</option>" +
        d.sessions.map(function (s) { return '<option value="' + esc(s.id) + '"' + (filter === s.id ? " selected" : "") + ">" + esc(fmtDate(s.date) + " — " + s.title) + "</option>"; }).join("") +
        "</select></label></div>" +
      '<div class="grid grid-2" style="align-items:start">' +
        '<div class="stack">' +
          '<div class="card stat"><div class="stat__num">' + avg + '</div><div class="stat__label">Average rating · ' + d.feedback.length + " responses</div></div>" +
          (perSession.length ? '<div class="table-wrap"><table><thead><tr><th>Session</th><th>Rating</th><th>Responses</th></tr></thead><tbody>' +
            perSession.map(function (x) { return "<tr><td>" + esc(fmtDate(x.s.date) + " — " + x.s.title) + "</td><td>" + x.avg.toFixed(1) + "</td><td>" + x.n + "</td></tr>"; }).join("") +
            "</tbody></table></div>" : "") +
        "</div>" +
        '<div class="stack">' + (rows.length ? rows.map(function (f) {
          return (
            '<div class="card">' +
              '<div class="row row--between">' + starsStatic(f.rating) + '<span class="small muted">' + esc(fmtStamp(f.created_at)) + "</span></div>" +
              '<div class="card__meta" style="margin-top:.3rem"><span>' + esc(f.anonymous ? "Name hidden" : fullName(students[f.student_id])) + "</span><span>" +
                esc(f.session_id && sessions[f.session_id] ? sessions[f.session_id].title : "General") + "</span></div>" +
              (f.enjoyed ? '<p class="small"><strong>Enjoyed:</strong> ' + esc(f.enjoyed) + "</p>" : "") +
              (f.improve ? '<p class="small" style="margin:0"><strong>Could be better:</strong> ' + esc(f.improve) + "</p>" : "") +
            "</div>"
          );
        }).join("") : '<div class="empty">No feedback here yet.</div>') + "</div>" +
      "</div>";

    document.getElementById("fb-filter").addEventListener("change", function (e) {
      go(e.target.value ? "#/feedback?session=" + encodeURIComponent(e.target.value) : "#/feedback");
    });
  }

  async function coachMembers(params) {
    var d = await load(["students", "profiles", "sessions", "attendance", "payments", "bookings"]);
    var month = /^\d{4}-\d{2}$/.test(params.month || "") ? params.month : thisMonth();
    var parents = byId(d.profiles);
    var boys = sortBoys(d.students);
    var students = byId(d.students);
    var monthPays = d.payments.filter(function (p) { return p.period === month; });

    var rows = boys.map(function (b) {
      var st = payStatus(b.id, month, d);
      var par = parents[b.family_id] || {};
      return (
        "<tr>" +
          "<td><strong>" + esc(fullName(b)) + "</strong>" + (b.medical_notes ? " " + badge("Medical", "warn") : "") +
            '<details class="disclose small"><summary>Details</summary><div>' +
              (b.date_of_birth ? "Born " + esc(fmtDate(b.date_of_birth, true)) + "<br>" : "") +
              (b.school ? "School: " + esc(b.school) + "<br>" : "") +
              (b.medical_notes ? "<strong>Medical:</strong> " + esc(b.medical_notes) + "<br>" : "") +
              "Emergency: " + esc(b.emergency_name || "—") + " " + esc(b.emergency_phone || "") + "<br>" +
              "Photo consent: " + (b.photo_consent ? "yes" : "<strong>no</strong>") +
            "</div></details></td>" +
          "<td>" + esc(b.year_group) + "</td>" +
          "<td>" + esc(par.parent_name || "—") + '<br><span class="small muted">' + esc(par.phone || "") + "<br>" + esc(par.email || "") + "</span></td>" +
          "<td>" + st.attended + "</td>" +
          "<td>" + paidSummary(b, d) + "</td>" +
          '<td><button class="btn btn--ghost btn--sm" type="button" data-action="boy-remove" data-id="' + esc(b.id) + '" data-name="' + esc(fullName(b)) + '">Remove</button></td>' +
          (paymentsOn() ? "<td>" + payBadge(st) + "</td>" +
          '<td><button class="btn btn--sm" type="button" data-action="record-for" data-id="' + esc(b.id) + '">Record payment</button></td>' : "") +
        "</tr>"
      );
    }).join("");

    var ledger = monthPays.map(function (p) {
      return "<tr><td>" + esc(fmtStamp(p.created_at)) + "</td><td>" + esc(fullName(students[p.student_id])) + "</td><td>" + esc(p.kind === "month" ? "Monthly pass" : "Session") + "</td><td>" +
        money(p.amount_pence) + "</td><td>" + esc(methodLabel(p.method)) + '</td><td><button class="btn btn--ghost btn--sm" type="button" data-action="delete-payment" data-id="' + esc(p.id) + '">Remove</button></td></tr>';
    }).join("");

    $main.innerHTML =
      '<div class="page-head"><div><h1>Members</h1><p class="sub">' + d.students.length + (d.students.length === 1 ? " boy" : " boys") + " registered</p></div>" +
        '<div class="row"><label class="field"><span>Month</span><input type="month" id="month-pick" value="' + month + '"></label>' +
        '<button class="btn" type="button" data-action="export" style="align-self:flex-end">' + icon("download") + "Export CSV</button></div></div>" +
      (rows ? '<div class="table-wrap"><table><thead><tr><th>Boy</th><th>Year</th><th>Parent</th><th>Attended</th><th>Paid</th><th></th>' + (paymentsOn() ? "<th>" + esc(monthLabel(month)) + "</th><th></th>" : "") + "</tr></thead><tbody>" + rows + "</tbody></table></div>"
            : '<div class="empty">Nobody has registered yet. Share the portal link with families.</div>') +
      (!paymentsOn() ? "" : '<div class="grid grid-2" style="margin-top:1.5rem;align-items:start">' +
        '<form class="card card--accent form" id="pay-form"><h2>Record a cash or bank payment</h2>' +
          '<label class="field"><span>Boy</span><select name="student_id" required><option value="">Choose…</option>' +
            boys.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(fullName(b)) + " (Y" + esc(b.year_group) + ")</option>"; }).join("") + "</select></label>" +
          '<div class="cols-2">' +
            '<label class="field"><span>For</span><select name="kind"><option value="session">Session(s)</option><option value="month">Monthly pass</option></select></label>' +
            '<label class="field"><span>Month</span><input type="month" name="period" required value="' + month + '"></label>' +
          "</div>" +
          '<div class="cols-2">' +
            '<label class="field"><span>Amount (£)</span><input type="number" name="amount" min="1" step="0.01" required value="' + P.prices.sessionPence / 100 + '"></label>' +
            '<label class="field"><span>Method</span><select name="method"><option value="cash">Cash</option><option value="bank">Bank transfer</option><option value="stripe">Card</option></select></label>' +
          "</div>" +
          '<div><button class="btn btn--primary" type="submit">Record payment</button></div>' +
          '<p class="form-status" aria-live="polite"></p></form>' +
        '<div><h2>Payments for ' + esc(monthLabel(month)) + "</h2>" +
          (ledger ? '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Boy</th><th>For</th><th>Amount</th><th>Method</th><th></th></tr></thead><tbody>' + ledger + "</tbody></table></div>"
                  : '<div class="empty">No payments recorded for this month.</div>') + "</div>" +
      "</div>");

    var payForm = document.getElementById("pay-form");
    if (payForm) payForm.elements.kind.addEventListener("change", function (e) {
      payForm.elements.amount.value = (e.target.value === "month" ? P.prices.monthPence : P.prices.sessionPence) / 100;
    });
    document.getElementById("month-pick").addEventListener("change", function (e) {
      if (e.target.value) go("#/members?month=" + e.target.value);
    });

    actions["record-for"] = function (el) {
      payForm.elements.student_id.value = el.getAttribute("data-id");
      payForm.scrollIntoView({ behavior: "smooth", block: "center" });
      payForm.elements.kind.focus();
    };
    actions["delete-payment"] = async function (el) {
      if (!confirm("Remove this payment record?")) return;
      await D.remove("payments", el.getAttribute("data-id"));
      toast("Payment removed.");
      render();
    };
    actions.export = function () {
      var head = ["First name", "Last name", "Year", "Date of birth", "School", "Medical", "Emergency contact", "Emergency phone", "Photo consent", "Parent", "Parent phone", "Parent email", "Attended " + month].concat(paymentsOn() ? ["Owed " + month] : []);
      var lines = [head].concat(boys.map(function (b) {
        var par = parents[b.family_id] || {}, st = payStatus(b.id, month, d);
        return [b.first_name, b.last_name, b.year_group, b.date_of_birth, b.school, b.medical_notes, b.emergency_name, b.emergency_phone,
          b.photo_consent ? "yes" : "no", par.parent_name, par.phone, par.email, st.attended].concat(paymentsOn() ? [(st.owed / 100).toFixed(2)] : []);
      })).map(function (r) {
        return r.map(function (v) {
          var s = String(v == null ? "" : v);
          if (/^[=+\-@]/.test(s)) s = "'" + s;  // stop spreadsheets running it as a formula
          return '"' + s.replace(/"/g, '""') + '"';
        }).join(",");
      }).join("\r\n");
      var a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([lines], { type: "text/csv" }));
      a.download = "dhulfiqar-members-" + month + ".csv";
      document.body.appendChild(a); a.click(); a.remove();
    };

    if (payForm) onSubmit(payForm, async function (f) {
      var b = students[f.student_id];
      if (!b) throw new Error("Choose a boy.");
      var pence = Math.round(parseFloat(f.amount) * 100);
      if (!(pence > 0)) throw new Error("Enter an amount.");
      await D.insert("payments", { family_id: b.family_id, student_id: b.id, kind: f.kind, period: f.period, amount_pence: pence, method: f.method, status: "paid" });
      toast(money(pence) + " recorded for " + b.first_name + ".");
      go("#/members?month=" + f.period);
    });
  }

  FAMILY_VIEWS = {
    home: familyHome, sessions: familyHome, confirmation: viewConfirmation,
    history: familyHistory, feedback: familyHistory, payments: viewAccount, account: viewAccount,
  };
  async function coachViewAs() {
    var d = await load(["profiles", "students"]);
    var families = d.profiles.filter(function (x) { return x.role === "family"; });
    var logins = {};
    d.profiles.forEach(function (x) { if (x.role === "son" && x.student_id) logins[x.student_id] = x; });
    $main.innerHTML =
      '<div class="page-head"><div><h1>View as</h1><p class="sub">See the portal exactly as a parent or a son sees it. You stay signed in as a coach.</p></div></div>' +
      (families.length ? '<div class="stack">' + families.map(function (f) {
        var boys = d.students.filter(function (b) { return b.family_id === f.id; });
        return '<div class="card"><div class="row row--between"><div><h3 style="margin:0">' + esc(f.parent_name || f.email) + '</h3><p class="small muted" style="margin:.2rem 0 0">' + esc(f.email) + "</p></div>" +
          '<button class="btn btn--primary btn--sm" type="button" data-action="view-as" data-role="family" data-family="' + esc(f.id) + '" data-name="' + esc(f.parent_name || f.email) + '">View as parent</button></div>' +
          (boys.length ? '<div class="row" style="margin-top:.8rem;gap:.5rem">' + boys.map(function (b) {
            return '<button class="btn btn--sm" type="button" data-action="view-as" data-role="son" data-family="' + esc(f.id) + '" data-student="' + esc(b.id) + '" data-name="' + esc(b.first_name) + '">View as ' + esc(b.first_name) +
              (logins[b.id] ? "" : ' <span class="muted small">(no login yet)</span>') + "</button>";
          }).join("") + "</div>" : "") + "</div>";
      }).join("") + "</div>" : '<div class="empty">No families have registered yet.</div>');
    actions["view-as"] = function (el) {
      setViewAs({ role: el.getAttribute("data-role"), family: el.getAttribute("data-family"), student: el.getAttribute("data-student") || null, name: el.getAttribute("data-name") });
      go("#/home");
    };
  }

  function signedMoney(p) { return (p < 0 ? "−" : "") + money(Math.abs(p)); }
  /* Admin: sign-ups, replies, register and payments for one session, plus money. */
  async function coachAdmin(params) {
    var d = await load(["students", "profiles", "sessions", "attendance", "rsvps", "bookings", "expenses"]);
    var boys = sortBoys(d.students), parents = byId(d.profiles);
    // the money ledger: spending, plus income from anywhere other than tickets (e.g. the AHY subsidy)
    var ledger = d.expenses || [];
    var ex = ledger.filter(function (e) { return e.kind !== "income"; }), inc = ledger.filter(function (e) { return e.kind === "income"; });
    var sumOn = function (rows, dt) { return rows.filter(function (e) { return e.session_date === dt; }).reduce(function (n, e) { return n + e.amount_pence; }, 0); };
    var spentOn = function (dt) { return sumOn(ex, dt); }, incomeOn = function (dt) { return sumOn(inc, dt); };
    var spentTotal = ex.reduce(function (n, e) { return n + e.amount_pence; }, 0);
    var incomeTotal = inc.reduce(function (n, e) { return n + e.amount_pence; }, 0);
    var dates = (P.dates || []).map(function (x) { return x.date; }).sort();
    var next = upcomingDates(1)[0];
    var date = dates.indexOf(params.date) !== -1 ? params.date : next ? next.date : dates[dates.length - 1];
    var BLOCK = (P.prices && P.prices.monthPence) || 5000, SINGLE = (P.prices && P.prices.sessionPence) || 1500;
    var bk = d.bookings || [];

    function sessionFor(dt) { return d.sessions.find(function (x) { return x.date === dt; }) || null; }
    function cameTo(b, dt) {
      var se = sessionFor(dt); if (!se) return null;
      var taken = se.register_taken || d.attendance.some(function (a) { return a.session_id === se.id; });
      if (!taken) return null;
      return d.attendance.some(function (a) { return a.session_id === se.id && a.student_id === b.id && a.present; });
    }
    function ticketOf(b) {
      var mine = bk.filter(function (x) { return x.student_id === b.id; });
      var blocks = {}; mine.forEach(function (x) { if (x.booking_type === "block") blocks[x.order_ref || "block"] = 1; });
      var nBlock = Object.keys(blocks).length, nSingle = mine.filter(function (x) { return x.booking_type !== "block"; }).length;
      return { nBlock: nBlock, nSingle: nSingle, pence: nBlock * BLOCK + nSingle * SINGLE,
        label: nBlock ? "4-week block" + (nSingle ? " + " + nSingle + " single" : "") : nSingle ? nSingle + (nSingle === 1 ? " single session" : " single sessions") : "—" };
    }
    function stat(dt) {
      var c = 0, a = 0, p = 0, taken = false, rev = 0;
      boys.forEach(function (b) {
        var r = rsvpOf(b, dt, d), came = cameTo(b, dt), pd = paidFor(b, dt, d);
        if (r && r.going) c++;
        if (came !== null) taken = true;
        if (came) a++;
        if (pd) { p++; rev += pd.booking_type === "block" ? BLOCK / 4 : SINGLE; }
      });
      return { confirmed: c, attended: a, paid: p, taken: taken, revenue: rev + incomeOn(dt) };
    }

    // one row per boy for the chosen session
    var rows = boys.map(function (b) {
      var r = rsvpOf(b, date, d), came = cameTo(b, date), pd = paidFor(b, date, d), t = ticketOf(b), par = parents[b.family_id] || {};
      var going = r ? r.going : null;
      var tags = ["all"];
      if (going) tags.push("confirmed");
      if (came) tags.push("came");
      if (pd) tags.push("paid"); else tags.push("unpaid");
      if (going && !pd) tags.push("gap", "conf-unpaid");
      if (pd && !going) tags.push("gap", "paid-unconf");
      if (came && !pd) tags.push("gap", "came-unpaid");
      return { b: b, par: par, going: going, came: came, pd: pd, t: t, tags: tags };
    });
    var st = stat(date);
    var list = function (tag) { return rows.filter(function (x) { return x.tags.indexOf(tag) !== -1; }); };
    var yes = function (v, okText, noText) { return v === true ? badge(okText || "Yes", "ok") : v === false ? badge(noText || "No", "mute") : '<span class="muted">—</span>'; };
    var totalPence = rows.reduce(function (n, x) { return n + x.t.pence; }, 0);   // tickets only
    var takenTotal = totalPence + incomeTotal, balance = takenTotal - spentTotal;
    var nBlock = rows.reduce(function (n, x) { return n + x.t.nBlock; }, 0), nSingle = rows.reduce(function (n, x) { return n + x.t.nSingle; }, 0);
    var owed = list("came-unpaid").length * SINGLE;

    var gapCard = function (title, tag, kind) {
      var g = list(tag);
      return '<div class="card admin-gap"><div class="row row--between"><h3>' + esc(title) + "</h3>" + badge(String(g.length), g.length ? kind : "mute") + "</div>" +
        (g.length ? '<p class="small">' + esc(g.map(function (x) { return fullName(x.b); }).join(", ")) + "</p>" : '<p class="small muted">None.</p>') + "</div>";
    };

    $main.innerHTML =
      '<div class="page-head"><div><h1>Admin</h1><p class="sub">Sign-ups, replies, the register and payments, session by session.</p></div>' +
        '<div class="row"><button class="btn" type="button" data-action="admin-export">' + icon("download") + "Export CSV</button></div></div>" +
      '<div class="pill-row" role="tablist">' + dates.map(function (dt) {
        return '<a class="pill' + (dt === date ? " is-on" : "") + '" href="#/admin?date=' + dt + '">' + esc(fmtDate(dt).replace(/ \d{4}$/, "")) + "</a>";
      }).join("") + "</div>" +
      '<div class="grid admin-stats">' +
        '<div class="card stat"><div class="stat__num">' + boys.length + '</div><div class="stat__label">On the portal</div></div>' +
        '<div class="card stat"><div class="stat__num">' + st.confirmed + '</div><div class="stat__label">Confirmed coming</div></div>' +
        '<div class="card stat"><div class="stat__num">' + (st.taken ? st.attended : "—") + '</div><div class="stat__label">' + (st.taken ? "Came (register)" : "Register not taken") + "</div></div>" +
        '<div class="card stat"><div class="stat__num">' + st.paid + '</div><div class="stat__label">Paid for this session</div></div>' +
        '<div class="card stat"><div class="stat__num">' + money(st.revenue) + '</div><div class="stat__label">This session\'s income</div></div>' +
        '<div class="card stat"><div class="stat__num">' + money(spentOn(date)) + '</div><div class="stat__label">This session\'s spending</div></div>' +
        '<div class="card stat"><div class="stat__num">' + money(takenTotal) + '</div><div class="stat__label">Total taken</div></div>' +
        '<div class="card stat"><div class="stat__num' + (balance < 0 ? " bad-ink" : " ok-ink") + '">' + signedMoney(balance) + '</div><div class="stat__label">Overall balance</div></div>' +
      "</div>" +
      '<h2 class="section-title">Needs attention · ' + esc(fmtDate(date, true)) + "</h2>" +
      '<div class="grid grid-2 admin-gaps">' +
        gapCard("Confirmed but not paid", "conf-unpaid", "warn") +
        gapCard("Paid but not confirmed", "paid-unconf", "warn") +
        (st.taken ? gapCard("Came but not paid", "came-unpaid", "bad") : "") +
        (st.taken ? gapCard("Paid but didn't come", "paid", "mute").replace(/<p class="small">[\s\S]*?<\/p>/, function () {
          var g = rows.filter(function (x) { return x.pd && !x.came; });
          return g.length ? '<p class="small">' + esc(g.map(function (x) { return fullName(x.b); }).join(", ")) + "</p>" : '<p class="small muted">None.</p>';
        }).replace(/>\d+<\/span><\/div>/, ">" + rows.filter(function (x) { return x.pd && !x.came; }).length + "</span></div>") : "") +
      "</div>" +
      '<h2 class="section-title">Every boy · ' + esc(fmtDate(date, true)) + "</h2>" +
      '<div class="pill-row" id="admin-filters">' + [["all", "All"], ["confirmed", "Confirmed"], ["came", "Came"], ["paid", "Paid"], ["unpaid", "Not paid"], ["gap", "Mismatches"]].map(function (f, i) {
        return '<button type="button" class="pill' + (i ? "" : " is-on") + '" data-action="admin-filter" data-tag="' + f[0] + '">' + esc(f[1]) + " (" + list(f[0]).length + ")</button>";
      }).join("") + "</div>" +
      '<div class="table-wrap"><table class="admin-table"><thead><tr><th>Boy</th><th>Year</th><th>Parent</th><th>Confirmed</th><th>Came</th><th>Paid (this session)</th><th>Ticket</th><th class="num">Finance</th></tr></thead><tbody>' +
        rows.map(function (x) {
          return '<tr data-tags="' + x.tags.join(" ") + '"' + (x.tags.indexOf("gap") !== -1 ? ' class="is-gap"' : "") + ">" +
            "<td><strong>" + esc(fullName(x.b)) + "</strong></td>" +
            "<td>" + esc(x.b.year_group) + "</td>" +
            '<td>' + esc(x.par.parent_name || "—") + '<br><span class="small muted">' + esc(x.par.phone || "") + "</span></td>" +
            "<td>" + yes(x.going, "Coming", "Not coming") + "</td>" +
            "<td>" + (st.taken ? yes(!!x.came, "Came", "Absent") : '<span class="muted">—</span>') + "</td>" +
            "<td>" + (x.pd ? badge(x.pd.booking_type === "block" ? "Paid · block" : "Paid · single", "ok") : badge("Not paid", "warn")) + "</td>" +
            '<td class="small">' + esc(x.t.label) + "</td>" +
            '<td class="num">' + (x.t.pence ? money(x.t.pence) : '<span class="muted">£0</span>') + "</td>" +
          "</tr>";
        }).join("") +
      '</tbody><tfoot><tr><td colspan="7"><strong>Total</strong> <span class="small muted">' + nBlock + " block × " + money(BLOCK) + " + " + nSingle + " single × " + money(SINGLE) + '</span></td><td class="num"><strong>' + money(totalPence) + "</strong></td></tr></tfoot></table></div>" +
      '<div class="grid grid-2" style="margin-top:1.5rem;align-items:start">' +
        '<div class="card"><h2>Finance</h2><table class="admin-fin"><tbody>' +
          "<tr><td>4-week blocks</td><td>" + nBlock + " × " + money(BLOCK) + '</td><td class="num">' + money(nBlock * BLOCK) + "</td></tr>" +
          "<tr><td>Single sessions</td><td>" + nSingle + " × " + money(SINGLE) + '</td><td class="num">' + money(nSingle * SINGLE) + "</td></tr>" +
          byCategory(inc, "") +
          '<tr class="admin-fin__total"><td>Total taken</td><td></td><td class="num">' + money(takenTotal) + "</td></tr>" +
          byCategory(ex, "Spent: ") +
          '<tr class="admin-fin__total"><td>Total spent</td><td></td><td class="num">' + money(spentTotal) + "</td></tr>" +
          '<tr class="admin-fin__total"><td>Balance</td><td></td><td class="num' + (balance < 0 ? " bad-ink" : " ok-ink") + '">' + signedMoney(balance) + "</td></tr>" +
          (owed ? '<tr><td>Came without paying (' + esc(fmtDate(date)) + ")</td><td>" + list("came-unpaid").length + " × " + money(SINGLE) + '</td><td class="num warn-ink">' + money(owed) + "</td></tr>" : "") +
        "</tbody></table>" +
        '<p class="small muted" style="margin:.6rem 0 0">From payments recorded on the portal (Hujjat booking sheet). Boys who paid but haven\'t registered on the portal aren\'t counted. Session income counts a block as ' + money(BLOCK / 4) + " a session.</p></div>" +
        '<div class="card"><h2>All sessions</h2><div class="table-wrap"><table class="admin-fin"><thead><tr><th>Date</th><th class="num">Confirmed</th><th class="num">Came</th><th class="num">Paid</th><th class="num">Income</th><th class="num">Spent</th><th class="num">Net</th></tr></thead><tbody>' +
          dates.map(function (dt) {
            var x = stat(dt);
            return "<tr" + (dt === date ? ' class="is-current"' : "") + '><td><a href="#/admin?date=' + dt + '">' + esc(fmtDate(dt)) + '</a></td><td class="num">' + x.confirmed + '</td><td class="num">' + (x.taken ? x.attended : "—") + '</td><td class="num">' + x.paid + '</td><td class="num">' + money(x.revenue) + '</td><td class="num">' + money(spentOn(dt)) + '</td><td class="num' + (x.revenue - spentOn(dt) < 0 ? " bad-ink" : "") + '">' + signedMoney(x.revenue - spentOn(dt)) + "</td></tr>";
          }).join("") +
        "</tbody></table></div></div>" +
      "</div>" +
      '<div class="card" style="margin-top:1rem"><div class="row row--between"><h2 style="margin:0">Money in and out</h2><span class="small muted">In ' + money(incomeTotal) + " · out " + money(spentTotal) + " (not counting tickets)</span></div>" +
        (ledger.length ? '<div class="table-wrap" style="margin-top:.6rem"><table class="admin-fin"><thead><tr><th>Session</th><th>Category</th><th>What</th><th class="num">Amount</th><th></th></tr></thead><tbody>' +
          ledger.slice().sort(function (a, b) { return (a.session_date || "") < (b.session_date || "") ? -1 : 1; }).map(function (e) {
            var isIn = e.kind === "income";
            return "<tr><td>" + esc(e.session_date ? fmtDate(e.session_date) : "General") + "</td><td>" + esc(e.category) + "</td><td>" + esc(e.description) + '</td><td class="num ' + (isIn ? "ok-ink" : "") + '">' + (isIn ? "+" : "−") + money(e.amount_pence) + "</td>" +
              '<td class="num"><button class="linklike small" type="button" data-action="expense-remove" data-id="' + esc(e.id) + '" data-what="' + esc(e.description) + '">Remove</button></td></tr>';
          }).join("") + "</tbody></table></div>" : '<p class="small muted">Nothing recorded yet.</p>') +
        '<form class="form" id="expense-form" style="margin-top:1rem"><p class="label" style="margin:0">Add an entry</p><div class="cols-2">' +
          '<label class="field"><span>Type</span><select name="kind"><option value="expense">Money out (spending)</option><option value="income">Money in (subsidy, donation…)</option></select></label>' +
          '<label class="field"><span>Session</span><select name="session_date"><option value="">General (not one session)</option>' +
            dates.map(function (dt) { return '<option value="' + dt + '"' + (dt === date ? " selected" : "") + ">" + esc(fmtDate(dt)) + "</option>"; }).join("") + "</select></label>" +
          '<label class="field"><span>Category</span><select name="category">' + ["Food", "Transport", "Hadiya", "Equipment", "Venue", "Subsidy", "Donation", "Other"].map(function (c) { return "<option>" + c + "</option>"; }).join("") + "</select></label>" +
          '<label class="field"><span>What</span><input type="text" name="description" required maxlength="120" placeholder="e.g. Van hire"></label>' +
          '<label class="field"><span>Amount (£)</span><input type="number" name="amount" min="0.01" step="0.01" required></label>' +
        '</div><div><button class="btn btn--primary" type="submit">Add</button></div><p class="form-status" aria-live="polite"></p></form>' +
      "</div>";

    function byCategory(rows, prefix) {
      var cats = {}, n = {};
      rows.forEach(function (e) { cats[e.category] = (cats[e.category] || 0) + e.amount_pence; n[e.category] = (n[e.category] || 0) + 1; });
      return Object.keys(cats).sort().map(function (c) {
        return "<tr><td>" + esc(prefix + c) + "</td><td>" + (prefix ? "" : n[c] + (n[c] === 1 ? " payment" : " payments")) + '</td><td class="num">' + (prefix ? "−" : "") + money(cats[c]) + "</td></tr>";
      }).join("");
    }
    onSubmit(document.getElementById("expense-form"), async function (f) {
      var pence = Math.round(parseFloat(f.amount) * 100);
      if (!(pence > 0)) throw new Error("Enter an amount.");
      await D.insert("expenses", { session_date: f.session_date || null, kind: f.kind === "income" ? "income" : "expense", category: f.category, description: f.description.trim(), amount_pence: pence });
      toast(money(pence) + " added.");
      render();
    });
    actions["expense-remove"] = async function (el) {
      if (!confirm("Remove \"" + el.getAttribute("data-what") + "\"?")) return;
      await D.remove("expenses", el.getAttribute("data-id"));
      toast("Removed.");
      render();
    };

    actions["admin-filter"] = function (el) {
      var tag = el.getAttribute("data-tag");
      $main.querySelectorAll("#admin-filters .pill").forEach(function (b) { b.classList.toggle("is-on", b === el); });
      $main.querySelectorAll(".admin-table tbody tr").forEach(function (tr) { tr.hidden = tr.getAttribute("data-tags").split(" ").indexOf(tag) === -1; });
    };
    actions["admin-export"] = function () {
      var head = ["Boy", "Year", "Parent", "Parent phone", "Parent email", "Confirmed " + date, "Came " + date, "Paid " + date, "Ticket", "Total paid (£)"];
      var lines = [head].concat(rows.map(function (x) {
        return [fullName(x.b), x.b.year_group, x.par.parent_name, x.par.phone, x.par.email,
          x.going === true ? "yes" : x.going === false ? "no" : "", st.taken ? (x.came ? "yes" : "no") : "", x.pd ? "yes" : "no", x.t.label === "—" ? "" : x.t.label, (x.t.pence / 100).toFixed(2)];
      })).map(function (r) {
        return r.map(function (v) {
          var c = String(v == null ? "" : v);
          if (/^[=+\-@]/.test(c)) c = "'" + c;
          return '"' + c.replace(/"/g, '""') + '"';
        }).join(",");
      }).join("\r\n");
      var a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([lines], { type: "text/csv" }));
      a.download = "dhulfiqar-admin-" + date + ".csv";
      document.body.appendChild(a); a.click(); a.remove();
    };
  }

  COACH_VIEWS = {
    home: coachHome, sessions: coachSessions, viewas: coachViewAs,
    feedback: coachFeedback, members: coachMembers, account: viewAccount, confirmation: viewConfirmation,
    admin: coachAdmin,
  };

  /* ======================================================================
     Start
     ====================================================================== */
  window.addEventListener("hashchange", render);
  // If the database can't be reached (offline, or the project is paused), the
  // public pages still open; the sign-in page says the members' area is down.
  // Public pages (home, sign in, register) show straight away while the
  // database connects in the background; members' pages wait for it.
  var PUBLIC = { home: 1, signin: 1, register: 1, forgot: 1 };
  var giveUp = new Promise(function (_, reject) { setTimeout(function () { reject(new Error("The database didn't answer in time.")); }, 8000); });
  var shownEarly = D.mode === "live" && !!PUBLIC[parseHash().path];   // demo data loads instantly anyway
  if (shownEarly) render();
  booting = Promise.race([D.init(), giveUp]);
  booting.then(function () {
    // re-draw only if it changes anything: a signed-in member, or a members' page
    if (!shownEarly || D.me() || !PUBLIC[parseHash().path]) render();
  }).catch(function (err) {
    console.error(err);
    state.offline = err.message || String(err);
    if (!shownEarly || parseHash().path !== "home") render();
  });
})();
