/* The name after the dashboard greeting.

   One small shared surface for the greeting and for the Name section of
   Settings: which fonts exist, how a saved NameStyle becomes CSS, and how the
   four bundled font families are fetched. The bundled faces are injected as
   @font-face rules the first time one is actually used, never at startup, so a
   launch that keeps the default font downloads nothing extra.

   A bundled family that has no Vietnamese glyphs (Pixelify Sans and Caveat)
   simply lists the greeting's own font after it: the browser falls back per
   character, so accented Vietnamese letters show in Google Sans while the
   Latin letters keep the chosen face, and nothing turns into a box. */
(function () {
  "use strict";

  /* The fonts the name can wear. `family` is a complete CSS stack, so a system
     font that is not installed lands on a sensible neighbour instead of a
     generic default; `faces` names the bundled files, which are only fetched
     when the font is chosen. */
  var FONTS = [
    { id: "default", label: "Default", family: "var(--font-ui)", bundled: false },
    {
      id: "consolas",
      label: "Consolas",
      family: "Consolas, 'Courier New', var(--font-ui)",
      bundled: false,
    },
    {
      id: "segoe",
      label: "Segoe UI",
      family: "'Segoe UI', var(--font-ui)",
      bundled: false,
    },
    {
      id: "cascadia",
      label: "Cascadia Code",
      family: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
      bundled: false,
    },
    {
      id: "georgia",
      label: "Georgia",
      family: "Georgia, 'Times New Roman', serif",
      bundled: false,
    },
    {
      id: "pixel",
      label: "Pixel",
      family: "'Flip Pixelify', var(--font-ui)",
      bundled: true,
      faces: [{ file: "pixelify-latin.woff2", family: "Flip Pixelify", weight: "400 700" }],
    },
    {
      id: "nunito",
      label: "Rounded",
      family: "'Flip Nunito', var(--font-ui)",
      bundled: true,
      faces: [
        { file: "nunito-latin.woff2", family: "Flip Nunito", weight: "400 800" },
        { file: "nunito-vietnamese.woff2", family: "Flip Nunito", weight: "400 800" },
      ],
    },
    {
      id: "lora",
      label: "Serif",
      family: "'Flip Lora', Georgia, serif",
      bundled: true,
      faces: [
        { file: "lora-latin.woff2", family: "Flip Lora", weight: "400 700" },
        { file: "lora-vietnamese.woff2", family: "Flip Lora", weight: "400 700" },
      ],
    },
    {
      id: "caveat",
      label: "Handwriting",
      family: "'Flip Caveat', 'Segoe Script', var(--font-ui)",
      bundled: true,
      faces: [{ file: "caveat-latin.woff2", family: "Flip Caveat", weight: "400 700" }],
    },
    { id: "custom", label: "Installed font…", family: "", bundled: false },
  ];

  /* Six gradients that read well over both bases. */
  var PRESETS = [
    { name: "Sunrise", stops: ["#FF8A65", "#FFD54F"], angle: 90 },
    { name: "Ocean", stops: ["#1E88E5", "#26C6DA"], angle: 90 },
    { name: "Grape", stops: ["#7C5CFF", "#E040FB"], angle: 90 },
    { name: "Forest", stops: ["#2E7D32", "#9CCC65"], angle: 90 },
    { name: "Ember", stops: ["#FF5722", "#FFC107"], angle: 90 },
    { name: "Candy", stops: ["#FF5E9C", "#7C5CFF", "#48C6EF"], angle: 110 },
  ];

  /* The same two stops `settings.rs` starts a gradient with. */
  var DEFAULT_STOPS = ["#7c5cff", "#2ec5ce"];

  var loaded = {};

  function font(id) {
    for (var i = 0; i < FONTS.length; i++) {
      if (FONTS[i].id === id) return FONTS[i];
    }
    return FONTS[0];
  }

  function isHex(value) {
    return /^#[0-9a-fA-F]{6}$/.test(String(value || "").trim());
  }

  function stopsOf(style) {
    var list = (style && style.stops) || [];
    var stops = [];
    for (var i = 0; i < list.length && stops.length < 3; i++) {
      if (isHex(list[i])) stops.push(String(list[i]).toLowerCase());
    }
    while (stops.length < 2) stops.push(DEFAULT_STOPS[stops.length]);
    return stops;
  }

  function angleOf(style) {
    var angle = Number(style && style.angle);
    if (!isFinite(angle)) angle = 90;
    angle = Math.round(angle) % 360;
    if (angle < 0) angle += 360;
    return angle;
  }

  /** The linear-gradient a style asks for, or "" when it asks for no gradient. */
  function gradient(style) {
    if (!style || style.fill !== "gradient") return "";
    return "linear-gradient(" + angleOf(style) + "deg, " + stopsOf(style).join(", ") + ")";
  }

  /** A user-typed family name, made safe to put between quotes in CSS. */
  function customFamily(name) {
    return String(name || "")
      .replace(/["\\(){};<>]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 64);
  }

  /** The CSS font-family a style asks for. */
  function familyFor(style) {
    var choice = font(style && style.font);
    if (choice.id === "custom") {
      var typed = customFamily(style && style.customFont);
      return typed ? "'" + typed + "', var(--font-ui)" : "var(--font-ui)";
    }
    return choice.family;
  }

  /** Fetches a bundled face once, the first time its font is used. */
  function ensureFont(id) {
    var choice = font(id);
    if (!choice.bundled || !choice.faces || loaded[choice.id]) return Promise.resolve();
    loaded[choice.id] = true;
    var rules = choice.faces
      .map(function (face) {
        return (
          "@font-face{font-family:'" +
          face.family +
          "';font-style:normal;font-weight:" +
          face.weight +
          ";font-display:swap;src:url('fonts/" +
          face.file +
          "') format('woff2');}"
        );
      })
      .join("\n");
    var style = document.createElement("style");
    style.setAttribute("data-flip-name-font", choice.id);
    style.textContent = rules;
    document.head.appendChild(style);
    if (document.fonts && document.fonts.load) {
      /* A sample that asks for a Vietnamese letter, so the face is fetched
         even when the name is only accented characters. Written with escapes
         because this is not a translated string. */
      return document.fonts.load("600 30px '" + choice.faces[0].family + "'", "Nguy\u1ec5n Th\u1ecb \u00c1nh").catch(function () {
        return null;
      });
    }
    return Promise.resolve();
  }

  /* The temporary styles the wipe leaves behind, so they can be cleared. */
  function clearMask(el) {
    el.style.removeProperty("-webkit-mask-image");
    el.style.removeProperty("mask-image");
    el.style.removeProperty("-webkit-mask-size");
    el.style.removeProperty("mask-size");
    el.style.removeProperty("-webkit-mask-repeat");
    el.style.removeProperty("mask-repeat");
    el.style.removeProperty("-webkit-mask-position");
    el.style.removeProperty("mask-position");
    el.style.removeProperty("transition");
  }

  /** Paints a style onto an element (the greeting's name or the live preview). */
  function paint(el, style) {
    if (!el) return;
    var st = style || {};
    el.style.color = "";
    el.style.backgroundImage = "";
    el.style.webkitBackgroundClip = "";
    el.style.backgroundClip = "";
    el.style.webkitTextFillColor = "";
    if (st.fill === "solid" && isHex(st.color)) {
      el.style.color = String(st.color).toLowerCase();
    } else if (st.fill === "gradient") {
      el.style.backgroundImage = gradient(st);
      el.style.webkitBackgroundClip = "text";
      el.style.backgroundClip = "text";
      el.style.color = "transparent";
    }
    el.style.fontFamily = familyFor(st);
    if (st.font !== "default") ensureFont(st.font);
  }

  window.FlipName = {
    fonts: FONTS,
    presets: PRESETS,
    font: font,
    isHex: isHex,
    stopsOf: stopsOf,
    angleOf: angleOf,
    gradient: gradient,
    familyFor: familyFor,
    customFamily: customFamily,
    ensureFont: ensureFont,
    clearMask: clearMask,
    paint: paint,
  };
})();
