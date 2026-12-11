/* Flip — the motion helper.

   One small toolkit behind the app's animation family, so every animated
   change behaves the same way: it can be interrupted (the next animation
   continues from wherever the last one got to, never from a snapped
   position), it never blocks clicks, and it gets out of the way when the
   user asked for less motion (the Snappy setting, or Windows reduce
   motion) — those get a 1ms fade instead of travel.

   FlipMotion.point()     where the last pointerdown landed (viewports coords)
   FlipMotion.from(panel) grow a menu/panel out of that point, return a
                          function that shrinks it back before removal
   FlipMotion.flip(host, mutate)
                          measure the [data-flip-id] children, run the DOM
                          change, then slide every surviving card from its
                          old spot to its new one; cards that left fade and
                          collapse where they were; cards that arrived grow in
   FlipMotion.run(el, frames, opts)
                          a thin WAAPI wrapper that honours the motion mode */

(function () {
  "use strict";

  var reducedOnce = false;
  try {
    reducedOnce = !!(window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch (_) {}

  function mode() {
    return document.documentElement.getAttribute("data-motion") || "normal";
  }

  function still() {
    if (reducedOnce) return true;
    return mode() === "snappy";
  }

  /* Mirrors the motion token sheet in tokens.css: small actions 150ms
     (Extra: 200, Fast: 100); panels 260 (Extra: 320, Fast: 150). Exits run
     short. Everything reads the mode live, so flipping the setting
     mid-flight lands on the next animation, not the last. */
  function dur(kind) {
    var m = mode();
    if (m === "fast") return kind === "panel" ? 150 : 100;
    if (m === "extra") return kind === "panel" ? 320 : 200;
    return kind === "panel" ? 260 : 150;
  }

  /* WAAPI cannot resolve var() easings, so the tokens from tokens.css are
     repeated here as literals (tokens.css remains the source of truth for
     the stylesheet's own transitions). */
  var EASE_EXIT = "cubic-bezier(0.3, 0, 0.8, 0.15)";
  var SPRING_SMALL = "linear(0, 0.12, 0.33, 0.55, 0.74, 0.88, 0.96, 1.005, 1.01, 1.005, 1.001, 1)";
  var SPRING_PANEL = "linear(0, 0.09, 0.27, 0.51, 0.73, 0.9, 1.005, 1.04, 1.033, 1.015, 1.003, 0.998, 0.997, 0.998, 0.999, 1)";

  function spring(kind) {
    return kind === "panel" ? SPRING_PANEL : SPRING_SMALL;
  }

  /* Where the last pointerdown landed. A menu or dialog opened within a
     second of it grows from there; one opened by the keyboard grows from its
     own centre. */
  var point = null;
  document.addEventListener("pointerdown", function (event) {
    point = { x: event.clientX, y: event.clientY, at: Date.now() };
  }, true);

  function freshPoint() {
    if (!point) return null;
    if (Date.now() - point.at > 1200) return null;
    return point;
  }

  function originOf(panel, pt) {
    if (!pt) {
      var r = panel.getBoundingClientRect();
      pt = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    var r2 = panel.getBoundingClientRect();
    return (pt.x - r2.left) + "px " + (pt.y - r2.top) + "px";
  }

  /* A panel grows out of its click. Returns the closer: it shrinks the panel
     back into the same point, then calls the real removal. Rapid opens and
     closes are safe — WAAPI cancels the running animation and continues from
     the current position. */
  function from(panel, pt, opts) {
    var o = opts || {};
    if (still()) {
      panel.style.opacity = "1";
      return function (done) { if (done) done(); };
    }
    panel.style.transformOrigin = originOf(panel, pt || freshPoint());
    var anim = panel.animate(
      [
        { opacity: 0, transform: "scale(.9)" },
        { opacity: 1, transform: "scale(1)" }
      ],
      { duration: dur("panel"), easing: spring("panel"), fill: "both" }
    );
    anim.finished.catch(function () {});
    return function (done) {
      var out = panel.animate(
        [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(.92)" }
        ],
        { duration: Math.round(dur("panel") * 0.7), easing: EASE_EXIT, fill: "both" }
      );
      out.finished.then(function () { if (done) done(); }).catch(function () { if (done) done(); });
    };
  }

  /* Directional arrival: the content slides in the direction the user is
     going (a week change, a month step). The DOM change runs first, so rapid
     clicks simply restart the glide over the newest content. */
  function slide(host, dir, mutate) {
    mutate();
    if (!host || still()) return;
    var d = dir >= 0 ? 1 : -1;
    host.animate(
      [
        { opacity: 0.35, transform: "translateX(" + 26 * d + "px)" },
        { opacity: 1, transform: "translateX(0)" }
      ],
      { duration: dur("panel"), easing: spring("panel"), fill: "both" }
    ).finished.catch(function () {});
  }

  /* Thin WAAPI wrapper for one-off keyframes elsewhere in the app. */
  function run(el, frames, opts) {
    if (!el || !el.animate || still()) return null;
    var o = opts || {};
    var anim = el.animate(frames, {
      duration: o.duration || dur(o.kind || "small"),
      easing: o.easing || spring(o.kind || "small"),
      fill: o.fill || "both"
    });
    anim.finished.catch(function () {});
    return anim;
  }

  /* FLIP. Cards carry data-flip-id. Cards that moved slide from where they
     were; cards that arrived rise in; cards that left fade and collapse in
     the hole they used to fill, so the survivors visibly slide into their
     place. */
  function flip(host, mutate) {
    if (!host) {
      mutate();
      return;
    }
    var before = [];
    var cards = host.querySelectorAll("[data-flip-id]");
    for (var i = 0; i < cards.length; i++) {
      before.push({
        id: cards[i].getAttribute("data-flip-id"),
        node: cards[i],
        rect: cards[i].getBoundingClientRect(),
        parent: cards[i].parentNode,
        next: cards[i].nextSibling
      });
    }
    mutate();

    if (still()) return;

    var taken = {};
    for (var b = 0; b < before.length; b++) taken[before[b].id] = true;

    /* The ones that left: pin a clone where the card stood and let it go. */
    var hostRect = host.getBoundingClientRect();
    for (var j = 0; j < before.length; j++) {
      var old = before[j];
      if (old.node.isConnected) continue;
      var ghost = old.node.cloneNode(true);
      ghost.setAttribute("data-flip-ghost", "");
      ghost.style.position = "absolute";
      ghost.style.left = (old.rect.left - hostRect.left) + "px";
      ghost.style.top = (old.rect.top - hostRect.top) + "px";
      ghost.style.width = old.rect.width + "px";
      ghost.style.height = old.rect.height + "px";
      ghost.style.margin = "0";
      ghost.style.pointerEvents = "none";
      if (getComputedStyle(host).position === "static") host.style.position = "relative";
      host.appendChild(ghost);
      var gone = ghost.animate(
        [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(.9)" }
        ],
        { duration: Math.round(dur("small") * 0.8), easing: EASE_EXIT, fill: "both" }
      );
      gone.finished.then(function (node) {
        return function () { if (node.parentNode) node.parentNode.removeChild(node); };
      }(ghost)).catch(function (node) {
        return function () { if (node.parentNode) node.parentNode.removeChild(node); };
      }(ghost));
    }

    /* The ones that stayed: slide from the old spot. */
    var cards2 = host.querySelectorAll("[data-flip-id]");
    for (var k = 0; k < cards2.length; k++) {
      var node = cards2[k];
      var id = node.getAttribute("data-flip-id");
      var prev = null;
      for (var m = 0; m < before.length; m++) {
        if (before[m].id === id) { prev = before[m]; break; }
      }
      var now = node.getBoundingClientRect();
      if (prev) {
        var dx = prev.rect.left - now.left;
        var dy = prev.rect.top - now.top;
        var dw = prev.rect.width - now.width;
        if (dx || dy || dw) {
          node.animate(
            [
              { transform: "translate(" + dx + "px, " + dy + "px)" +
                (dw ? " scale(" + (prev.rect.width / (now.width || 1)) + ")" : "") },
              { transform: "translate(0, 0) scale(1)" }
            ],
            { duration: dur("panel"), easing: spring("panel"), fill: "both" }
          ).finished.catch(function () {});
        }
      } else {
        node.animate(
          [
            { opacity: 0, transform: "translateY(6px) scale(.97)" },
            { opacity: 1, transform: "translateY(0) scale(1)" }
          ],
          { duration: dur("small"), easing: spring("small"), fill: "both" }
        ).finished.catch(function () {});
      }
    }
  }

  window.FlipMotion = {
    mode: mode,
    still: still,
    dur: dur,
    spring: spring,
    point: freshPoint,
    from: from,
    run: run,
    flip: flip,
    slide: slide
  };
})();
