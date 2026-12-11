/* Flip — the expressive background shapes.

   A handful of Material 3 Expressive-style shapes (cookies, clover, flower,
   sunny, burst, soft burst, puffy, pill, arch, gem, heart) live behind all
   content. They spin around their own centres forever; with the Floating
   setting on they also rise up the screen and respawn below it.

   Everything animates with transform only, one shared requestAnimationFrame
   loop, the same handful of elements reused for the whole session. The loop
   sleeps while the window is hidden, and reduce motion (the Snappy setting or
   Windows reduce motion) leaves the shapes parked. */

(function () {
  "use strict";

  /* ------------------------------------------------------------ shapes ---- */

  /* Each generator returns an SVG path in a 100x100 box centred on (50,50).
     Cookies are the M3 "cookie" family: regular polygons with soft corners.
     The organic shapes are polar curves — smooth, closed, no straight runs. */

  function pt(cx, cy, r, a) {
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }

  /* A regular polygon whose corners are rounded by `round` (0..0.5 of a side).
     Walks the edges and rounds each corner with a quadratic curve. */
  function cookiePath(sides, round, rot) {
    var cx = 50, cy = 50;
    var r = 46;
    var step = (Math.PI * 2) / sides;
    var start = (rot || 0) - Math.PI / 2;
    var pts = [];
    for (var i = 0; i < sides; i++) pts.push(pt(cx, cy, r, start + i * step));
    var d = "";
    for (var j = 0; j < sides; j++) {
      var prev = pts[(j - 1 + sides) % sides];
      var cur = pts[j];
      var next = pts[(j + 1) % sides];
      /* trim the ends of each edge by the rounding, then curve through the corner */
      var l1 = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
      var l2 = Math.hypot(next[0] - cur[0], next[1] - cur[1]);
      var t1 = Math.min(round, l1 * 0.5) / l1;
      var t2 = Math.min(round, l2 * 0.5) / l2;
      var a = [cur[0] + (prev[0] - cur[0]) * t1, cur[1] + (prev[1] - cur[1]) * t1];
      var b = [cur[0] + (next[0] - cur[0]) * t2, cur[1] + (next[1] - cur[1]) * t2];
      d += (j === 0 ? "M" + a[0].toFixed(2) + " " + a[1].toFixed(2) : "L" + a[0].toFixed(2) + " " + a[1].toFixed(2));
      d += "Q" + cur[0].toFixed(2) + " " + cur[1].toFixed(2) + " " + b[0].toFixed(2) + " " + b[1].toFixed(2);
    }
    return d + "Z";
  }

  /* Polar curve: r(θ) = base + amp·cos(harmonics·θ). With enough sample
     points the result is a smooth organic blob — clover, flower, sunny. */
  function polarPath(base, amp, lobes, phase) {
    var d = "";
    var n = 120;
    for (var i = 0; i <= n; i++) {
      var a = (i / n) * Math.PI * 2;
      var r = 46 * (base + amp * Math.cos(lobes * a + (phase || 0)));
      var p = pt(50, 50, r, a - Math.PI / 2);
      d += (i === 0 ? "M" : "L") + p[0].toFixed(2) + " " + p[1].toFixed(2);
    }
    return d + "Z";
  }

  /* A burst: alternating spike tips and valleys, rounded on both ends.
     tips = number of points; depth = how far the valleys cut in (0..1). */
  function burstPath(tips, depth, rot) {
    var cx = 50, cy = 50, outer = 47, inner = outer * (1 - depth);
    var step = Math.PI / tips;
    var start = (rot || 0) - Math.PI / 2;
    var d = "";
    var prev = null;
    for (var i = 0; i <= tips * 2; i++) {
      var r = i % 2 === 0 ? outer : inner;
      var p = pt(cx, cy, r, start + i * step);
      if (!prev) {
        d = "M" + p[0].toFixed(2) + " " + p[1].toFixed(2);
      } else {
        /* round each leg with a slight curve so spikes read soft */
        var mx = (prev[0] + p[0]) / 2, my = (prev[1] + p[1]) / 2;
        d += "Q" + mx.toFixed(2) + " " + my.toFixed(2) + " " + p[0].toFixed(2) + " " + p[1].toFixed(2);
      }
      prev = p;
    }
    return d + "Z";
  }

  function superellipse(n) {
    /* puffy: a squircle that bulges past its bounding box corners */
    var d = "";
    var samples = 90;
    for (var i = 0; i <= samples; i++) {
      var a = (i / samples) * Math.PI * 2;
      var ca = Math.cos(a), sa = Math.sin(a);
      var x = 50 + 47 * Math.sign(ca) * Math.pow(Math.abs(ca), 2 / n);
      var y = 50 + 47 * Math.sign(sa) * Math.pow(Math.abs(sa), 2 / n);
      d += (i === 0 ? "M" : "L") + x.toFixed(2) + " " + y.toFixed(2);
    }
    return d + "Z";
  }

  var GEMS = {
    /* 4-sided cookie, soft */
    "cookie-4": function () { return cookiePath(4, 0.34, Math.PI / 4); },
    "cookie-6": function () { return cookiePath(6, 0.3, 0); },
    "cookie-7": function () { return cookiePath(7, 0.28, 0.2); },
    "cookie-9": function () { return cookiePath(9, 0.26, 0.1); },
    "cookie-12": function () { return cookiePath(12, 0.24, 0); },
    "clover": function () { return polarPath(0.72, 0.28, 4, 0); },
    "flower": function () { return polarPath(0.78, 0.22, 6, 0); },
    "sunny": function () { return polarPath(0.86, 0.14, 12, 0); },
    "burst": function () { return burstPath(8, 0.42, 0.35); },
    "soft-burst": function () { return burstPath(6, 0.26, 0.5); },
    "puffy": function () { return superellipse(3.2); },
    "pill": function () {
      return "M26 18h48a32 32 0 0 1 0 64H26a32 32 0 0 1 0-64Z";
    },
    "arch": function () {
      return "M14 96V46a36 36 0 0 1 72 0v50Z";
    },
    "gem": function () { return cookiePath(6, 0.12, Math.PI / 6); },
    "heart": function () {
      return "M50 88C22 68 8 52 8 34 8 20 19 10 32 10c8 0 14 4 18 10 4-6 10-10 18-10 13 0 24 10 24 24 0 18-14 34-42 54Z";
    }
  };

  var SHAPE_NAMES = Object.keys(GEMS);
  var cache = {};

  function pathOf(name) {
    if (!cache[name]) cache[name] = GEMS[name]();
    return cache[name];
  }

  /* ------------------------------------------------------------- state ---- */

  var layer = null;
  var shapes = [];
  var floating = false;
  var running = false;
  var raf = 0;
  var last = 0;
  var reduced = false;
  var vw = 0, vh = 0;

  function still() {
    if (reduced) return true;
    var m = document.documentElement.getAttribute("data-motion");
    return m === "snappy";
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  /* Resting spots: a ring of slots near the edges, partly off screen, so the
     shapes spread out instead of bunching in the middle. */
  function restSpot(shape, index) {
    var s = shape.size;
    var edge = index % 4;
    var along = rand(0.05, 0.9);
    var off = rand(0.12, 0.42); /* how far it hangs off the edge */
    var x, y;
    if (edge === 0) { x = along * vw; y = -s * off; }               /* top */
    else if (edge === 1) { x = vw - s * (1 - off); y = along * vh; } /* right */
    else if (edge === 2) { x = along * vw; y = vh - s * (1 - off); } /* bottom */
    else { x = -s * off; y = along * vh; }                           /* left */
    return { x: x, y: y };
  }

  function makeShape(index) {
    var el = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    el.setAttribute("viewBox", "0 0 100 100");
    el.setAttribute("class", "bg-shape tone-" + (index % 4));
    var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    var name = pick(SHAPE_NAMES);
    path.setAttribute("d", pathOf(name));
    el.appendChild(path);

    var size = rand(130, 380);
    var spot = restSpot({ size: size }, index);
    var shape = {
      el: el,
      size: size,
      name: name,
      rot: rand(0, 360),
      speed: (360 / rand(12, 30)) * (Math.random() < 0.4 ? -1 : 1),
      x: spot.x,
      y: spot.y,
      rest: spot,
      swayAmp: rand(8, 26),
      swayFreq: rand(0.15, 0.4),
      swayPhase: rand(0, Math.PI * 2),
      trip: rand(20, 40),
      age: 0,
      mode: "rest",
      settleFrom: null,
      settleT: 0
    };
    el.style.width = size + "px";
    el.style.height = size + "px";
    return shape;
  }

  function paint(shape) {
    shape.el.style.transform =
      "translate3d(" + shape.x.toFixed(1) + "px," + shape.y.toFixed(1) + "px,0) rotate(" +
      shape.rot.toFixed(2) + "deg)";
  }

  /* ------------------------------------------------------------- float ---- */

  function startFloat(shape, now) {
    shape.mode = "float";
    shape.age = 0;
    shape.floatX = shape.x;
    shape.floatBaseX = shape.x;
  }

  function respawn(shape) {
    shape.size = rand(130, 380);
    shape.el.style.width = shape.size + "px";
    shape.el.style.height = shape.size + "px";
    var name = pick(SHAPE_NAMES);
    if (name !== shape.name) {
      shape.name = name;
      shape.el.firstChild.setAttribute("d", pathOf(name));
    }
    shape.rot = rand(0, 360);
    shape.floatBaseX = rand(0.05, 0.95) * (vw - shape.size);
    shape.x = shape.floatBaseX;
    shape.y = vh + shape.size * rand(0.1, 0.5);
    shape.age = 0;
    shape.trip = rand(20, 40);
  }

  function settleTo(shape) {
    shape.mode = "settle";
    shape.settleFrom = { x: shape.x, y: shape.y };
    shape.rest = restSpot(shape, Math.floor(rand(0, 4)));
    shape.settleT = 0;
  }

  /* -------------------------------------------------------------- loop ---- */

  function frame(now) {
    raf = 0;
    if (!running) return;
    if (document.hidden) {
      /* The window is hidden or minimised: stop the clock, resume on wake. */
      last = 0;
      running = true;
      raf = requestAnimationFrame(frame);
      return;
    }
    if (!last) last = now;
    var dt = Math.min((now - last) / 1000, 0.1);
    last = now;

    for (var i = 0; i < shapes.length; i++) {
      var s = shapes[i];
      s.rot += s.speed * dt;
      if (s.mode === "rest") {
        /* parked; only the spin moves */
      } else if (s.mode === "float") {
        s.age += dt;
        var k = s.age / s.trip; /* 0..1 over the trip */
        s.y = s.y - (vh + s.size * 1.5) * (dt / s.trip);
        s.x = s.floatBaseX + Math.sin(s.age * s.swayFreq * Math.PI * 2 + s.swayPhase) * s.swayAmp;
        if (k >= 1 || s.y < -s.size * 1.2) respawn(s);
      } else if (s.mode === "settle") {
        s.settleT = Math.min(1, s.settleT + dt / 0.9);
        var e = 1 - Math.pow(1 - s.settleT, 3); /* cubic out */
        s.x = s.settleFrom.x + (s.rest.x - s.settleFrom.x) * e;
        s.y = s.settleFrom.y + (s.rest.y - s.settleFrom.y) * e;
        if (s.settleT >= 1) s.mode = "rest";
      }
      paint(s);
    }
    raf = requestAnimationFrame(frame);
  }

  function ensureRunning() {
    if (running || still()) return;
    running = true;
    last = 0;
    if (!raf) raf = requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------ public ---- */

  function spawn() {
    vw = window.innerWidth;
    vh = window.innerHeight;
    var count = 5 + Math.floor(Math.random() * 4); /* 5-8 */
    for (var i = 0; i < count; i++) {
      var s = makeShape(i);
      paint(s);
      layer.appendChild(s.el);
      shapes.push(s);
    }
  }

  function setFloat(on) {
    floating = on;
    try {
      window.localStorage.setItem("flip.bgShapes", on ? "float" : "spin");
    } catch (_) { /* storage refused; the session still gets shapes */ }
    if (!layer) return;
    for (var i = 0; i < shapes.length; i++) {
      var s = shapes[i];
      if (on && s.mode !== "float") startFloat(s);
      else if (!on && s.mode !== "rest") settleTo(s);
    }
    ensureRunning();
  }

  function isFloat() {
    return floating;
  }

  function init() {
    reduced = window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    layer = document.getElementById("bg-shapes");
    if (!layer) return;
    spawn();

    var saved = "float";
    try {
      saved = window.localStorage.getItem("flip.bgShapes") || "float";
    } catch (_) {}
    floating = saved === "float";
    if (floating && !still()) {
      for (var i = 0; i < shapes.length; i++) startFloat(shapes[i]);
    }

    if (!still()) ensureRunning();

    var resizeTimer = 0;
    window.addEventListener("resize", function () {
      vw = window.innerWidth;
      vh = window.innerHeight;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        for (var i = 0; i < shapes.length; i++) {
          var s = shapes[i];
          if (s.mode === "rest") {
            s.rest = restSpot(s, i % 4);
            s.x = s.rest.x;
            s.y = s.rest.y;
            paint(s);
          }
        }
      }, 150);
    });

    /* Wake the loop when the window comes back; the loop itself parks while
       document.hidden. */
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) {
        last = 0;
        if (!still()) ensureRunning();
      }
    });

    /* The motion setting can flip at runtime (Settings > motion, or the
       system theme of reduce motion); re-read it live. */
    window.addEventListener("flip-motion", function () {
      reduced = window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (still()) {
        running = false;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      } else {
        ensureRunning();
      }
    });
  }

  window.FlipShapes = {
    init: init,
    setFloat: setFloat,
    isFloat: isFloat
  };

  /* Deferred script: the DOM is parsed, the layer exists. */
  init();
})();
