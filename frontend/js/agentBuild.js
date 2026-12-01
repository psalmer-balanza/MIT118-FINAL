/* Agent swarm build effect: a swarm of cursors draws each 7.css window and
   assembles its parts as the window scrolls into view. Load in <head>
   without defer so pending windows never flash. */
(() => {
  "use strict";
 
  const reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const skip = /[?&]nobuild\b/.test(location.search);
  if (reduce || skip) return;
 
  const root = document.documentElement;
  root.classList.add("ab-on");
 
  const SWARM = 8;
  // Overall tempo (lower = faster) and a spread of per-cursor paces so agents move at different speeds.
  const TEMPO = 0.55;
  const PACES = [0.55, 0.7, 0.8, 0.9, 1.05, 1.2, 1.35, 1.55];
  const PER_JOB = 4;
  const MAX_PARTS = 9;
  const COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#8e6cd8", "#ec4647", "#1aa3c9", "#5c8a2e"];
  const NAMES = ["agent-1", "agent-2", "agent-3", "agent-4", "agent-5", "agent-6", "agent-7", "agent-8"];
 
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => a + Math.random() * (b - a);
 
  let layer, statusEl, statusText, statusBar;
  const cursors = [];
  const queue = [];
  const jobs = new WeakMap();
  let active = 0;
  let total = 0;
  let built = 0;
  let waiters = [];
 
  /* ---------- overlay ---------- */
 
  const ARROW =
    '<svg viewBox="0 0 16 24" width="16" height="24" aria-hidden="true">' +
    '<path d="M1 1 L1 18.5 L5.2 14.6 L8.1 21.4 L10.9 20.2 L8.1 13.6 L13.8 13.6 Z" ' +
    'fill="#fff" stroke="#000" stroke-width="1.2" stroke-linejoin="round"/></svg>';
 
  function buildLayer() {
    layer = document.createElement("div");
    layer.className = "ab-layer";
    layer.setAttribute("aria-hidden", "true");
 
    statusEl = document.createElement("div");
    statusEl.className = "ab-status";
    statusEl.innerHTML =
      '<span class="ab-status-dot"></span><span class="ab-status-text">Agent swarm idle</span>' +
      '<span class="ab-status-meter"><span class="ab-status-fill"></span></span>';
    statusText = statusEl.querySelector(".ab-status-text");
    statusBar = statusEl.querySelector(".ab-status-fill");
    layer.appendChild(statusEl);
 
    for (let i = 0; i < SWARM; i++) {
      const el = document.createElement("div");
      el.className = "ab-cursor";
      el.style.setProperty("--ab-c", COLORS[i % COLORS.length]);
      el.innerHTML = ARROW + '<span class="ab-tag">' + NAMES[i] + "</span>";
      layer.appendChild(el);
      const c = {
        el,
        x: innerWidth / 2 + rand(-60, 60),
        y: -40 - rand(0, 80),
        from: null,
        anchor: null,
        t0: 0,
        dur: 1,
        busy: false,
        jitter: rand(0, Math.PI * 2),
        pace: PACES[(i * 5) % PACES.length] * rand(0.92, 1.08),
      };
      cursors.push(c);
    }
    document.body.appendChild(layer);
    requestAnimationFrame(tick);
  }
 
  function anchorPoint(a) {
    const r = a.el.getBoundingClientRect();
    return { x: r.left + r.width * a.fx + (a.dx || 0), y: r.top + r.height * a.fy + (a.dy || 0) };
  }
 
  function tick(now) {
    for (const c of cursors) {
      if (c.anchor) {
        const p = anchorPoint(c.anchor);
        if (c.from) {
          const t = Math.min(1, (now - c.t0) / c.dur);
          const k = ease(t);
          c.x = c.from.x + (p.x - c.from.x) * k;
          c.y = c.from.y + (p.y - c.from.y) * k;
          if (t >= 1) {
            c.from = null;
            if (c.arrive) {
              const done = c.arrive;
              c.arrive = null;
              done();
            }
          }
        } else {
          c.x = p.x;
          c.y = p.y;
        }
      } else if (!c.busy) {
        c.jitter += 0.02;
        c.x += Math.cos(c.jitter) * 0.15;
        c.y += Math.sin(c.jitter * 1.3) * 0.12;
      }
      c.el.style.transform = "translate3d(" + c.x.toFixed(1) + "px," + c.y.toFixed(1) + "px,0)";
    }
    for (const m of marquees) {
      const r = m.win.getBoundingClientRect();
      const x2 = m.cursor.x;
      const y2 = m.cursor.y;
      m.el.style.transform = "translate3d(" + r.left + "px," + r.top + "px,0)";
      m.el.style.width = Math.max(0, x2 - r.left) + "px";
      m.el.style.height = Math.max(0, y2 - r.top) + "px";
    }
    requestAnimationFrame(tick);
  }
 
  function moveTo(c, el, fx, fy, dur, dx, dy) {
    return new Promise((resolve) => {
      c.from = { x: c.x, y: c.y };
      c.anchor = { el, fx, fy, dx, dy };
      c.t0 = performance.now();
      c.dur = Math.max(50, dur * TEMPO * c.pace);
      c.arrive = resolve;
    });
  }
 
  function click(c) {
    c.el.classList.remove("ab-click");
    void c.el.offsetWidth;
    c.el.classList.add("ab-click");
    const ring = document.createElement("span");
    ring.className = "ab-ripple";
    ring.style.setProperty("--ab-c", c.el.style.getPropertyValue("--ab-c"));
    ring.style.transform = "translate3d(" + c.x + "px," + c.y + "px,0)";
    layer.appendChild(ring);
    setTimeout(() => ring.remove(), 600);
  }
 
  function release(c) {
    c.from = null;
    c.anchor = null;
    c.busy = false;
    c.el.classList.remove("ab-working", "ab-typing");
    // Fade out soon after finishing instead of hovering over the finished window.
    clearTimeout(c.restT);
    c.restT = setTimeout(() => { if (!c.busy && !queue.length) c.el.classList.add("ab-rest"); }, 380);
    const next = waiters.shift();
    if (next) next();
  }
 
  async function acquire(n) {
    const got = [];
    while (got.length < n) {
      const free = cursors.filter((c) => !c.busy);
      if (free.length) {
        free.sort((a, b) => a.y - b.y);
        const c = free[0];
        c.busy = true;
        c.el.classList.add("ab-working");
        got.push(c);
      } else if (got.length) {
        break;
      } else {
        await new Promise((r) => waiters.push(r));
      }
    }
    return got;
  }
 
  const marquees = new Set();
 
  /* ---------- windows ---------- */
 
  function collectParts(container, depth, out) {
    for (const child of container.children) {
      if (child.classList.contains("ab-skip") || child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
      if (child.matches(".window")) continue;
      if (child.querySelector(".window")) {
        if (depth < 4) collectParts(child, depth + 1, out);
        continue;
      }
      if (child.classList.contains("window-body") && depth < 2 && child.children.length) {
        collectParts(child, depth + 1, out);
        continue;
      }
      const cs = getComputedStyle(child);
      if (cs.display === "none" || cs.position === "fixed") continue;
      out.push(child);
    }
    return out;
  }
 
  function groupParts(parts) {
    if (parts.length <= MAX_PARTS) return parts.map((p) => [p]);
    const groups = [];
    const size = Math.ceil(parts.length / MAX_PARTS);
    for (let i = 0; i < parts.length; i += size) groups.push(parts.slice(i, i + size));
    return groups;
  }
 
  function ancestorWindows(win) {
    const list = [];
    let p = win.parentElement;
    while (p) {
      if (p.classList && p.classList.contains("window") && jobs.has(p)) list.push(p);
      p = p.parentElement;
    }
    return list;
  }
 
  function titleOf(win) {
    const t = win.querySelector(":scope > .title-bar .title-bar-text");
    return (t && t.textContent.trim()) || "window";
  }
 
  function speed() {
    const backlog = queue.length + active;
    return Math.max(0.35, 1 / (1 + Math.max(0, backlog - 2) * 0.35));
  }
 
  function setStatus(text) {
    statusText.textContent = text;
    const pct = total ? Math.round((built / total) * 100) : 0;
    statusBar.style.width = pct + "%";
    statusEl.classList.add("ab-show");
    statusEl.classList.toggle("ab-complete", built === total && active === 0 && queue.length === 0);
  }
 
  function register(win) {
    if (jobs.has(win) || win.classList.contains("ab-done") || win.classList.contains("ab-skip")) return;
    let resolveDone;
    const done = new Promise((r) => (resolveDone = r));
    jobs.set(win, { done, resolveDone, queued: false });
    win.classList.add("ab-pending");
    total++;
    io.observe(win);
  }
 
  function enqueue(win) {
    const job = jobs.get(win);
    if (!job || job.queued) return;
    job.queued = true;
    io.unobserve(win);
    queue.push(win);
    pump();
  }
 
  function pump() {
    while (active < 4 && queue.length) {
      queue.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      const win = queue.shift();
      active++;
      runJob(win).catch(() => {}).finally(() => {
        active--;
        pump();
      });
    }
  }
 
  async function runJob(win) {
    const job = jobs.get(win);
    try {
      for (const a of ancestorWindows(win)) await jobs.get(a).done;
      await buildWindow(win);
    } finally {
      finishWindow(win);
      built++;
      job.resolveDone();
      setStatus(built === total && !queue.length && !active ? "Build complete · " + built + " windows" : "Agent swarm building · " + built + " of " + total);
      if (!queue.length && active <= 1) scheduleRest();
    }
  }
 
  let restTimer = 0;
  function scheduleRest() {
    clearTimeout(restTimer);
    restTimer = setTimeout(() => {
      if (queue.length || active) return;
      statusEl.classList.remove("ab-show");
      for (const c of cursors) if (!c.busy) c.el.classList.add("ab-rest");
    }, 450);
  }
 
  function wake() {
    clearTimeout(restTimer);
    for (const c of cursors) c.el.classList.remove("ab-rest");
  }
 
  async function buildWindow(win) {
    wake();
    const sp = speed();
    const parts = collectParts(win, 0, []);
    for (const p of parts) p.classList.add("ab-part");
    win.classList.add("ab-building");
    win.classList.remove("ab-pending");
    win.style.clipPath = "inset(0 100% 100% 0)";
 
    const team = await acquire(Math.min(PER_JOB, Math.max(2, Math.ceil(parts.length / 2))));
    const lead = team[0];
    setStatus("Building “" + titleOf(win) + "” · " + built + " of " + total);
 
    await Promise.all(
      team.map((c, i) => moveTo(c, win, 0, 0, rand(520, 760) * sp, 6 + i * 10, 8 + i * 6))
    );
    click(lead);
 
    const rect = win.getBoundingClientRect();
    const visH = Math.min(rect.height, innerHeight * 0.75);
    const fyMax = rect.height ? visH / rect.height : 1;
    const drawDur = Math.min(1100, 380 + rect.width * 0.5) * sp * TEMPO * lead.pace;
 
    const mq = document.createElement("div");
    mq.className = "ab-marquee";
    mq.style.setProperty("--ab-c", lead.el.style.getPropertyValue("--ab-c"));
    layer.appendChild(mq);
    const marquee = { el: mq, win, cursor: lead };
    marquees.add(marquee);
 
    lead.anchor = { el: win, fx: 0, fy: 0 };
    lead.from = null;
    const helpers = team.slice(1);
    helpers.forEach((c, i) => moveTo(c, win, 1, 0, (drawDur / (TEMPO * lead.pace)) * (0.7 + i * 0.1), -70 - i * 16, 10 + i * 10));
 
    const t0 = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        const t = Math.min(1, (now - t0) / drawDur);
        const k = ease(t);
        lead.anchor.fx = k;
        lead.anchor.fy = k * fyMax;
        win.style.clipPath =
          "inset(0 " + ((1 - k) * 100).toFixed(2) + "% " + ((1 - k * fyMax) * 100).toFixed(2) + "% 0)";
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    click(lead);
    marquees.delete(marquee);
    mq.classList.add("ab-marquee-out");
    setTimeout(() => mq.remove(), 260);
    win.style.clipPath = "inset(-24px -24px -24px -24px)";
    win.classList.add("ab-framed");
 
    const groups = groupParts(parts.filter((p) => p.isConnected));
    let gi = 0;
    await Promise.all(
      team.map(async (c, ci) => {
        await wait(ci * 90 * sp * TEMPO);
        while (gi < groups.length) {
          const g = groups[gi++];
          await assemble(c, g, sp);
        }
      })
    );
 
    for (const c of team) release(c);
  }
 
  /* ---------- typing motion for text blocks ---------- */

  const TEXT_TAGS = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "UL", "OL", "DL", "LABEL", "LEGEND", "OUTPUT"]);
  const TEXT_SEL = ".insight,.chart-subtitle,.hint,.toolbar-note,.how,.section-head,.status-bar-field,.chart-legend";

  function isTextPart(el) {
    if (el.querySelector("canvas,svg,img,input,select,button,details,table,.js-plotly-plot,.chart,.d3-chart,.metric-card,fieldset")) return false;
    if ((el.textContent || "").trim().length < 4) return false;
    return TEXT_TAGS.has(el.tagName) || el.matches(TEXT_SEL);
  }

  // The cursor "types" the block: characters appear in bursts with pauses at spaces and punctuation,
  // line by line, and the arrow shakes a little with every keystroke.
  async function typeText(c, p, sp) {
    const text = (p.textContent || "").replace(/\s+/g, " ").trim();
    const n = text.length;
    const cs = getComputedStyle(p);
    const r = p.getBoundingClientRect();
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
    const L = Math.max(1, Math.round(r.height / lh));
    const total = Math.min(1800, Math.max(300, n * 22)) * TEMPO * c.pace * Math.max(0.6, sp);

    const times = new Array(n);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      let d = rand(0.45, 1.5);
      const ch = text[i];
      if (ch === " ") d *= 1.7;
      else if (",.;:".includes(ch)) d *= 3.2;
      if (Math.random() < 0.035) d += 5;
      acc += d;
      times[i] = acc;
    }
    for (let i = 0; i < n; i++) times[i] = (times[i] / acc) * total;

    await moveTo(c, p, 0, 0.5 / L, rand(180, 320) * sp * TEMPO * c.pace, 0, 0);
    p.style.clipPath = "inset(0 100% 100% 0)";
    p.classList.add("ab-in");
    click(c);
    c.el.classList.add("ab-typing");

    await new Promise((resolve) => {
      const t0 = performance.now();
      let k = 0;
      let lastLine = 0;
      const step = (now) => {
        const el = now - t0;
        while (k < n && times[k] <= el) k++;
        const pos = (k / n) * L;
        const line = Math.min(L - 1, Math.floor(pos));
        const fr = k >= n ? 1 : pos - line;
        const y0 = (line / L) * 100;
        const y1 = ((line + 1) / L) * 100;
        const x = Math.max(0, Math.min(100, fr * 100));
        p.style.clipPath =
          "polygon(0 0,100% 0,100% " + y0.toFixed(2) + "%," + x.toFixed(2) + "% " + y0.toFixed(2) + "%," +
          x.toFixed(2) + "% " + y1.toFixed(2) + "%,0 " + y1.toFixed(2) + "%)";
        c.from = null;
        c.anchor = { el: p, fx: Math.min(0.995, fr), fy: (line + 0.5) / L, dx: rand(-1.2, 1.2), dy: rand(-2, 2) };
        if (line !== lastLine) { lastLine = line; click(c); }
        if (k < n) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    p.style.clipPath = "";
    c.el.classList.remove("ab-typing");
  }

  async function assemble(c, group, sp) {
    const first = group[0];
    const r = first.getBoundingClientRect();
    const onScreen = r.bottom > -40 && r.top < innerHeight + 40;
    if (!onScreen || r.width < 2 || r.height < 2) {
      for (const p of group) reveal(p, 0);
      return;
    }
    if (group.length === 1 && isTextPart(first)) {
      await typeText(c, first, sp);
      return;
    }
    await moveTo(c, first, 0.02, 0.5, rand(260, 420) * sp, 0, 0);
    click(c);
    const dur = Math.min(900, 260 + r.width * 0.45) * sp * TEMPO * c.pace;
    for (const p of group) reveal(p, dur);
    c.from = { x: c.x, y: c.y };
    c.anchor = { el: first, fx: 0.98, fy: 0.5 };
    c.t0 = performance.now();
    c.dur = dur;
    await new Promise((res) => (c.arrive = res));
  }
 
  function reveal(p, dur) {
    if (!dur || !p.animate) {
      p.classList.add("ab-in");
      return;
    }
    p.classList.add("ab-in", "ab-scan");
    const a = p.animate(
      [
        { clipPath: "inset(0 100% 0 0)", opacity: 0.35, filter: "saturate(0) brightness(1.15)" },
        { clipPath: "inset(0 0% 0 0)", opacity: 1, filter: "saturate(1) brightness(1)" },
      ],
      { duration: dur, easing: "cubic-bezier(.4,0,.2,1)" }
    );
    a.onfinish = a.oncancel = () => p.classList.remove("ab-scan");
  }
 
  function finishWindow(win) {
    win.style.clipPath = "";
    win.classList.remove("ab-pending", "ab-building", "ab-framed");
    win.classList.add("ab-done");
    win.querySelectorAll(".ab-part").forEach((p) => {
      if (p.closest(".window") === win) p.classList.add("ab-in");
    });
  }
 
  /* ---------- observers ---------- */
 
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) enqueue(e.target);
    },
    { rootMargin: "0px 0px -12% 0px", threshold: 0.01 }
  );
 
  function scan(node) {
    if (!(node instanceof Element)) return;
    if (node.matches(".window")) register(node);
    node.querySelectorAll(".window").forEach(register);
  }
 
  function start() {
    buildLayer();
    setStatus("Agent swarm booting");
    scan(document.body);
    new MutationObserver((muts) => {
      for (const m of muts) m.addedNodes.forEach(scan);
    }).observe(document.body, { childList: true, subtree: true });
  }
 
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
 