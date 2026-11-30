/* Vista-style soap bubble markers for Plotly scatter traces with meta "vista-bubble".
   Loaded once by index.html; every Plotly chart on the page is watched, and any scatter trace tagged
   meta: "vista-bubble" gets glossy bubbles that keep each point's opacity (used for cross-filter dimming). */
(function () {
  var SVGNS = "http://www.w3.org/2000/svg";
  var TAG = "vista-bubble";

  function el(name, attrs, parent) {
    var n = document.createElementNS(SVGNS, name);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function isTagged(trace) {
    var m = trace && trace.meta;
    return m === TAG || (Array.isArray(m) && m.indexOf(TAG) !== -1);
  }

  function rimColor(trace) {
    var mk = trace.marker || {};
    var c = (mk.line && typeof mk.line.color === "string" && mk.line.color) ||
            (typeof mk.color === "string" && mk.color) || "#56B4E9";
    return c;
  }

  function defsFor(gd) {
    var svg = gd.querySelector("svg.main-svg");
    var defs = svg.querySelector("defs.vista-defs");
    if (!defs) defs = el("defs", { "class": "vista-defs" }, svg);
    return defs;
  }

  function ensureGradients(gd, color) {
    var key = color.replace(/[^a-z0-9]/gi, "");
    var id = "vb-" + (gd.id || "g") + "-" + key;
    var defs = defsFor(gd);
    if (!defs.querySelector("#" + id + "-body")) {
      var body = el("radialGradient", { id: id + "-body", cx: "50%", cy: "50%", r: "50%" }, defs);
      [["0%", 0.03], ["70%", 0.07], ["88%", 0.22], ["96%", 0.75], ["100%", 0.15]].forEach(function (s) {
        el("stop", { offset: s[0], "stop-color": color, "stop-opacity": s[1] }, body);
      });
      var shine = el("radialGradient", { id: id + "-shine", cx: "50%", cy: "50%", r: "50%" }, defs);
      [["0%", 1], ["45%", 0.8], ["100%", 0]].forEach(function (s) {
        el("stop", { offset: s[0], "stop-color": "#ffffff", "stop-opacity": s[1] }, shine);
      });
      var glow = el("radialGradient", { id: id + "-glow", cx: "50%", cy: "50%", r: "50%" }, defs);
      [["0%", 0.18], ["100%", 0]].forEach(function (s) {
        el("stop", { offset: s[0], "stop-color": "#ffffff", "stop-opacity": s[1] }, glow);
      });
    }
    return id;
  }

  function drawBubble(parent, transform, r, id, color, opacity) {
    var g = el("g", { "class": "vista-gloss", transform: transform || "", "pointer-events": "none",
                      opacity: opacity == null || opacity === "" ? 1 : opacity });
    el("circle", { r: r, fill: "url(#" + id + "-body)" }, g);
    el("circle", { r: r * 0.985, fill: "none", stroke: color, "stroke-opacity": 0.5, "stroke-width": Math.max(0.6, r * 0.018) }, g);
    el("ellipse", { cx: r * 0.28, cy: r * 0.42, rx: r * 0.42, ry: r * 0.22, fill: "url(#" + id + "-glow)",
                    transform: "rotate(-35)" }, g);
    el("ellipse", { cx: -r * 0.36, cy: -r * 0.42, rx: r * 0.30, ry: r * 0.15, fill: "url(#" + id + "-shine)",
                    transform: "rotate(-38 " + (-r * 0.36) + " " + (-r * 0.42) + ")" }, g);
    parent.appendChild(g);
  }

  function radiusOf(path) {
    var d = path.getAttribute("d") || "";
    var m = d.match(/^M\s*([\d.]+)/);
    if (m) return parseFloat(m[1]);
    try { return path.getBBox().width / 2; } catch (e) { return 0; }
  }

  function enhance(gd) {
    if (!gd || !gd.querySelector) return;
    gd.querySelectorAll(".vista-gloss").forEach(function (n) { n.remove(); });

    gd.querySelectorAll(".scatterlayer g.trace").forEach(function (tg) {
      var cd = tg.__data__;
      var trace = cd && cd[0] && cd[0].trace;
      if (!isTagged(trace) || trace.visible !== true) return;
      var color = rimColor(trace);
      var id = ensureGradients(gd, color);
      var layer = tg.querySelector("g.points");
      if (!layer) return;
      layer.querySelectorAll("path.point").forEach(function (p) {
        var r = radiusOf(p);
        if (!r) return;
        var opacity = p.style.opacity;
        p.style.fill = "rgba(0,0,0,0)";
        p.style.stroke = "none";
        drawBubble(layer, p.getAttribute("transform"), r, id, color, opacity);
      });
    });

    gd.querySelectorAll(".legend g.traces").forEach(function (lg) {
      var d = lg.__data__;
      var trace = d && d[0] && d[0][0] && d[0][0].trace;
      if (!isTagged(trace)) return;
      var color = rimColor(trace);
      var id = ensureGradients(gd, color);
      lg.querySelectorAll("path.scatterpts").forEach(function (p) {
        p.style.fill = "rgba(0,0,0,0)";
        p.style.stroke = "none";
        drawBubble(p.parentNode, p.getAttribute("transform"), 8, id, color);
      });
    });
  }

  function attach(gd) {
    if (gd.__vistaBubbles || typeof gd.on !== "function") return;
    gd.__vistaBubbles = true;
    gd.on("plotly_afterplot", function () { enhance(gd); });
    enhance(gd);
  }

  function scan() {
    document.querySelectorAll(".js-plotly-plot").forEach(attach);
  }

  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState !== "loading") scan();
  else document.addEventListener("DOMContentLoaded", scan);
  window.VistaBubbles = { enhance: enhance, scan: scan };
})();
