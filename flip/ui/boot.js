/* Flip — the opening intro.

   A small point of light appears in the middle of the window, falls to the
   bottom middle, splits into two streams that run along the rounded window
   edge up to the top middle, and meets itself there in one pulse. Later stages
   open the app from that point in a soft expanding circle.

   Everything is one full-window WebGL quad. The light is a pure function of
   the clock: a dot, a short tail, and two streams that are lit by their arc
   position along the frame, so the glow follows the real window shape (corner
   radius included) instead of being faked with boxes. No logos, no text.

   The overlay's backdrop is its own near-black navy, whatever the app theme
   is, so the light reads the same in light and dark. The real UI is never
   screenshotted. When the run ends the canvas is removed, the temporary
   classes are cleared, and the loop stops.

   FlipBoot.replay() runs it again and FlipBoot.seek(ms) freezes one moment for
   inspection; both exist only with the debug flag on (see DEV below). */

(function () {
  "use strict";

  var doc = document.documentElement;

  var animOff = false;
  var quiet = false;
  var reduced = false;
  try {
    animOff = localStorage.getItem("flip.startupAnim") === "off";
  } catch (_) {}
  try {
    quiet = sessionStorage.getItem("flip.quietBoot") === "1";
  } catch (_) {}
  try {
    reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (_) {}

  /* Any intro at all, and whether it gets the light (not just a fade). */
  var show = !animOff && !quiet;
  var full = show && !reduced;

  if (quiet) doc.setAttribute("data-quiet-boot", "on");
  if (show) doc.classList.add("flip-booting");

  /* One clock, in milliseconds from the first frame. Everything drawn is a pure
     function of this and nothing else, so seeking to a moment draws exactly
     what a live run showed at that moment. T0 (the landing) is 1100. */
  var TIME = {
    dot: 250,
    dropStart: 250,
    dropEnd: 800,
    riseStart: 800,
    riseEnd: 1750,
    meet: 1780,
    end: 2600
  };

  var VERT = [
    "attribute vec2 aPos;",
    "void main() { gl_Position = vec4(aPos, 0.0, 1.0); }"
  ].join("\n");

  var FRAG = [
    "precision highp float;",
    "",
    "uniform vec2 uRes;",
    "uniform float uPix;",      // one device pixel, half-height units
    "uniform float uCssPix;",   // one CSS pixel, half-height units
    "uniform float uCorner;",   // window corner radius, half-height units
    "uniform float uInset;",    // the light runs just inside the window edge
    "uniform float uTime;",     // seconds since the show began
    "uniform float uDot;",      // the point in the middle
    "uniform float uDropY;",    // 0 at the middle, 1 at the bottom edge
    "uniform float uDropA;",    // the falling head
    "uniform float uLand;",     // the bloom where it lands
    "uniform float uHead;",     // each stream head, 0 bottom middle .. 1 top middle
    "uniform float uStreamA;",
    "uniform float uMeet;",
    "uniform float uMeetR;",
    "",
    "const vec3 STAGE = vec3(0.043, 0.055, 0.086);", // #0B0E16, the intro's own night
    "",
    "float sdRound(vec2 p, vec2 b, float r) {",
    "  vec2 q = abs(p) - b + r;",
    "  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;",
    "}",
    "",
    "/* Arc length along the window frame, normalised: 0 at the bottom middle,",
    "   1 at the top middle. The left and right halves are mirrors, so both",
    "   streams share one parameter and always meet at the same instant. */",
    "float edgeS(vec2 p, vec2 b, float r) {",
    "  float ax = abs(p.x);",
    "  float ay = abs(p.y);",
    "  float sx = b.x - r;",
    "  float sy = b.y - r;",
    "  float arc = 1.5707963 * r;",
    "  float L = 2.0 * sx + 2.0 * sy + 2.0 * arc;",
    "  float s;",
    "  if (ay > sy && ax > sx) {",
    "    float dx = ax - sx;",
    "    float dy = ay - sy;",
    "    /* The arc starts at the flat edge and ends on the straight side. */",
    "    float th = p.y > 0.0 ? atan(dy, dx) : atan(dx, dy);",
    "    float f = 1.0 - th / 1.5707963;",
    "    s = p.y > 0.0 ? sx + arc + 2.0 * sy + arc * f : sx + arc * f;",
    "  } else if (ay > sy) {",
    "    s = p.y > 0.0 ? L - ax : ax;",
    "  } else if (ax > sx) {",
    "    s = sx + arc + (p.y + sy);",
    "  } else {",
    "    s = p.y > 0.0 ? L - ax : ax;",
    "  }",
    "  return clamp(s / L, 0.0, 1.0);",
    "}",
    "",
    "void main() {",
    "  vec2 p = vec2((gl_FragCoord.x - 0.5 * uRes.x) * uPix,",
    "                (gl_FragCoord.y - 0.5 * uRes.y) * uPix);",
    "  float halfW = uRes.x / uRes.y;",
    "  vec2 box = vec2(halfW, 1.0) - uInset;",
    "  float r = min(uCorner, min(box.x, box.y) * 0.45);",
    "  float dist = abs(sdRound(p, box, r));",
    "  float s = edgeS(p, box, r);",
    "",
    "  vec3 tint = vec3(0.56, 0.70, 1.0);",
    "  vec3 emit = vec3(0.0);",
    "  float hot = 0.0;",
    "",
    "  /* the point in the middle */",
    "  if (uDot > 0.001) {",
    "    float dp = length(p);",
    "    float core = exp(-pow(dp / (1.25 * uCssPix), 2.0));",
    "    float near = exp(-pow(dp / (10.0 * uCssPix), 2.0));",
    "    float haze = exp(-pow(dp / (44.0 * uCssPix), 2.0));",
    "    emit += tint * uDot * (near * 0.75 + haze * 0.17);",
    "    emit += vec3(1.0) * uDot * core * 0.95;",
    "    hot = max(hot, uDot * (core + near * 0.5));",
    "  }",
    "",
    "  /* the fall: a small head with a short soft tail, never a beam */",
    "  if (uDropA > 0.001) {",
    "    vec2 head = vec2(0.0, -uDropY);",
    "    float above = p.y - head.y;",
    "    float tail = above > 0.0 ? exp(-above / 0.075) : 0.0;",
    "    float w = mix(1.1, 3.2, clamp(tail, 0.0, 1.0)) * uCssPix;",
    "    float lat = exp(-pow(p.x / w, 2.0));",
    "    float dh = length(p - head);",
    "    float core = exp(-pow(dh / (1.35 * uCssPix), 2.0));",
    "    float near = exp(-pow(dh / (11.0 * uCssPix), 2.0));",
    "    float haze = exp(-pow(dh / (40.0 * uCssPix), 2.0));",
    "    emit += tint * uDropA * (tail * lat * 0.55 + near * 0.85 + haze * 0.18);",
    "    emit += vec3(1.0) * uDropA * core * 0.95;",
    "    hot = max(hot, uDropA * (core + near * 0.55 + tail * lat * 0.25));",
    "  }",
    "",
    "  /* the bloom where the light lands and splits */",
    "  if (uLand > 0.001) {",
    "    float dl = length(p - vec2(0.0, -0.96));",
    "    float near = exp(-pow(dl / (13.0 * uCssPix), 2.0));",
    "    float haze = exp(-pow(dl / (46.0 * uCssPix), 2.0));",
    "    emit += tint * uLand * (near * 0.9 + haze * 0.26);",
    "    hot = max(hot, uLand * near * 0.6);",
    "  }",
    "",
    "  /* the two streams: near-white core, saturated inner glow, wide bloom; a",
    "     tail behind the head that fades out smoothly, and almost nothing ahead */",
    "  if (uStreamA > 0.001) {",
    "    float rel = uHead - s;",
    "    float behind = rel > 0.0 ? exp(-rel / 0.13) : 0.0;",
    "    float ahead = rel <= 0.0 ? exp(rel / 0.014) * 0.12 : 0.0;",
    "    float lit = clamp(behind + ahead, 0.0, 1.0) * uStreamA;",
    "    float headGlow = exp(-pow(rel / 0.022, 2.0)) * uStreamA;",
    "    float breathe = 1.0 + 0.15 * sin(s * 52.0 + uTime * 7.2);",
    "    float shimmer = 0.92 + 0.08 * sin(s * 74.0 - uTime * 4.6);",
    "    float core = exp(-pow(dist / (1.0 * uCssPix * breathe), 2.0));",
    "    float near = exp(-pow(dist / (4.6 * uCssPix * breathe), 2.0));",
    "    float haze = exp(-pow(dist / (20.0 * uCssPix * breathe), 2.0));",
    "    emit += tint * lit * shimmer * (near * 1.15 + haze * 0.42);",
    "    emit += tint * headGlow * (near * 1.1 + haze * 0.5);",
    "    emit += vec3(1.0) * lit * core * 0.95;",
    "    emit += vec3(1.0) * headGlow * core * 0.8;",
    "    hot = max(hot, lit * (core + near * 0.45));",
    "  }",
    "",
    "  /* the meet: one pulse at the top middle, with a ring that spreads from it */",
    "  if (uMeet > 0.001) {",
    "    float dm = length(p - vec2(0.0, box.y));",
    "    float core = exp(-pow(dm / (1.6 * uCssPix), 2.0));",
    "    float near = exp(-pow(dm / (14.0 * uCssPix), 2.0));",
    "    float haze = exp(-pow(dm / (52.0 * uCssPix), 2.0));",
    "    float ring = exp(-pow((dm - uMeetR) / (2.4 * uCssPix), 2.0)) * 0.5;",
    "    emit += tint * uMeet * (near * 0.85 + haze * 0.2 + ring);",
    "    emit += vec3(1.0) * uMeet * core;",
    "    hot = max(hot, uMeet * (core + near * 0.4 + ring * 0.4));",
    "  }",
    "",
    "  emit *= 1.0;",
    "  gl_FragColor = vec4(STAGE + emit, 1.0);",
    "}"
  ].join("\n");

  var splash = null;
  var canvas = null;
  var gl = null;
  var prog = null;
  var attrs = {};
  var uni = {};
  var buf = null;

  var running = false;
  var state = "hold";       // hold | run | seek
  var t0 = 0;
  var frozen = -1;
  var raf = 0;
  var finished = false;
  var timers = [];
  var dpr = 1;

  function later(fn, ms) {
    timers.push(setTimeout(function () {
      if (!finished) fn();
    }, ms));
  }

  function clearTimers() {
    for (var i = 0; i < timers.length; i++) clearTimeout(timers[i]);
    timers = [];
  }

  /* ------------------------------------------------------------ the clock */

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function smooth(v) {
    v = clamp01(v);
    return v * v * (3 - 2 * v);
  }

  function easeInOut(v) {
    v = clamp01(v);
    return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
  }

  function cubicIn(v) {
    v = clamp01(v);
    return v * v * v;
  }

  /* A smooth bump centred at `at`, zero outside ±width. */
  function bell(t, at, width) {
    var d = (t - at) / width;
    if (d <= -1 || d >= 1) return 0;
    return Math.cos(d * 1.5707963);
  }

  function paint(now) {
    if (!gl) return;
    var t = state === "run" ? now - t0 : state === "seek" ? frozen : 0;
    frameUniforms(t);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (splash && !splash.classList.contains("is-live")) splash.classList.add("is-live");
    if (state === "run" && t >= TIME.end) finish();
  }

  function frameUniforms(t) {
    var dotOn = smooth(t / TIME.dot) * (1 - smooth((t - TIME.dot) / 100));

    var landP = clamp01((t - TIME.dropStart) / (TIME.dropEnd - TIME.dropStart));
    var dropY = 0.965 * cubicIn(t < TIME.dropEnd ? landP : 1);
    var dropA = smooth((t - TIME.dropStart) / 120) * (1 - smooth((t - TIME.dropEnd) / 220));
    var land = bell(t, TIME.dropEnd, 200);

    var riseP = smooth((t - TIME.riseStart) / (TIME.riseEnd - TIME.riseStart));
    var head = easeInOut(riseP);
    var streamA = smooth((t - TIME.riseStart) / 160) * (1 - smooth((t - TIME.meet) / 280));
    var meet = bell(t, TIME.meet, 240);
    var meetR = 0.55 * smooth((t - TIME.meet + 60) / 360);

    gl.uniform1f(uni.uTime, t / 1000);
    gl.uniform1f(uni.uDot, dotOn);
    gl.uniform1f(uni.uDropY, dropY);
    gl.uniform1f(uni.uDropA, dropA);
    gl.uniform1f(uni.uLand, land);
    gl.uniform1f(uni.uHead, head);
    gl.uniform1f(uni.uStreamA, streamA);
    gl.uniform1f(uni.uMeet, meet);
    gl.uniform1f(uni.uMeetR, meetR);
  }

  function loop(now) {
    raf = 0;
    if (!running) return;
    paint(now);
    if (running) raf = requestAnimationFrame(loop);
  }

  function kick() {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  }

  /* ------------------------------------------------------------------ gl */

  function compile(type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      if (window.console) console.warn("flip intro: shader", gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function initGL() {
    if (!canvas) return false;
    try {
      gl = canvas.getContext("webgl", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "high-performance"
      }) || canvas.getContext("experimental-webgl");
    } catch (_) {
      gl = null;
    }
    if (!gl) return false;

    var vs = compile(gl.VERTEX_SHADER, VERT);
    var fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) {
      gl = null;
      return false;
    }
    prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      if (window.console) console.warn("flip intro: link", gl.getProgramInfoLog(prog));
      gl = null;
      return false;
    }
    gl.useProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    attrs.aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(attrs.aPos);
    gl.vertexAttribPointer(attrs.aPos, 2, gl.FLOAT, false, 0, 0);

    var names = ["uRes", "uPix", "uCssPix", "uCorner", "uInset", "uTime", "uDot", "uDropY",
      "uDropA", "uLand", "uHead", "uStreamA", "uMeet", "uMeetR"];
    for (var i = 0; i < names.length; i++) uni[names[i]] = gl.getUniformLocation(prog, names[i]);

    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0.043, 0.055, 0.086, 1);

    /* A replay drops the previous canvas, and its context-lost event arrives a
       beat later: only the canvas this renderer owns may end the show. */
    var own = canvas;
    canvas.addEventListener("webglcontextlost", function (event) {
      event.preventDefault();
      if (canvas !== own || finished) return;
      finish();
    }, false);

    window.addEventListener("resize", resize);
    resize();
    return true;
  }

  function resize() {
    if (!gl || !canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(window.innerWidth * dpr));
    var h = Math.max(1, Math.round(window.innerHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.043, 0.055, 0.086, 1);
    gl.uniform2f(uni.uRes, w, h);
    gl.uniform1f(uni.uPix, 2 / h);
    gl.uniform1f(uni.uCssPix, 2 / Math.max(1, window.innerHeight));
    /* The OS rounds the window by about 8 CSS px; the streams follow it. */
    gl.uniform1f(uni.uCorner, 10 / Math.max(1, window.innerHeight));
    /* The bloom needs room to breathe: the path sits a few pixels inside the
       window, so half of it is not cut off by the edge. */
    gl.uniform1f(uni.uInset, 11 / Math.max(1, window.innerHeight));
  }

  /* ------------------------------------------------------------------ life */

  function ready() {
    return new Promise(function (resolve) {
      var settled = false;
      function fire() {
        if (settled) return;
        settled = true;
        requestAnimationFrame(function () {
          requestAnimationFrame(resolve);
        });
      }
      var cap = setTimeout(fire, 4000);
      var waits = [];
      if (document.fonts && document.fonts.ready) waits.push(document.fonts.ready);
      if (window.__flipReady) waits.push(Promise.resolve());
      else waits.push(new Promise(function (done) {
        window.addEventListener("flip-ready", done, { once: true });
      }));
      Promise.all(waits).then(function () {
        clearTimeout(cap);
        fire();
      });
    });
  }

  function startShow() {
    if (finished || !running || state !== "hold") return;
    state = "run";
    t0 = performance.now();
    kick();
  }

  function fadeOut() {
    if (!splash) return finish();
    splash.classList.add("is-out");
    later(finish, 280);
  }

  function cleanup() {
    if (finished) return;
    finished = true;
    running = false;
    clearTimers();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    window.removeEventListener("resize", resize);
    doc.classList.remove("flip-booting");

    var node = splash;
    splash = null;
    canvas = null;
    if (node && node.parentNode) {
      node.classList.add("is-out");
      setTimeout(function () {
        if (node.parentNode) node.parentNode.removeChild(node);
      }, 300);
    }
    if (gl) {
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
    }
    gl = null;
    prog = null;
    buf = null;
    uni = {};
    attrs = {};
    window.dispatchEvent(new Event("flip-booted"));
  }

  function finish() {
    cleanup();
  }

  function mount() {
    var node = document.getElementById("boot-splash");
    if (!node) return null;
    splash = node;
    canvas = node.querySelector("canvas");
    return node;
  }

  function engine() {
    finished = false;
    state = "hold";
    frozen = -1;
    doc.classList.add("flip-booting");
    var stale = document.querySelectorAll("#boot-splash");
    for (var i = 0; i < stale.length; i++) {
      if (stale[i].parentNode) stale[i].parentNode.removeChild(stale[i]);
    }
    var node = document.createElement("div");
    node.id = "boot-splash";
    node.className = "boot-splash";
    node.setAttribute("aria-hidden", "true");
    var c = document.createElement("canvas");
    c.className = "boot-glow";
    node.appendChild(c);
    document.body.appendChild(node);
    splash = node;
    canvas = c;
    if (!initGL()) return fadeOut();
    running = true;
    kick();
    ready().then(startShow);
  }

  /* Debug hooks, present only with the flag on, so a normal launch has none. */
  var DEV = false;
  try {
    DEV = localStorage.getItem("flip.introDebug") === "1" || location.hash === "#intro";
  } catch (_) {}
  if (DEV) {
    window.__intro = {
      replay: function () {
        if (!finished) cleanup();
        engine();
        state = "run";
        t0 = performance.now();
        kick();
      },
      /* t is milliseconds from the first frame. */
      seek: function (t) {
        if (!finished) cleanup();
        engine();
        state = "seek";
        frozen = Math.max(0, Number(t) || 0);
        kick();
      }
    };
  }

  function begin() {
    if (!show) {
      var plain = document.getElementById("boot-splash");
      if (plain && plain.parentNode) plain.parentNode.removeChild(plain);
      doc.classList.remove("flip-booting");
      window.dispatchEvent(new Event("flip-booted"));
      return;
    }
    mount();
    if (!full) {
      ready().then(fadeOut);
      return;
    }
    engine();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin);
  else begin();
})();
