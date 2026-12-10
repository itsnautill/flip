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
  var STEP = 20;      // one sample of the star tables
  var FINE = 10;      // the recording runs at 100 fps: rotation and reveal
  var END = 1750;     // the last frame of the recording

  /* The recording, sampled every STEP ms. Y is the star's centre as a fraction
     of the window height, ALPHA its brightness, and ROT10 its rotation in
     degrees, sampled every FINE ms because it turns fastest at the end. The
     star keeps one size as it falls: measured frame to frame, its area does
     not change on the way down.

     The reveal is not a uniform fade. Measured from the same frames, the black
     lifts off the dashboard from the bottom edge up: at any moment what is left
     of it is a gradient, still black at the top and thinning towards the
     bottom. REV_A is how far the app is already up at the top edge and REV_B
     how much further it is up at the bottom, both every FINE ms. */
  var Y = [
    0.4801,0.4801,0.4801,0.4826,0.4818,0.4774,0.4734,0.4695,0.466,0.4625,0.4594,0.4566,
    0.4542,0.4519,0.45,0.4484,0.4471,0.4462,0.4456,0.4453,0.4455,0.446,0.447,0.4485,
    0.4503,0.4526,0.4553,0.4587,0.4624,0.4667,0.4716,0.4772,0.4833,0.49,0.4974,0.5056,
    0.5143,0.5239,0.5342,0.5455,0.5575,0.5705,0.5842,0.5992,0.615,0.6318,0.6499,0.6693,
    0.6896,0.7112,0.7342,0.7574,0.7826,0.8099,0.8385,0.8687,0.9001,0.9336,0.9677,0.9878,
    1.0269,1.0569,1.0869,1.1169,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,
    1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12,1.12
  ];
  var ROT10 = [
    -0.51,-0.51,-0.51,-0.51,-0.51,-0.51,-0.51,-0.51,-0.51,-0.51,-0.51,-0.51,
    -0.51,-0.51,-0.51,-0.54,-0.64,-0.78,-0.9,-1.01,-1.15,-1.31,-1.43,-1.59,
    -1.78,-1.98,-2.2,-2.42,-2.66,-2.91,-3.19,-3.48,-3.75,-4.11,-4.48,-4.8,
    -5.18,-5.58,-6.02,-6.48,-6.92,-7.39,-7.87,-8.42,-9.02,-9.61,-10.23,-10.92,
    -11.64,-12.36,-13.14,-13.91,-14.67,-15.49,-16.31,-17.24,-18.17,-19.09,-20.15,-21.17,
    -22.17,-23.31,-24.5,-25.68,-26.87,-28.14,-29.51,-30.9,-32.29,-33.72,-35.23,-36.79,
    -38.36,-40.03,-41.76,-43.5,-45.28,-47.09,-48.97,-50.89,-52.8,-54.83,-57.06,-59.2,
    -61.31,-63.59,-65.82,-68.13,-70.56,-73.05,-75.57,-78.13,-80.83,-83.61,-86.35,-89.19,
    -92.1,-94.95,-97.88,-100.97,-104.33,-107.61,-110.77,-114.08,-117.46,-120.72,-123.88,-127.5,
    -131.21,-134.88,-138.62,-142.41,-146.61,-150.32,-154.43,-160.31,-163.61,-167.58,-171.55,-175.52,
    -179.5,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,
    -183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,
    -183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,
    -183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47,
    -183.47,-183.47,-183.47,-183.47,-183.47,-183.47,-183.47
  ];
  /* Brightness. The last stretch is the one place this is not the recording:
     there the star simply clips out at the bottom edge, which read as a blink.
     Here it fades across the bottom strip it arrives in - 1 at 1100 ms, then
     down to nothing by 1220, while it is still on screen, so the light goes out
     instead of being cut off. */
  var ALPHA = [
    0,0,0,0.27,0.34,0.42,0.49,0.57,0.64,0.7,0.76,0.81,0.87,0.92,0.95,0.97,1,1,1,1,1,1,1,1,
    1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,
    1,1,1,1,1,1,1,1,0.95,0.84,0.66,0.4,0.15,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0
  ];
  var REV_A = [
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0.012,0.05,0.126,0.232,0.344,
    0.448,0.535,0.611,0.677,0.738,0.791,0.834,0.869,0.896,0.92,0.941,0.963,
    0.977,0.985,0.987,0.99,1,1,1
  ];
  var REV_B = [
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,
    0,0,0,0,0,0.004,0.012,0.023,0.029,0.027,0.018,0.01,
    0.008,0.016,0.03,0.045,0.06,0.073,0.085,0.097,0.109,0.122,0.135,0.148,
    0.162,0.174,0.187,0.202,0.219,0.24,0.264,0.29,0.32,0.356,0.4,0.452,
    0.51,0.572,0.638,0.705,0.774,0.832,0.876,0.89,0.877,0.825,0.743,0.647,
    0.551,0.467,0.392,0.326,0.266,0.215,0.172,0.137,0.11,0.085,0.063,0.04,
    0.025,0.016,0.014,0.011,0,0,0
  ];

  function at(table, t, step) {
    var x = t / (step || STEP);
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
    "uniform float uRevA;",     // how far the app is up at the top edge
    "uniform float uRevB;",     // ...and how much further at the bottom edge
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
    "    /* A little bloom around it, so it reads as light rather than a white",
    "       sticker on black: a soft round falloff, roughly a fifth of white at",
    "       the tips, a few percent a couple of arm lengths out. Round because a",
    "       shape-shaped one needs a true distance field, and this shape's runs",
    "       along the arm axes and would draw four long spikes. */",
    "    float rr = length(q) / R;",
    "    float halo = 0.30 / (1.0 + 0.9 * rr * rr);",
    "    float shape = max(fill, halo);",
    "    emit = vec3(1.0) * shape * uStarP;",
    "    starA = shape * uStarP;",
    "  }",
    "",
    "  /* a hair of dither, so the black and the fade cannot band */",
    "  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);",
    "  emit += (n - 0.5) / 255.0 * smoothstep(0.0, 0.02, max(max(emit.r, emit.g), emit.b));",
    "  /* The black is a gradient that lifts from the bottom edge up, not a flat",
    "     cover: whatever is left of it is still black at the top and thinner the",
    "     further down the window it gets. */",
    "  float yN = 0.5 - 0.5 * p.y;",
    "  float rev = clamp(uRevA + uRevB * yN, 0.0, 1.0);",
    "  gl_FragColor = vec4(emit, 1.0 - (1.0 - starA) * rev);",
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

  /* The cold-start loader. Pinned to the bottom-left of the black stage: a
     bold "Loading" with the one asset actually being waited for, and the app's
     own wavy line across the bottom edge filling with the real wait. When the
     app announces `flip-ready` the line takes its last stretch, the loader
     fades out, and the star falls into the stage it leaves behind. */
  var loadNode = null;
  var loadBar = null;
  var loadFill = null;      /* flat fallback when the wave host is missing */
  var loadAsset = null;
  var loadStart = 0;
  var loadTimer = 0;
  var loaderDone = false;
  var fontsDone = false;
  try {
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { fontsDone = true; });
      if (document.fonts.status === "loaded") fontsDone = true;
    } else {
      fontsDone = true;
    }
  } catch (_) { fontsDone = true; }

  /* The one honest label: what is still on its way. The page's scripts are the
     only stage that can finish before the loader is even revealed, so it is
     measured rather than assumed; fonts and the first painted board follow. */
  function currentAsset() {
    try {
      var scripts = document.querySelectorAll("script[src]").length;
      var loaded = 0;
      var entries = performance.getEntriesByType("resource");
      for (var i = 0; i < entries.length; i++) {
        if (/\.js($|\?)/.test(entries[i].name)) loaded++;
      }
      if (loaded < scripts) return "scripts";
      if (!fontsDone) return "fonts";
    } catch (_) {}
    return "board";
  }

  function setLoad(p) {
    if (loadBar) {
      loadBar.set(p);
    } else if (loadFill) {
      loadFill.style.width = Math.round(p * 100) + "%";
    }
  }

  function tickLoader() {
    if (loaderDone || !loadNode) return;
    var t = performance.now() - loadStart;
    /* Quick while the page and its scripts land, slowing as it waits for the
       first snapshot, capping at 90% until the app itself speaks. */
    setLoad(0.9 * (1 - Math.exp(-t / 700)));
    if (loadAsset) loadAsset.textContent = currentAsset();
  }

  function completeLoader() {
    if (loaderDone || !loadNode) return;
    loaderDone = true;
    if (loadTimer) {
      clearInterval(loadTimer);
      loadTimer = 0;
    }
    setLoad(1);
    /* One beat with the full line, then the loader bows out; the show starts
       once the stage is clear. */
    later(function () {
      if (loadNode) loadNode.classList.add("is-done");
    }, 380);
  }

  function mountLoader() {
    if (!splash || loadNode) return;
    loadNode = document.createElement("div");
    loadNode.className = "boot-load";
    var label = document.createElement("div");
    label.className = "boot-load-label";
    var word = document.createElement("span");
    word.className = "boot-load-word";
    word.textContent = "Loading";
    loadAsset = document.createElement("span");
    loadAsset.className = "boot-load-asset";
    loadAsset.textContent = currentAsset();
    label.appendChild(word);
    label.appendChild(loadAsset);
    loadNode.appendChild(label);

    if (window.M3 && window.M3.WavyLinear) {
      var host = document.createElement("div");
      host.className = "boot-load-wave";
      loadNode.appendChild(host);
      loadBar = new M3.WavyLinear(host, {
        height: 10,
        stroke: 4,
        amplitude: 2.6,
        wavelength: 34,
        endSlot: 0,
        endGap: 0
      });
    } else {
      var bar = document.createElement("div");
      bar.className = "boot-load-bar";
      loadFill = document.createElement("div");
      loadFill.className = "boot-load-fill";
      bar.appendChild(loadFill);
      loadNode.appendChild(bar);
    }

    splash.appendChild(loadNode);
    loadStart = performance.now();
    loaderDone = false;
    tickLoader();
    loadTimer = setInterval(tickLoader, 80);
  }

  function dropLoader() {
    if (loadTimer) {
      clearInterval(loadTimer);
      loadTimer = 0;
    }
    if (loadBar && loadBar.destroy) loadBar.destroy();
    loadBar = null;
    loadNode = null;
    loadFill = null;
    loadAsset = null;
  }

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
    gl.uniform1f(uni.uRevA, at(REV_A, t, FINE));
    gl.uniform1f(uni.uRevB, at(REV_B, t, FINE));
    gl.uniform1f(uni.uStarP, at(ALPHA, t));
    gl.uniform1f(uni.uStarY, 1 - 2 * at(Y, t));   /* 0 = middle, -1 = bottom edge */
    gl.uniform1f(uni.uStarRot, at(ROT10, t, FINE) * Math.PI / 180);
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

    var names = ["uRes", "uPix", "uCssPix", "uScale", "uRevA", "uRevB", "uStarP", "uStarY", "uStarRot"];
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
      /* Not document.fonts.ready: it settled a second and a half after the
         first screen was already painted, and the show ran on a black window
         until it did. The splash draws its own star, and the board underneath
         has its final font long before the cover lifts. */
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
    if (splash) splash.classList.add("is-run"); /* the loader bows out */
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
    dropLoader();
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

  /* The window starts hidden (Rust reveals it once the page has loaded), and
     a cold machine can still be working through its resources when the app is
     already ready. Nothing of the show may play to an empty room: the loader
     keeps its line and the star waits until the window is actually on
     screen. The page's own visibility signal leads, the window's OS
     visibility backs it up, and a cap keeps a broken signal from hanging the
     boot. */
  function whenVisible(fn) {
    var done = false;
    var cap = 0;
    var poll = 0;
    function fire() {
      if (done) return;
      done = true;
      clearTimeout(cap);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVis);
      fn();
    }
    function onVis() {
      try {
        if (document.visibilityState === "visible") fire();
      } catch (_) {
        fire();
      }
    }
    var visible = true;
    try {
      visible = document.visibilityState === "visible";
    } catch (_) {}
    if (visible) {
      fn();
      return;
    }
    cap = setTimeout(fire, 4000);
    document.addEventListener("visibilitychange", onVis);
    /* Belt and braces: WebView2 does not always propagate the OS window's
       visibility to the page, so the window itself is asked too. */
    try {
      var t = window.__TAURI__;
      var win = t && t.window && t.window.getCurrentWindow ? t.window.getCurrentWindow() : null;
      if (win && win.isVisible) {
        poll = setInterval(function () {
          win.isVisible().then(function (v) {
            if (v) fire();
          }).catch(function () {});
        }, 250);
      }
    } catch (_) {}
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
    mountLoader();
    if (!initGL()) return fadeOut();
    listen(true);
    running = true;
    kick();
    /* The line finishes, the loader fades, then the star falls — but only
       once the user is actually watching. */
    ready().then(function (timedOut) {
      whenVisible(function () {
        completeLoader();
        later(function () {
          startShow(timedOut);
        }, 760);
      });
    });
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
      mountLoader();
      ready().then(function () {
        whenVisible(function () {
          completeLoader();
          later(fadeOut, 240);
        });
      });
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
