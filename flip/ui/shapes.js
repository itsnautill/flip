/* Flip — the expressive background shapes.

   The seventeen simple shapes from the design's shape sheet (circle, diamond,
   fan, pentagon, arch, hexagon, dome, squircle, square, flower, triangles,
   gem, egg, pill, scallops) live behind all content in accent tints. With
   the Floating setting on they rise up the screen and respawn below it.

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
    /* The shape sheet, 1:1: the seventeen simple/soft shapes the design
       kept — no spiky bursts, no daisies, no clover, no heart. Cookie
       rounding is in pixels of the 100x100 box. */
    "circle": function () {
      return "M12 50a38 38 0 1 0 76 0a38 38 0 1 0-76 0Z";
    },
    /* rounded diamond, point up */
    "diamond": function () { return cookiePath(4, 18, 0); },
    /* fan: a quarter disc, right angle at the bottom left */
    "fan": function () {
      return "M18 29L18 80Q18 88 26 88L76 88Q84 88 83.6 81.1A66 66 0 0 0 24.9 22.4Q18 22 18 29Z";
    },
    "pentagon": function () { return cookiePath(5, 12, 0); },
    "arch": function () {
      return "M14 96V46a36 36 0 0 1 72 0v50Z";
    },
    "hexagon": function () { return cookiePath(6, 13, Math.PI / 6); },
    /* dome: half disc, flat bottom */
    "dome": function () {
      return "M12 76A38 38 0 0 1 88 76L88 78Q88 82 84 82H16Q12 82 12 78Z";
    },
    /* squircle that bulges past its corners */
    "puffy": function () { return superellipse(3.2); },
    "square": function () {
      return "M32 12H68Q88 12 88 32V68Q88 88 68 88H32Q12 88 12 68V32Q12 12 32 12Z";
    },
    /* eight rounded petals with soft notches */
    "flower": function () { return polarPath(0.78, 0.22, 8, 0); },
    "triangle": function () { return cookiePath(3, 12, 0); },
    /* gem: soft pentagon, point down */
    "gem": function () { return cookiePath(5, 9, Math.PI); },
    "egg": function () {
      return "M50 10C70 10 84 28 84 50C84 72 70 90 50 90C30 90 16 72 16 50C16 28 30 10 50 10Z";
    },
    /* pill standing up: two stacked lobes with a soft waist */
    "pill": function () { return polarPath(0.7, 0.3, 2, 0); },
    /* a triangle so soft it reads as a blob */
    "soft-triangle": function () { return cookiePath(3, 30, 0); },
    "scallop-8": function () { return polarPath(0.87, 0.13, 9, 0.3); },
    "scallop-12": function () { return polarPath(0.9, 0.1, 12, 0); }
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
  var covered = false; /* a dialog overlay is open: the shapes are hidden behind it */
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
    if (!running || covered) {
      running = false;
      return;
    }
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
    if (running || still() || covered) return;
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

    /* Every dialog (settings, pickers, the language sheet) hangs an .overlay
       off #modal-root and fully covers the window, so spinning the shapes
       behind it only pays to re-render the two stacked frosted layers above
       them — the worst FPS sink on weaker GPUs. Park the loop while one is
       open and wake it when the last one leaves. */
    var modalRoot = document.getElementById("modal-root");
    if (modalRoot) {
      var syncCover = function () {
        var now = !!modalRoot.querySelector(".overlay");
        if (now === covered) return;
        covered = now;
        if (covered) {
          running = false;
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
        } else if (!still()) {
          last = 0;
          ensureRunning();
        }
      };
      if (window.MutationObserver) {
        new MutationObserver(syncCover).observe(modalRoot, { childList: true });
      }
      syncCover();
    }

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
