/* Flip — the opening intro.

   A small white four-point star fades in at the centre of a black window, holds
   for a breath, then falls under its own weight into the bottom edge, turning
   as it goes, and is gone. The dashboard then comes up from black in place.

   The motion is not a curve tuned to look like the reference recording: it is
   the recording, measured frame by frame and sampled every 20ms into the four
   tables below (centre, rotation, brightness, cover). Whatever the video does -
   the slow lift while the star appears, the gravity of the drop, the spin that
   speeds up as it falls, the shape of the lift - this replays it, and a seek to
   any millisecond draws the frame the video has at that millisecond.

   No colour, no trails, no movement of the UI: the app itself never moves, it
   only gets lighter. Everything is drawn in one full-window WebGL quad as a
   pure function of a single clock (milliseconds from the first frame), so the
   developer seek draws exactly what a live run drew.

   The black stage is painted on the overlay itself and the cover is opaque from
   the first frame, so the window never flashes the theme background. At the end
   the overlay is taken out of the paint tree in one step - a fading canvas over
   a freshly lit dashboard is what used to flash - and the loop stops.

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
  var STEP = 20;      // one table sample
  var END = 1800;     // the last frame of the recording

  /* The recording, sampled every STEP ms. Y is the star's centre as a fraction
     of the window height, ROT its rotation in degrees, ALPHA its brightness,
     COVER the black over the dashboard. The star keeps one size as it falls:
     measured frame to frame, its area does not change on the way down. */
  var Y = [
    0.4801,0.4801,0.4801,0.4826,0.4818,0.4774,0.4734,0.4695,0.466,0.4625,0.4594,0.4566,
    0.4542,0.4519,0.45,0.4484,0.4471,0.4462,0.4456,0.4453,0.4455,0.446,0.447,0.4485,
    0.4503,0.4526,0.4553,0.4587,0.4624,0.4667,0.4716,0.4772,0.4833,0.49,0.4974,0.5056,
    0.5143,0.5239,0.5342,0.5455,0.5575,0.5705,0.5842,0.5992,0.615,0.6318,0.6499,0.6693,
    0.6896,0.7112,0.7342,0.7574,0.7826,0.8099,0.8385,0.8687,0.9001,0.9336,0.9677,0.9878,
    1.0269,1.0569,1.0869,1.1169,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,
    1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12
  ];
  var ROT = [
    89.45,89.45,89.45,89.45,89.45,89.92,89.77,89.545,89.415,89.23,88.905,88.555,88.38,
    87.995,87.5,86.97,86.32,85.655,85.04,84.155,83.295,82.36,81.31,79.94,78.595,77.2,
    75.61,74.175,72.21,70.425,68.05,66.06,63.875,61.175,58.21,55.305,52.36,49.07,45.565,
    42.02,38.31,34.465,29.82,25.685,20.85,15.885,10.905,5.115,-0.705,-6.75,-12.825,-19.73,
    -26.215,-32.715,-39.355,-46.56,-53.715,-61.44,-69.57,-74.86,-55.75,-55.75,-55.75,
    -55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,
    -55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,-55.75,
    -55.75,-55.75,-55.75,-55.75
  ];
  var ALPHA = [
    0,0,0,0.27,0.34,0.42,0.49,0.57,0.64,0.7,0.76,0.81,0.87,0.92,0.95,0.97,1,1,1,1,1,1,1,1,
    1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0
  ];
  var COVER = [
    1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
    1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0.995,0.993,0.99,0.986,0.982,0.978,0.974,0.968,
    0.96,0.952,0.949,0.921,0.866,0.785,0.658,0.525,0.398,0.284,0.193,0.127,0.083,0.051,
    0.03,0.017,0.009,0.004,0.003,0.003,0.003,0.003
  ];

  function at(table, t) {
    var x = t / STEP;
    var i = x < 0 ? 0 : x | 0;
    if (i >= table.length - 1) return table[table.length - 1];
    return table[i] + (table[i + 1] - table[i]) * (x - i);
  }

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
    "uniform float uStarRot;",  // its rotation, radians",
    "",
    "const float K = 0.66;",    // how fat the four arms are (1 = a plain diamond)
    "const float ARM = 21.0;",  // arm length at the 1280x720 design size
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
    "    float R = max(ARM * uScale * uCssPix, 1e-6);",
    "    vec2 q = p - vec2(0.0, uStarY);",
    "    float c = cos(uStarRot), s = sin(uStarRot);",
    "    q = mat2(c, -s, s, c) * q;",
    "    vec2 a = abs(q) / R;",
    "    float m = pow(a.x, K) + pow(a.y, K);",
    "    float g = K * (pow(max(a.x, 1e-4), K - 1.0) + pow(max(a.y, 1e-4), K - 1.0));",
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

  function paint(now) {
    if (!gl) return;
    /* Until the app is ready the stage is just black, which is the first frame
       of the recording too, so the show can begin from zero. */
    var t = state === "run" ? now - t0 : state === "seek" ? frozen : 0;
    try {
      frameUniforms(t);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    } catch (err) {
      if (window.console) console.warn("flip intro: frame", err);
      return finish();
    }
    if (splash && !splash.classList.contains("is-live")) splash.classList.add("is-live");
    if (state === "run" && t >= END) finish();
  }

  function frameUniforms(t) {
    gl.uniform1f(uni.uCover, at(COVER, t));
    gl.uniform1f(uni.uStarP, at(ALPHA, t));
    gl.uniform1f(uni.uStarY, 1 - 2 * at(Y, t));   /* 0 = middle, -1 = bottom edge */
    gl.uniform1f(uni.uStarRot, at(ROT, t) * Math.PI / 180);
  }

  function loop(now) {
    raf = 0;
    if (!running) return;
    paint(now);
    /* Only a live run needs another frame. The hold before the app is ready and
       a frozen seek are still pictures, so they must not keep the compositor
       busy drawing the same quad sixty times a second. */
    if (running && state === "run") raf = requestAnimationFrame(loop);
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

    var names = ["uRes", "uPix", "uCssPix", "uScale", "uCover", "uStarP", "uStarY", "uStarRot"];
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
    /* A hold or a seek has no loop to pick the new size up, so it is redrawn
       once here. */
    if (running && state !== "run") kick();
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

    /* The cover is already transparent by the last frame, so the overlay goes
       in one step rather than fading: a half-faded canvas over the lit
       dashboard is what flashed white. Out of the paint tree first, then the
       context goes, so nothing of it can be drawn again. */
    var node = splash;
    splash = null;
    canvas = null;
    if (node) {
      node.style.pointerEvents = "none";
      node.style.display = "none";
      if (node.parentNode) node.parentNode.removeChild(node);
    }
    doc.classList.remove("flip-booting");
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
