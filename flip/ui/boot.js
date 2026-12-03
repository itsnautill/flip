/* Flip — the opening intro.

   A small four-point star rests low in the middle of the window, breathing by a
   couple of percent, inside a soft halo that carries four hues around it. It
   sinks into the bottom edge, the edge blooms, two streams run up the sides, the
   bottom edge gives a soft press, and the dashboard rises into place from the
   bottom up.

   Everything is one full-window WebGL quad. Every value is a pure function of
   one clock (milliseconds from the first frame), so the developer seek draws
   exactly what a live run drew. The stage under the light is its own near-black
   navy, whatever the app theme is; later in the run the cover fades away and the
   real dashboard is uncovered behind the light, never a picture of it.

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

  /* One clock, in milliseconds from the first frame. Every value drawn is a pure
     function of this and nothing else. T0 (the landing) is 1100. */
  var TIME = {
    land: 1100,       // the star reaches the bottom edge, the bloom begins
    landEnd: 1500,    // the star has gone
    streamStart: 1100,
    streamEnd: 2500,
    pressStart: 1100,
    pressEnd: 2000,
    coverStart: 1150,
    coverEnd: 2000,
    waveStart: 1220,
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
    "uniform float uScale;",    // the 1280x720 design scale, clamped
    "uniform float uCorner;",   // window corner radius, half-height units
    "uniform float uInset;",    // the light runs just inside the window edge
    "uniform float uTime;",     // seconds since the first frame
    "uniform float uCover;",    // the black cover's opacity
    "uniform float uStarP;",    // the star's presence
    "uniform float uStarY;",    // its centre, half-height units
    "uniform float uStarS;",    // its size multiplier
    "uniform float uBloom;",    // the soft bloom where the star sinks in
    "uniform float uHead;",     // the stream heads, as a share of one side
    "uniform float uStreamA;",  // the streams' opacity
    "uniform float uPress;",    // the press bulge, height in half-height units",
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
    "/* OKLab, so four hues blend without passing through a muddy grey. */",
    "vec3 oklabToLinear(vec3 c) {",
    "  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;",
    "  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;",
    "  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;",
    "  l = l * l * l;",
    "  m = m * m * m;",
    "  s = s * s * s;",
    "  return vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,",
    "             -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,",
    "             -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);",
    "}",
    "",
    "vec3 linearToSrgb(vec3 c) {",
    "  c = clamp(c, 0.0, 1.0);",
    "  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));",
    "}",
    "",
    "/* Blue, violet, pink, peach; one step every quarter turn. The calm rules take",
    "   20% of the saturation out, in OKLab, so nothing turns neon. */",
    "vec3 palette(float t) {",
    "  vec3 c0 = vec3(0.6570, -0.0263, -0.1805);",
    "  vec3 c1 = vec3(0.6495,  0.0859, -0.1908);",
    "  vec3 c2 = vec3(0.7184,  0.2091, -0.0393);",
    "  vec3 c3 = vec3(0.8032,  0.0689,  0.1192);",
    "  t = fract(t) * 4.0;",
    "  float i = floor(t);",
    "  float f = t - i;",
    "  f = f * f * (3.0 - 2.0 * f);",
    "  vec3 a = c0;",
    "  vec3 b = c1;",
    "  if (i > 0.5) { a = c1; b = c2; }",
    "  if (i > 1.5) { a = c2; b = c3; }",
    "  if (i > 2.5) { a = c3; b = c0; }",
    "  vec3 lab = mix(a, b, f);",
    "  lab.y *= 0.8;",
    "  lab.z *= 0.8;",
    "  return linearToSrgb(oklabToLinear(lab));",
    "}",
    "",
    "/* Soft highlight compression: bright light keeps its hue instead of clipping",
    "   to white. Only the star's core is allowed to reach the top. */",
    "vec3 soft(vec3 c) {",
    "  float m = max(max(c.r, c.g), c.b);",
    "  if (m <= 1e-4) return c;",
    "  return c * ((1.0 - exp(-m)) / m);",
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
    "  vec3 emit = vec3(0.0);",
    "  float haloA = 0.0;",
    "",
    "  /* the star: a symmetric four-point sparkle and its halo */",
    "  if (uStarP > 0.001) {",
    "    float R = max(21.0 * uScale * uCssPix * uStarS, 1e-5);",
    "    vec2 q = p - vec2(0.0, uStarY);",
    "    float rr = length(q);",
    "    float ang = atan(q.y, q.x) / 6.2831853 + 0.5;",
    "    vec3 hue = palette(ang + uTime / 8.0);",
    "    float halo = (exp(-rr / (0.62 * R)) * 0.5 + exp(-rr / (1.7 * R)) * 0.15) * 0.86;",
    "    emit += hue * halo * uStarP;",
    "    haloA = halo * uStarP;",
    "    vec2 a = abs(q) / R;",
    "    float k = 0.55;",
    "    float m = pow(a.x, k) + pow(a.y, k);",
    "    float g = k * (pow(max(a.x, 1e-4), k - 1.0) + pow(max(a.y, 1e-4), k - 1.0));",
    "    float sd = (m - 1.0) / max(g, 1e-3) * R;",
    "    float fill = 1.0 - smoothstep(-0.7 * uPix, 0.7 * uPix, sd);",
    "    emit += mix(hue, vec3(1.0), 0.72) * 0.82 * fill * uStarP;",
    "    float core = exp(-pow(rr / (0.34 * R), 2.0));",
    "    emit += vec3(1.0, 0.995, 0.99) * core * 0.55 * uStarP;",
    "  }",
    "",
    "",
    "  /* the bloom at the landing: light spilling from the bottom middle. No ring,",
    "     no flash: it swells once and lets go. */",
    "  if (uBloom > 0.001) {",
    "    vec2 bc = vec2(0.0, -1.0 + 0.02 * uScale * uCssPix);",
    "    float rb = length(p - bc) / max(uScale * uCssPix, 1e-6);",
    "    float inten = exp(-rb / 30.0) + exp(-rb / 80.0) * 0.25;",
    "    float bang = atan(p.y - bc.y, p.x) / 6.2831853 + 0.5;",
    "    vec3 bhue = palette(bang + uTime / 8.0 + 0.15);",
    "    emit += bhue * inten * uBloom;",
    "    haloA = max(haloA, inten * uBloom * 0.35);",
    "  }",
    "",
    "  /* the two streams: one arc-length parameter for both sides, mirrored, so",
    "     they always agree. A long soft tail behind each head, a hair of light",
    "     ahead of it; core, inner glow and wide bloom are three widths of one",
    "     line, never boxes. */",
    "  if (uStreamA > 0.001) {",
    "    float L = 2.0 * (box.x - r) + 2.0 * (box.y - r) + 3.1415927 * r;",
    "    float px = max(uScale * uCssPix, 1e-6);",
    "    float sPx = s * L;",
    "    float sh = uHead * L;",
    "    float rel = sh - sPx;",
    "    float lit = rel >= 0.0 ? exp(-rel / (0.22 * L)) : exp(rel / (16.0 * px));",
    "    float breathe = 1.0 + 0.08 * sin(uTime * 3.1415927);",
    "    vec3 sc = palette(s * 1.15 + uTime / 8.0);",
    "    float core = exp(-pow(dist / (1.6 * px * breathe), 2.0)) * 0.5;",
    "    float inner = exp(-dist / (10.0 * px * breathe));",
    "    float wide = exp(-dist / (46.0 * px * breathe)) * 0.35;",
    "    vec3 col = mix(sc, vec3(1.0), 0.35) * core + sc * (inner + wide);",
    "    emit += col * lit * uStreamA * 0.79;",
    "    haloA = max(haloA, (inner + wide) * lit * uStreamA * 0.25);",
    "  }",
    "",
    "  /* the press: the bottom edge gives a little, pushing a dark rounded",
    "     shape into the window with a thin coloured rim. No ring, no bounce. */",
    "  float pressIn = 0.0;",
    "  float pressTop = -1.0;",
    "  if (uPress > 0.001 * uCssPix) {",
    "    /* about 220px wide, rounded: high at the middle, gone at the sides */",
    "    float bx = abs(p.x) / (110.0 * max(uScale * uCssPix, 1e-6));",
    "    pressTop = -1.0 + uPress * exp(-pow(bx, 2.3));",
    "    float aa = 0.75 * uPix;",
    "    pressIn = 1.0 - smoothstep(pressTop - aa, pressTop + aa, p.y);",
    "  }",
    "",
    "  /* the calm rules: 70% of a normal glow, soft roll-off, a hair of dither */",
    "  emit = soft(emit * 0.7);",
    "  float lum = dot(emit, vec3(0.3333));",
    "  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);",
    "  emit += (n - 0.5) / 255.0 * smoothstep(0.0, 0.02, lum);",
    "  if (pressIn > 0.0) {",
    "    vec3 rc = palette(abs(p.x) / max(box.x, 1e-4) * 0.8 + uTime / 8.0 + 0.3);",
    "    float rim = exp(-pow((p.y - pressTop) / (0.6 * uPix), 2.0));",
    "    float spill = exp(-max(p.y - pressTop, 0.0) / (7.0 * uScale * uCssPix)) * 0.12;",
    "    emit = mix(emit, vec3(0.0), pressIn);",
    "    emit += rc * rim * 0.40;",
    "    emit += rc * spill * (1.0 - pressIn);",
    "  }",
    "  /* the press is the backdrop itself, so it is opaque at its full colour */",
    "  float solid = max(uCover, pressIn);",
    "  gl_FragColor = vec4(STAGE * solid + emit, solid);",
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
  /* Filled on resize; the frame reads only these, never the DOM. */
  var metrics = { cssPix: 0.0036, scale: 1, halfW: 1, width: 1280, height: 720 };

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

  /* A smooth bump centred at `at`, zero outside ±width (milliseconds). */
  function bell(t, at, width) {
    var d = (t - at) / width;
    if (d <= -1 || d >= 1) return 0;
    return Math.cos(d * 1.5707963);
  }

  function paint(now) {
    if (!gl) return;
    /* While the app is still getting ready the stage holds the star at rest
       rather than a blank cover. */
    var t = state === "run" ? now - t0 : state === "seek" ? frozen : 300;
    try {
      frameUniforms(t);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      applyUI(t);
    } catch (err) {
      /* An intro is never worth a broken launch: drop it and show the app. */
      if (window.console) console.warn("flip intro: frame", err);
      return finish();
    }
    if (splash && !splash.classList.contains("is-live")) splash.classList.add("is-live");
    if (state === "run" && t >= TIME.end) finish();
  }

  function frameUniforms(t) {
    /* 0-1100: the star rests, breathing by two percent at half a hertz. */
    var starP = easeOut(t / 320);
    var starS = 1 + 0.02 * Math.sin((t / 1000) * Math.PI * 2 * 0.5);
    var starY = -0.91; /* 95.5% down the window */

    /* 1100-1500: it glides the last 4.5% into the bottom edge, shrinking to 15%
       and fading out; the bloom opens where it went in. */
    var landT = easeOut((t - TIME.land) / (TIME.landEnd - TIME.land));
    if (t > TIME.land) {
      starY -= 0.09 * landT;
      starS *= 1 - 0.85 * landT;
      starP *= 1 - landT;
    }
    var bloom = smooth((t - 1060) / 80) * Math.exp(-Math.max(0, t - TIME.land) / 300);

    /* 1100-2300: two streams run from the bottom middle out along the
       bottom edge, round the corner and halfway up the side. They fade in
       gently and are gone by 2500. */
    var head = 0.55 * easeInOut((t - TIME.streamStart) / 1200);
    var streamA = smooth((t - TIME.streamStart) / 150) * (1 - smooth((t - 1800) / 700));

    /* 1150-2000: the black cover lets the dashboard through. It leaves on an
       ease-out and never comes back, so nothing tints the UI afterwards. */
    var cover = 1 - easeOut((t - TIME.coverStart) / (TIME.coverEnd - TIME.coverStart));

    gl.uniform1f(uni.uTime, t / 1000);
    gl.uniform1f(uni.uCover, cover);
    gl.uniform1f(uni.uStarP, starP);
    gl.uniform1f(uni.uStarY, starY);
    gl.uniform1f(uni.uStarS, starS);
    gl.uniform1f(uni.uBloom, bloom);
    gl.uniform1f(uni.uHead, head);
    gl.uniform1f(uni.uStreamA, streamA);

    /* 1100-2000: the bottom edge gives 18px, holds, and eases back. */
    var pressA = t < TIME.pressStart ? 0
      : t < 1350 ? easeOut((t - TIME.pressStart) / 250)
        : t < 1500 ? 1
          : 1 - easeInOut((t - 1500) / 500);
    gl.uniform1f(uni.uPress, pressA * 18 * metrics.scale * metrics.cssPix);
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


  /* ------------------------------------------------------------- the cast

     The blocks that rise and nudge: the nav pill, the tools pill, the title,
     the two head buttons and every card. Their boxes are measured once, when
     the intro starts, so no frame ever asks the layout engine anything. */

  var cast = null;

  function landing() {
    return { x: metrics.width / 2, y: metrics.height };
  }

  function buildCast() {
    var nodes = [];
    function add(node) {
      if (!node) return;
      var box = node.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) return;
      nodes.push({ node: node, box: box });
    }
    add(document.getElementById("tabs"));
    add(document.querySelector(".chrome-right"));
    add(document.querySelector(".dash-head .view-title"));
    add(document.getElementById("dash-arrange"));
    add(document.getElementById("dash-new-task"));
    var grid = document.getElementById("dash-grid");
    if (grid) {
      var kids = grid.children;
      for (var i = 0; i < kids.length; i++) add(kids[i]);
    }
    if (!nodes.length) {
      cast = null;
      return;
    }

    var p = landing();
    var far = 0;
    for (var j = 0; j < nodes.length; j++) {
      var b = nodes[j].box;
      var dx = Math.max(b.left - p.x, 0, p.x - b.right);
      var dy = Math.max(b.top - p.y, 0, p.y - b.bottom);
      var near = Math.sqrt(dx * dx + dy * dy);
      var cx = b.left + b.width / 2;
      var cy = b.top + b.height / 2;
      var mid = Math.sqrt((cx - p.x) * (cx - p.x) + (cy - p.y) * (cy - p.y));
      nodes[j].near = near;
      nodes[j].dist = 0.5 * near + 0.5 * mid;
      if (nodes[j].dist > far) far = nodes[j].dist;
    }
    for (var k = 0; k < nodes.length; k++) {
      nodes[k].start = TIME.waveStart + 450 * (nodes[k].dist / Math.max(far, 1));
      nodes[k].rise = 16 * metrics.scale;
      nodes[k].node.style.willChange = "transform, opacity";
    }
    cast = nodes;
  }

  function clearCast() {
    if (!cast) return;
    for (var i = 0; i < cast.length; i++) {
      cast[i].node.style.transform = "";
      cast[i].node.style.opacity = "";
      cast[i].node.style.willChange = "";
    }
    cast = null;
  }

  function applyUI(t) {
    if (!cast) return;
    /* the nudge: a hint of the push, gone by 2000 */
    var n = t < TIME.pressStart ? 0
      : t < 1350 ? easeOut((t - TIME.pressStart) / 250)
        : t < 1500 ? 1
          : 1 - easeInOut((t - 1500) / 500);

    for (var i = 0; i < cast.length; i++) {
      var e = cast[i];
      var lift = 5 * Math.exp(-e.near / 330) * n;

      /* the wave: each block waits its turn, then rises on a critically damped
         curve, so it decelerates into place and never overshoots. */
      var tau = (t - e.start) / 1000;
      var rise = e.rise;
      var seen = 0;
      if (tau > 0) {
        var k = 1 - (1 + 9 * tau) * Math.exp(-9 * tau);
        rise = e.rise * (1 - k);
        seen = easeOut(tau / 0.4);
      }
      /* After 800ms the curve is done: land exactly on zero rather than leave a
         hundredth of a pixel behind, which would keep the block on its own
         raster layer and cost it the glass behind it. */
      if (tau >= 0.8) {
        rise = 0;
        seen = 1;
      }

      var move = rise - lift;
      var tf = Math.abs(move) < 0.05 ? "" : "translate3d(0," + move.toFixed(2) + "px,0)";
      var op = seen >= 0.999 ? "1" : seen.toFixed(3);
      if (e.tf !== tf) {
        e.node.style.transform = tf;
        e.tf = tf;
        /* the hint is only worth having while it moves */
        if (!tf) e.node.style.willChange = "";
      }
      if (e.op !== op) {
        e.node.style.opacity = op;
        e.op = op;
      }
    }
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

    var names = ["uRes", "uPix", "uCssPix", "uScale", "uCorner", "uInset", "uTime",
      "uCover", "uStarP", "uStarY", "uStarS", "uBloom", "uHead", "uStreamA", "uPress"];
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
    metrics.cssPix = 2 / Math.max(1, window.innerHeight);
    metrics.scale = Math.min(1.6, Math.max(0.75, window.innerWidth / 1280));
    metrics.halfW = window.innerWidth / Math.max(1, window.innerHeight);
    metrics.width = window.innerWidth;
    metrics.height = window.innerHeight;
    gl.uniform2f(uni.uRes, w, h);
    gl.uniform1f(uni.uPix, 2 / h);
    gl.uniform1f(uni.uCssPix, 2 / Math.max(1, window.innerHeight));
    /* Sizes are drawn for a 1280x720 window and scale with it, within limits. */
    gl.uniform1f(uni.uScale, Math.min(1.6, Math.max(0.75, window.innerWidth / 1280)));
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

  var skipping = false;

  /* A click or a key ends the show: every block drops back to where it belongs,
     the cover fades in 150ms, and the event never reaches the app underneath. */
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
    clearCast();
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
      /* Slow start: do not keep the user waiting on a flourish. */
      fadeOut();
      return;
    }
    state = "run";
    t0 = performance.now();
    buildCast();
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
    listen(false);
    clearCast();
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
        buildCast();
        kick();
      },
      /* t is milliseconds from the first frame. */
      seek: function (t) {
        if (!finished) cleanup();
        engine();
        state = "seek";
        buildCast();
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
