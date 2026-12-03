/* Flip — the opening intro.

   A small white four-point star fades in at the centre of a black window, holds
   for a breath, then falls under its own weight into the bottom edge and is
   gone. The dashboard then comes up from black, all at once, and settles.

   No colour, no trails, no movement of the UI: the app itself never moves, it
   only gets lighter. Everything is drawn in one full-window WebGL quad as a
   pure function of a single clock (milliseconds from the first frame), so the
   developer seek draws exactly what a live run drew.

   The black stage is painted on the overlay itself and the cover is opaque from
   the first frame, so the window never flashes the theme background. At the end
   the canvas is removed, the temporary class is cleared and the loop stops.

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

  var show = !animOff && !quiet;
  var full = show && !reduced;

  if (quiet) doc.setAttribute("data-quiet-boot", "on");
  if (show) doc.classList.add("flip-booting");

  /* One clock, in milliseconds from the first frame. */
  var TIME = {
    in: 300,        // the star fades in at the centre
    fall: 600,      // it lets go and starts to drop
    land: 1150,     // it reaches the bottom edge
    gone: 1200,     // and is gone
    cover: 1320,    // the black cover starts lifting
    shown: 1680,    // the dashboard is fully lit
    end: 1800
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
    "uniform float uScale;",    // the 1280x720 design scale, clamped
    "uniform float uCover;",    // the black cover's opacity
    "uniform float uStarP;",    // the star's brightness
    "uniform float uStarY;",    // its centre, half-height units (0 = middle)
    "uniform float uStarS;",    // its size multiplier",
    "",
    "void main() {",
    "  vec2 p = vec2((gl_FragCoord.x - 0.5 * uRes.x) * uPix,",
    "                (gl_FragCoord.y - 0.5 * uRes.y) * uPix);",
    "  vec3 emit = vec3(0.0);",
    "  float starA = 0.0;",
    "",
    "  if (uStarP > 0.001) {",
    "    /* A four-point star: |x|^k + |y|^k = 1 with k below one, so the sides",
    "       curve in and the four tips stay sharp. Distances are turned into a",
    "       signed distance with the gradient, which keeps the edge clean at any",
    "       scale instead of stair-stepping. */",
    "    float R = max(21.0 * uScale * uCssPix * uStarS, 1e-6);",
    "    vec2 q = p - vec2(0.0, uStarY);",
    "    vec2 a = abs(q) / R;",
    "    float k = 0.62;",
    "    float m = pow(a.x, k) + pow(a.y, k);",
    "    float g = k * (pow(max(a.x, 1e-4), k - 1.0) + pow(max(a.y, 1e-4), k - 1.0));",
    "    float sd = (m - 1.0) / max(g, 1e-3) * R;",
    "    float fill = 1.0 - smoothstep(-0.8 * uPix, 0.8 * uPix, sd);",
    "    emit = vec3(1.0) * fill * uStarP;",
    "    starA = fill * uStarP;",
    "  }",
    "",
    "  /* a hair of dither, so the black and the fade cannot band */",
    "  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);",
    "  emit += (n - 0.5) / 255.0 * smoothstep(0.0, 0.02, max(max(emit.r, emit.g), emit.b));",
    "  gl_FragColor = vec4(emit, max(uCover, starA));",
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
  var skipping = false;
  var timers = [];
  var dpr = 1;
  var metrics = { cssPix: 0.0036, scale: 1 };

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

  function easeOut(v) {
    v = clamp01(v);
    return 1 - Math.pow(1 - v, 3);
  }

  function easeInOut(v) {
    v = clamp01(v);
    return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
  }

  function easeIn(v) {
    v = clamp01(v);
    return v * v * v;
  }

  function paint(now) {
    if (!gl) return;
    /* While the app is still getting ready the stage holds the star at rest. */
    var t = state === "run" ? now - t0 : state === "seek" ? frozen : 300;
    try {
      frameUniforms(t);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } catch (err) {
      if (window.console) console.warn("flip intro: frame", err);
      return finish();
    }
    if (splash && !splash.classList.contains("is-live")) splash.classList.add("is-live");
    if (state === "run" && t >= TIME.end) finish();
  }

  function frameUniforms(t) {
    /* the star: in over 300ms, then it falls from the middle into the bottom
       edge on a gravity curve, and is gone as it gets there */
    var starP = easeOut(t / TIME.in);
    if (t > TIME.gone - 90) starP *= 1 - smooth((t - (TIME.gone - 90)) / 90);

    var fall = easeIn((t - TIME.fall) / (TIME.land - TIME.fall));
    var starY = -fall;                        /* 0 = middle, -1 = bottom edge */
    var starS = 1 - 0.12 * fall;

    /* the cover lifts from the same moment the star arrives */
    var cover = 1 - easeInOut((t - TIME.cover) / (TIME.shown - TIME.cover));

    gl.uniform1f(uni.uCover, cover);
    gl.uniform1f(uni.uStarP, starP);
    gl.uniform1f(uni.uStarY, starY);
    gl.uniform1f(uni.uStarS, starS);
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

    var names = ["uRes", "uPix", "uCssPix", "uScale", "uCover", "uStarP", "uStarY", "uStarS"];
    for (var i = 0; i < names.length; i++) uni[names[i]] = gl.getUniformLocation(prog, names[i]);

    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 1);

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
    metrics.cssPix = 2 / Math.max(1, window.innerHeight);
    metrics.scale = Math.min(1.6, Math.max(0.75, window.innerWidth / 1280));
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.uniform2f(uni.uRes, w, h);
    gl.uniform1f(uni.uPix, 2 / h);
    gl.uniform1f(uni.uCssPix, metrics.cssPix);
    gl.uniform1f(uni.uScale, metrics.scale);
  }

  /* ------------------------------------------------------------------ life */

  function ready() {
    return new Promise(function (resolve) {
      var settled = false;
      var late = false;
      function fire() {
        if (settled) return;
        settled = true;
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            resolve(late);
          });
        });
      }
      var cap = setTimeout(function () {
        late = true;
        fire();
      }, 4000);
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

  /* A click or a key ends the show: the cover goes in about a sixth of a second
     and the event never reaches the app underneath. */
  function skip(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
    }
    if (finished || skipping || !splash) return;
    skipping = true;
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    splash.classList.add("is-skip");
    splash.classList.add("is-out");
    later(finish, 160);
  }

  function listen(on) {
    if (on) {
      window.addEventListener("pointerdown", skip, true);
      window.addEventListener("keydown", skip, true);
    } else {
      window.removeEventListener("pointerdown", skip, true);
      window.removeEventListener("keydown", skip, true);
    }
  }

  function startShow(timedOut) {
    if (finished || !running || state !== "hold") return;
    if (timedOut) {
      fadeOut();
      return;
    }
    state = "run";
    t0 = performance.now();
    kick();
  }

  function fadeOut() {
    if (!splash) return finish();
    splash.classList.add("is-out");
    later(finish, 260);
  }

  function cleanup() {
    if (finished) return;
    finished = true;
    running = false;
    clearTimers();
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    window.removeEventListener("resize", resize);
    listen(false);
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
    skipping = false;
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
    listen(true);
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
    try {
      engine();
    } catch (err) {
      if (window.console) console.warn("flip intro: start", err);
      fadeOut();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", begin);
  else begin();
})();
