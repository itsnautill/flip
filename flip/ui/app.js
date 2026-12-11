/* Flip frontend: no build step. Every key press is forwarded to Rust, and the
   Snapshot Rust returns (or emits) is the only source of truth we render. */
(function () {
  "use strict";

  var tauri = window.__TAURI__;
  var invoke = tauri.core.invoke;
  var listen = tauri.event.listen;

  var clockGroup = document.getElementById("clock-group");
  var timerGroup = document.getElementById("timer-group");
  var modeButtons = Array.prototype.slice.call(document.querySelectorAll("#dots .mode-btn"));
  var modeIsClock = true;
  var settingsButton = document.getElementById("settings-btn");
  var fullscreenButton = document.getElementById("fullscreen-btn");
  var setTimerButton = document.getElementById("timer-set");
  var resetTimerButton = document.getElementById("timer-clear");

  clockGroup.classList.add("l2");

  var clockH = new FlipCard(clockGroup, { ampm: true });
  var clockM = new FlipCard(clockGroup);
  var timerH = new FlipCard(timerGroup, { className: "hours" });
  var timerM = new FlipCard(timerGroup);
  var timerS = new FlipCard(timerGroup);

  /* The two buttons under the clock are the phone's only way to swap the flip
     clock for the timer and back, so they are real controls, not dots. */
  modeButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      var wantClock = button.dataset.mode === "clock";
      if (wantClock === modeIsClock) return;
      send("switch_mode");
    });
  });

  var ampm = clockH.ampm;
  var finishedTimeout = 0;
  var shakeTimeout = 0;
  var currentView = "dashboard";
  /* While the first paint happens, a restored section must not chirp. */
  var booting = true;
  var lastSnapshot = null;
  var snapshotListeners = [];

  function text(value, fallback) {
    return value === undefined || value === null ? fallback : String(value);
  }

  /* ------------------------------------------------------------------- theme */

  /* A mode is the base (system, light or dark) and a palette is painted over
     it, so every theme works in both light and dark. System is a choice, not
     an attribute: it resolves to the base the computer is using, and follows
     that base when the computer switches. */
  var currentMode = "light";
  var currentPalette = "";

  /* Theme and accent changes crossfade instead of snapping: for a short
     window a class turns every colour property into a transition while the
     new palette lands. Snappy (and Windows reduce motion) keeps the instant
     swap. Dragging the hue keeps the class alive, so the colours roll along
     with the slider instead of strobing. */
  var themeFadeTimer = null;
  function crossfadeTheme(mutate) {
    var root = document.documentElement;
    if (!window.FlipMotion || FlipMotion.still()) {
      mutate();
      return;
    }
    if (!root.classList.contains("theme-fade")) {
      root.classList.add("theme-fade");
      void root.offsetWidth;
    }
    mutate();
    if (themeFadeTimer) clearTimeout(themeFadeTimer);
    themeFadeTimer = setTimeout(function () {
      root.classList.remove("theme-fade");
      themeFadeTimer = null;
    }, 380);
  }

  function applyTheme(mode, palette) {
    if (!window.FlipThemes) return;
    var nextMode = window.FlipThemes.modeKnown(mode) ? String(mode) : "light";
    var nextPalette = window.FlipThemes.paletteOf(palette) ? String(palette) : "";
    currentMode = nextMode;
    currentPalette = nextPalette;
    var root = document.documentElement;
    var before = root.getAttribute("data-theme") + "|" + (root.getAttribute("data-palette") || "");
    var changed = before !== nextMode + "|" + nextPalette;
    var paint = function () {
      window.FlipThemes.paint(nextMode, nextPalette);
    };
    /* Only a real theme change crossfades — the same theme arriving again
       (every snapshot render) must stay free of side effects. */
    if (changed) crossfadeTheme(paint);
    else paint();
    var after = root.getAttribute("data-theme") + "|" + (root.getAttribute("data-palette") || "");
    if (before !== after) {
      /* Subject colours and the accent are derived per theme, so anything
         already painted asks for a fresh coat. */
      window.dispatchEvent(new CustomEvent("flip-theme"));
      if (lastSnapshot) applyAccent(lastSnapshot.accentHue);
    }
  }

  if (window.FlipThemes) {
    window.FlipThemes.watchSystem(function () {
      if (currentMode === "system") applyTheme("system", currentPalette);
    });
  }

  if (fullscreenButton) {
    fullscreenButton.addEventListener("click", function () {
      send("toggle_fullscreen");
    });
  }

  /* A phone has no window to expand, so the same slot holds an orientation
     switch instead. The flip clock needs width, so a portrait phone is asked
     to turn rather than shown a squeezed clock. */
  var ANDROID = /android/i.test(navigator.userAgent || "");
  var orientButton = document.getElementById("orient-btn");
  var rotateNote = document.getElementById("rotate-note");
  var rotateGo = document.getElementById("rotate-go");
  var portraitQuery = window.matchMedia("(orientation: portrait)");

  function isPortrait() {
    return Boolean(portraitQuery.matches);
  }

  function paintOrientation() {
    if (!ANDROID) return;
    var portrait = isPortrait();
    document.documentElement.classList.toggle("android-portrait", portrait);
    if (rotateNote) rotateNote.hidden = !portrait;
    /* Upright the warning is on screen, so nothing should be hidden. */
    if (portrait) {
      document.body.classList.remove("is-idle");
      setImmersive(false);
    }
    if (orientButton) {
      var label = portrait ? "Switch to landscape" : "Switch to portrait";
      orientButton.setAttribute("aria-label", label);
      orientButton.title = label;
      orientButton.setAttribute("aria-pressed", String(!portrait));
    }
  }

  function askOrientation(landscape) {
    invoke("set_orientation", { landscape: Boolean(landscape) }).catch(function (err) {
      console.error("flip: set_orientation failed", err);
    });
  }

  if (ANDROID) {
    document.documentElement.classList.add("is-android");
    if (fullscreenButton) fullscreenButton.hidden = true;
    if (orientButton) {
      orientButton.hidden = false;
      orientButton.addEventListener("click", function () {
        askOrientation(isPortrait());
      });
    }
    if (rotateGo) {
      rotateGo.addEventListener("click", function () {
        askOrientation(true);
      });
    }
    if (portraitQuery.addEventListener) {
      portraitQuery.addEventListener("change", paintOrientation);
    }
    paintOrientation();
  }

  /* ---------------------------------------------------------- overlay clock */

  /* The floating clock is the desktop party trick: a small always-on-top
     window the user can drag over their notes. Rust owns that window, so the
     button only asks for it and follows the snapshot back — the same switch
     lives in Settings, and both stay honest through render(). */
  var overlayButton = document.getElementById("overlay-btn");

  function paintOverlay(on) {
    if (!overlayButton) return;
    overlayButton.setAttribute("aria-pressed", String(Boolean(on)));
    var label = on ? "Hide the overlay clock" : "Show the overlay clock";
    overlayButton.setAttribute("aria-label", label);
    overlayButton.title = label;
  }

  if (overlayButton && !ANDROID) {
    overlayButton.hidden = false;
    overlayButton.addEventListener("click", function () {
      var on = overlayButton.getAttribute("aria-pressed") !== "true";
      paintOverlay(on); /* the snapshot coming back confirms or corrects */
      invoke("set_overlay", { on: on }).catch(function (err) {
        console.error("flip: set_overlay failed", err);
        paintOverlay(!on);
      });
    });
  }

  /* -------------------------------------------------------------- focus chip */

  /* A focus session keeps counting while the user is on another section, so
     the header carries a live clock with a stop button. Stopping credits the
     whole minutes already spent. */
  var focusChip = null;
  var focusChipTime = null;
  var focusChipStop = null;
  var focusStopping = false;

  function buildFocusChip() {
    var right = document.querySelector(".chrome-right");
    if (!right) return;

    var wrap = document.createElement("div");
    wrap.id = "focus-chip";
    wrap.hidden = true;

    var dot = document.createElement("span");
    dot.className = "focus-chip-dot";
    dot.setAttribute("aria-hidden", "true");
    wrap.appendChild(dot);

    var time = document.createElement("button");
    time.type = "button";
    time.className = "focus-chip-time";
    time.addEventListener("click", function () {
      setView("timer");
      wakeClock();
    });
    wrap.appendChild(time);

    var stop = document.createElement("button");
    stop.type = "button";
    stop.className = "focus-chip-stop";
    stop.setAttribute("aria-label", "Stop focus session");
    stop.title = "Stop focus session";
    stop.innerHTML =
      '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" focusable="false">' +
      '<path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
    stop.addEventListener("click", function () {
      stopFocus();
    });
    wrap.appendChild(stop);

    right.insertBefore(wrap, right.firstChild);
    focusChip = wrap;
    focusChipTime = time;
    focusChipStop = stop;
  }

  /* The timer counts as focus when timerFocus is on, so its chip shows for
     that too - but not on the Timer tab itself, where the big clock already
     tells the time (CSS fades the chip out there via body[data-view]). */
  function paintFocusChip(snap) {
    if (!focusChip) return;
    var timer = (snap && snap.timer) || {};
    var state = String(timer.state || "");
    var counted =
      Boolean(snap && snap.timerFocus) && (state === "running" || state === "paused");
    var focus = Boolean(snap && snap.focusActive);
    var on = focus || counted;
    if (focusChip.hidden === on) {
      /* The chip rises into the row when a session starts and slips out when
         it ends, instead of teleporting through display:none. */
      if (window.FlipMotion && on) {
        FlipMotion.run(focusChip, [
          { opacity: 0, transform: "translateY(6px) scale(.9)" },
          { opacity: 1, transform: "translateY(0) scale(1)" }
        ]);
      }
      focusChip.hidden = !on;
    }
    focusChip.classList.toggle("paused", Boolean(on && state === "paused"));
    if (!on) return;
    focusChipTime.textContent =
      String(timer.h || "00") + ":" + String(timer.m || "00") + ":" + String(timer.s || "00");
    var t = window.I18n ? window.I18n.t : function (s) { return s; };
    var label =
      (focus ? t("Focus session") : t("Timer")) + " · " + t("Open timer");
    focusChipTime.title = label;
    focusChipTime.setAttribute("aria-label", label);
    var stopLabel = focus ? t("Stop focus session") : t("Stop timer");
    focusChipStop.title = stopLabel;
    focusChipStop.setAttribute("aria-label", stopLabel);
  }

  /** Whole seconds a running focus session has already used up. */
  function focusSpentSecs() {
    var snap = lastSnapshot;
    if (!snap || !snap.focusActive) return 0;
    var timer = snap.timer || {};
    var left =
      Number(timer.h || 0) * 3600 + Number(timer.m || 0) * 60 + Number(timer.s || 0);
    return Math.max(0, (Number(snap.focusSecs) || 0) - left);
  }

  /* The × stops whatever the chip is showing: a real focus session is
     cancelled (and banked), a counted timer is simply reset. */
  function stopFocus() {
    if (focusStopping || !lastSnapshot) return;
    var timer = lastSnapshot.timer || {};
    var counted =
      Boolean(lastSnapshot.timerFocus) &&
      (timer.state === "running" || timer.state === "paused");
    var focus = Boolean(lastSnapshot.focusActive);
    if (!focus && !counted) return;
    focusStopping = true;
    var minutes = focus ? Math.floor(focusSpentSecs() / 60) : 0;
    invoke(focus ? "cancel_focus" : "timer_reset")
      .then(function (next) {
        if (next) render(next);
        if (!focus) return; /* a reset timer needs no farewell toast */
        var t = window.I18n ? window.I18n.t : function (s) { return s; };
        var message =
          minutes > 0
            ? t("Focus stopped") +
              " · " +
              window.I18n.count(minutes, "minute", "minutes") +
              " " +
              t("saved")
            : t("Focus session cancelled");
        window.Board.toast(message);
      })
      .catch(function (err) {
        console.error("flip: stop failed", err);
      })
      .then(function () {
        focusStopping = false;
      });
  }

  buildFocusChip();

  /* ------------------------------------------------------------- streak chip */

  /* Duolingo taught people to look for the flame: the count sits in the
     header on every section, and the popover tells the story behind it. The
     number follows the board view, so a finished session ticks it over. */
  var streakChip = null;
  var streakCount = null;
  var streakFocus = null;
  var streakPop = null;

  function streakMinutes(secs) {
    var total = Math.round((Number(secs) || 0) / 60);
    if (total < 60) return total + "m";
    var hours = Math.floor(total / 60);
    var rest = total % 60;
    return hours + "h" + (rest ? " " + rest + "m" : "");
  }

  function paintStreakChip(focus) {
    streakFocus = focus || streakFocus || {};
    if (!streakCount) return;
    var streak = Number(streakFocus.streak) || 0;
    streakCount.textContent = String(streak);
    streakChip.classList.toggle("empty", streak === 0);
    /* A streak survives until the end of today: while today still owes its ten
       minutes, yesterday's run is on borrowed time, so the flame frosts over
       until a real session lands. */
    var atRisk = streak > 0 && (Number(streakFocus.todaySecs) || 0) < 600;
    streakChip.classList.toggle("at-risk", atRisk);
    var t = window.I18n ? window.I18n.t : function (s) { return s; };
    streakChip.title = atRisk
      ? t("Ten minutes of focus a day keeps the streak alive.")
      : t("Study streak");
  }

  function streakRow(label, value) {
    var row = document.createElement("div");
    row.className = "streak-row";
    row.appendChild(document.createElement("span")).textContent = label;
    var strong = document.createElement("strong");
    strong.textContent = value;
    row.appendChild(strong);
    return row;
  }

  /* The brag card: a canvas-painted portrait of the streak, Duolingo style —
     flame, count, milestone pill and a Flip signature on a warm dark field.
     Drawn by hand rather than screenshotted, so it is always crisp and never
     catches whatever happens to be behind the card. */
  function streakShareCard(count) {
    var t = window.I18n ? window.I18n.t : function (s) { return s; };
    var W = 1000;
    var H = 1250;
    var canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    var g = canvas.getContext("2d");
    if (!g) return null;

    var bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#2a1b12");
    bg.addColorStop(1, "#120b07");
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);

    /* The hearth glow behind the flame. */
    var glow = g.createRadialGradient(W / 2, 330, 40, W / 2, 330, 460);
    glow.addColorStop(0, "rgba(255, 150, 60, 0.4)");
    glow.addColorStop(1, "rgba(255, 150, 60, 0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, W, H);

    /* Rays, echoing the cutscene's sunburst. */
    g.save();
    g.translate(W / 2, 330);
    for (var ray = 0; ray < 24; ray++) {
      g.rotate(Math.PI / 12);
      g.fillStyle = ray % 2 ? "rgba(255, 176, 88, 0.05)" : "rgba(255, 176, 88, 0.1)";
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(-26, -520);
      g.lineTo(26, -520);
      g.closePath();
      g.fill();
    }
    g.restore();

    /* The flame, same two paths as everywhere else in the app. */
    var flame = 11; /* 24 viewBox units -> 264px */
    g.save();
    g.translate(W / 2 - 12 * flame, 190);
    g.scale(flame, flame);
    g.fillStyle = "#ff7a18";
    g.fill(new Path2D(
      "M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36" +
      "C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67z"
    ));
    g.fillStyle = "#ffd166";
    g.fill(new Path2D(
      "M11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58" +
      ".39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z"
    ));
    g.restore();

    g.textAlign = "center";

    /* The count, with the same warm shadow the cutscene number wears. */
    g.shadowColor = "rgba(255, 140, 50, 0.55)";
    g.shadowBlur = 44;
    g.fillStyle = "#ffe9c4";
    g.font = '800 218px "Segoe UI", system-ui, sans-serif';
    g.fillText(String(count), W / 2, 800);
    g.shadowBlur = 0;

    g.fillStyle = "rgba(255, 233, 196, 0.82)";
    g.font = '600 44px "Segoe UI", system-ui, sans-serif';
    g.fillText(t("day streak").toUpperCase(), W / 2, 872);

    /* Milestones get the pill, matching the cutscene's title badge. */
    var milestone = streakMilestone(count);
    if (milestone) {
      g.font = '700 40px "Segoe UI", system-ui, sans-serif';
      var text = t(milestone);
      var tw = g.measureText(text).width;
      g.beginPath();
      g.moveTo(W / 2 - tw / 2, 940);
      /* roundRect is missing on older webviews; hand-roll the pill. */
      g.arcTo(W / 2 + tw / 2 + 46, 940, W / 2 + tw / 2 + 46, 1010, 35);
      g.arcTo(W / 2 + tw / 2 + 46, 1010, W / 2 - tw / 2 - 46, 1010, 35);
      g.arcTo(W / 2 - tw / 2 - 46, 1010, W / 2 - tw / 2 - 46, 940, 35);
      g.arcTo(W / 2 - tw / 2 - 46, 940, W / 2 + tw / 2 + 46, 940, 35);
      g.closePath();
      g.fillStyle = "rgba(255, 170, 90, 0.14)";
      g.fill();
      g.strokeStyle = "rgba(255, 190, 120, 0.55)";
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = "#ffdfa8";
      g.fillText(text, W / 2, 990);
    }

    g.fillStyle = "rgba(255, 233, 196, 0.45)";
    g.font = '700 34px "Segoe UI", system-ui, sans-serif';
    g.fillText("Flip", W / 2, H - 70);

    return canvas;
  }

  /* Send the card out: the OS share sheet where it exists, the clipboard as
     an image where that works, a download as the last resort — and the old
     text line if the canvas itself is refused. */
  function shareStreak(count) {
    var t = window.I18n ? window.I18n.t : function (s) { return s; };
    var text = "🔥 " + count + " " + t("day streak") + " — Flip";
    var copied = function () {
      Board.toast(t("Copied to clipboard"), { duration: 2200 });
    };
    var saved = function () {
      Board.toast(t("Saved"), { duration: 2200 });
    };

    var sendBlob = function (blob) {
      if (!blob) return shareText(text);
      var file = new File([blob], "flip-streak-" + count + ".png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file] }).catch(function () { /* user closed the sheet */ });
        return;
      }
      if (navigator.clipboard && window.ClipboardItem && navigator.clipboard.write) {
        navigator.clipboard
          .write([new ClipboardItem({ "image/png": blob })])
          .then(copied, function () { saveBlob(blob); });
        return;
      }
      saveBlob(blob);
    };

    var saveBlob = function (blob) {
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = "flip-streak-" + count + ".png";
      link.click();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      saved();
    };

    var canvas = streakShareCard(count);
    if (!canvas || !canvas.toBlob) return shareText(text);
    canvas.toBlob(sendBlob, "image/png");
  }

  /* The plain-text fallback: one flame, the count, and where it lives. */
  function shareText(text) {
    var done = function () {
      Board.toast(window.I18n ? window.I18n.t("Copied to clipboard") : "Copied to clipboard", { duration: 2200 });
    };
    var fallback = function () {
      var box = document.createElement("textarea");
      box.value = text;
      box.setAttribute("readonly", "");
      box.style.position = "fixed";
      box.style.opacity = "0";
      document.body.appendChild(box);
      box.select();
      try { document.execCommand("copy"); done(); } catch (_) { /* nothing to do */ }
      box.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  }

  function closeStreakPop() {
    if (!streakPop) return;
    streakPop.remove();
    streakPop = null;
    document.removeEventListener("keydown", onStreakKey, true);
    document.removeEventListener("pointerdown", onStreakOutside, true);
  }

  function onStreakKey(event) {
    if (event.key === "Escape") closeStreakPop();
  }

  function onStreakOutside(event) {
    if (!streakPop) return;
    if (streakPop.contains(event.target)) return;
    if (streakChip && streakChip.contains(event.target)) return;
    closeStreakPop();
  }

  /* The flame is one shape everywhere: the chip, the popover and the
     celebration all share it, so it never drifts out of step. */
  function flameSVG() {
    return (
      '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      '<path class="flame-outer" d="M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67z"></path>' +
      '<path class="flame-inner" d="M11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z"></path>' +
      "</svg>"
    );
  }

  function openStreakPop() {
    closeStreakPop();
    if (!streakChip) return;
    var focus = streakFocus || {};
    var t = window.I18n ? window.I18n.t : function (s) { return s; };

    streakPop = document.createElement("div");
    streakPop.className = "streak-pop";
    streakPop.setAttribute("role", "dialog");
    streakPop.setAttribute("aria-label", t("Study streak"));

    var head = document.createElement("div");
    head.className = "streak-pop-head";
    head.innerHTML = flameSVG();
    var headText = document.createElement("div");
    headText.className = "streak-pop-figures";
    var num = document.createElement("span");
    num.className = "streak-pop-num";
    num.textContent = String(Number(focus.streak) || 0);
    var label = document.createElement("span");
    label.className = "streak-pop-label";
    label.textContent = t("day streak");
    headText.appendChild(num);
    headText.appendChild(label);
    head.appendChild(headText);
    streakPop.appendChild(head);

    var rows = document.createElement("div");
    rows.className = "streak-rows";
    rows.appendChild(streakRow(t("Today"), streakMinutes(focus.todaySecs)));
    rows.appendChild(streakRow(t("This week"), streakMinutes(focus.weekSecs)));
    rows.appendChild(
      streakRow(
        t("Best streak"),
        window.I18n
          ? window.I18n.count(Number(focus.bestStreak) || 0, "day", "days")
          : String(Number(focus.bestStreak) || 0)
      )
    );
    streakPop.appendChild(rows);

    var note = document.createElement("p");
    note.className = "streak-pop-note";
    note.textContent = t("Ten minutes of focus a day keeps the streak alive.");
    streakPop.appendChild(note);

    /* The run is on the line today: say so in warning colours, above the
       share row. */
    var atRisk = (Number(focus.streak) || 0) > 0 &&
      (Number(focus.todaySecs) || 0) < 600;
    if (atRisk) {
      var risk = document.createElement("p");
      risk.className = "streak-pop-risk";
      risk.textContent = t("Ten minutes today keeps it alive. Go study!");
      streakPop.appendChild(risk);
    }

    var share = document.createElement("button");
    share.className = "streak-pop-share";
    share.type = "button";
    share.textContent = t("Share");
    share.addEventListener("click", function () {
      shareStreak(Number(focus.streak) || 0);
      closeStreakPop();
    });
    streakPop.appendChild(share);

    document.body.appendChild(streakPop);

    var rect = streakChip.getBoundingClientRect();
    var width = streakPop.offsetWidth;
    var left = Math.min(
      Math.max(12, rect.right - width),
      window.innerWidth - width - 12
    );
    streakPop.style.left = Math.round(left) + "px";
    streakPop.style.top = Math.round(rect.bottom + 8) + "px";

    document.addEventListener("keydown", onStreakKey, true);
    document.addEventListener("pointerdown", onStreakOutside, true);
  }

  function toggleStreakPop() {
    if (streakPop) closeStreakPop();
    else openStreakPop();
  }

  function buildStreakChip() {
    var right = document.querySelector(".chrome-right");
    if (!right) return;

    var chip = document.createElement("button");
    chip.id = "streak-chip";
    chip.type = "button";
    chip.setAttribute("aria-label", "Study streak");
    chip.setAttribute("aria-haspopup", "dialog");
    chip.title = "Study streak";
    chip.innerHTML = flameSVG();
    var count = document.createElement("span");
    count.className = "streak-chip-count";
    count.textContent = "0";
    chip.appendChild(count);
    chip.addEventListener("click", toggleStreakPop);
    right.insertBefore(chip, right.firstChild);
    streakChip = chip;
    streakCount = count;
  }

  buildStreakChip();
  window.Board.on(function (view) {
    paintStreakChip(view && view.focus);
  });

  /* ------------------------------------------------------------------ accent */

  /* Flip stores one hue. Every weight, the ink that sits on it and the wash
     come from the shared colour helper, so the app and the timetable agree. */
  function applyAccent(hue) {
    if (!window.FlipColor) return;
    /* Rendering re-applies the same hue constantly — only a change crossfades. */
    var rounded = String(Math.round(Number(hue)));
    var changed = document.documentElement.getAttribute("data-accent-hue") !== rounded;
    if (changed) {
      crossfadeTheme(function () {
        window.FlipColor.applyAccent(hue);
      });
    } else {
      window.FlipColor.applyAccent(hue);
    }
    try {
      window.localStorage.setItem("flip.accentHue", rounded);
    } catch (_) {
      /* storage can be refused; the snapshot still paints the accent */
    }
  }

  /* --------------------------------------------------------------- shortcuts */

  var SHORTCUTS = [
    ["Space / Enter", "Start, pause or resume the timer"],
    ["Tab", "Switch between the clock and the timer"],
    ["0 – 9", "Type a duration while the timer is idle"],
    ["Backspace", "Delete the last typed digit"],
    ["S", "Open the set-timer dialog"],
    ["R", "Reset the timer"],
    ["T", "Switch 12/24-hour clock"],
    ["F or F11", "Toggle fullscreen"],
    ["Esc", "Leave fullscreen"],
    ["N", "New task"],
    /* The top number follows the calendar entry setting: with the Calendar
       tab, Tasks sits on 5. */
    ["Ctrl + 1 – " + (function () {
      try {
        return window.localStorage.getItem("flip.calendarEntry") === "title" ? "4" : "5";
      } catch (_) {
        return "5";
      }
    })(), "Jump to a section"],
    ["?", "Show this list"],
  ];

  function openShortcuts() {
    var body = Board.el("div", "form-grid");
    body.appendChild(
      Board.el(
        "p",
        "shortcut-note",
        "F, F11, ?, N and the Ctrl + number keys work everywhere. The rest apply to the Timer."
      )
    );
    var list = Board.el("div", "shortcut-list");
    SHORTCUTS.forEach(function (row) {
      var line = Board.el("div", "shortcut-row");
      line.appendChild(Board.el("span", "", row[1]));
      var key = document.createElement("kbd");
      key.textContent = row[0];
      line.appendChild(key);
      list.appendChild(line);
    });
    body.appendChild(list);

    Board.modal({
      title: "Keyboard shortcuts",
      body: body,
      saveLabel: "Close",
      hideCancel: true,
      onSave: function () {},
    });
  }

  /* ---------------------------------------------------------- set timer dialog */

  function openSetTimer() {
    var timer = (lastSnapshot && lastSnapshot.timer) || {};
    var total = Number(timer.secs || 0);
    if (!total) total = Number(timer.h || 0) * 3600 + Number(timer.m || 0) * 60 + Number(timer.s || 0);

    var body = Board.el("div", "form-grid timer-set");

    var row = Board.el("div", "time-row");
    var inputs = {};
    [
      ["h", "Hours", 99, "h"],
      ["m", "Minutes", 59, "m"],
      ["s", "Seconds", 59, "s"],
    ].forEach(function (spec) {
      var field = Board.el("label", "time-field");
      field.appendChild(Board.el("span", "", spec[1]));
      var input = document.createElement("input");
      input.type = "number";
      input.className = "time-input";
      input.min = "0";
      input.max = String(spec[2]);
      input.step = "1";
      input.inputMode = "numeric";
      input.setAttribute("aria-label", spec[1]);
      input.value = String(
        spec[0] === "h"
          ? Math.floor(total / 3600)
          : spec[0] === "m"
            ? Math.floor((total % 3600) / 60)
            : total % 60
      );
      field.appendChild(input);
      field.appendChild(Board.el("em", "time-unit", spec[3]));
      row.appendChild(field);
      inputs[spec[0]] = input;
    });
    body.appendChild(row);

    function currentSecs() {
      var h = Math.min(99, Math.max(0, Math.floor(Number(inputs.h.value) || 0)));
      var m = Math.min(59, Math.max(0, Math.floor(Number(inputs.m.value) || 0)));
      var s = Math.min(59, Math.max(0, Math.floor(Number(inputs.s.value) || 0)));
      return h * 3600 + m * 60 + s;
    }

    function describe(secs) {
      if (!secs) return "Choose at least one second";
      var units = [
        [Math.floor(secs / 3600), "hour"],
        [Math.floor((secs % 3600) / 60), "minute"],
        [secs % 60, "second"],
      ];
      var parts = [];
      units.forEach(function (pair) {
        if (!pair[0]) return;
        parts.push(pair[0] + " " + pair[1] + (pair[0] === 1 ? "" : "s"));
      });
      return parts.join(" ");
    }

    var summary = Board.el("p", "timer-total", describe(total));
    body.appendChild(summary);

    var presets = Board.el("div", "preset-grid");
    var chips = [5, 10, 15, 25, 45, 60].map(function (minutes) {
      var chip = Board.el("button", "chip-btn", minutes + "m");
      chip.type = "button";
      chip.addEventListener("click", function () {
        inputs.h.value = String(Math.floor(minutes / 60));
        inputs.m.value = String(minutes % 60);
        inputs.s.value = "0";
        sync();
      });
      presets.appendChild(chip);
      return { chip: chip, secs: minutes * 60 };
    });
    body.appendChild(presets);

    function sync() {
      var secs = currentSecs();
      summary.textContent = describe(secs);
      summary.classList.toggle("empty-total", secs === 0);
      chips.forEach(function (entry) {
        var on = entry.secs === secs;
        entry.chip.classList.toggle("active", on);
        entry.chip.setAttribute("aria-pressed", String(on));
      });
    }

    Object.keys(inputs).forEach(function (key) {
      inputs[key].addEventListener("input", sync);
    });
    sync();

    /* A finished countdown goes into the study log too; this is the switch for
       it, remembered in settings so the next timer is set the same way. */
    var focusRow = Board.el("label", "check foot-check");
    var focusBox = document.createElement("input");
    focusBox.type = "checkbox";
    focusBox.checked = !lastSnapshot || lastSnapshot.timerFocus !== false;
    focusBox.addEventListener("change", function () {
      invoke("set_timer_focus", { enabled: focusBox.checked })
        .then(render)
        .catch(function (err) {
          focusBox.checked = !focusBox.checked;
          return String(err && err.message ? err.message : err);
        });
    });
    focusRow.appendChild(focusBox);
    focusRow.appendChild(Board.el("span", "", "Count as focus session"));

    Board.modal({
      title: "Set timer",
      body: body,
      saveLabel: "Set timer",
      footExtra: focusRow,
      onSave: function () {
        var secs = currentSecs();
        if (secs <= 0) return "Choose a duration of at least one second.";
        return invoke("timer_set", { secs: secs })
          .then(render)
          .catch(function (err) {
            return String(err && err.message ? err.message : err);
          });
      },
    });
  }

  /* ---------------------------------------------------------------- settings */

  var pendingAccent = null;

  /* Every cue the app can make, with the label the Sounds page shows. */
  var CUES = [
    ["timer-done", "Timer finished"],
    ["timer-start", "Timer starts"],
    ["timer-pause", "Timer pauses"],
    ["timer-reset", "Timer reset"],
    ["task-check", "Task completed"],
    ["task-uncheck", "Task reopened"],
    ["task-remove", "Deleted"],
    ["tab-switch", "Switch sections"],
    ["dialog-open", "Dialog opens"],
    ["dialog-save", "Saved"],
    ["dialog-dismiss", "Dialog dismissed"],
    ["toast-in", "Toast appears"],
    ["sync-start", "Sync starts"],
    ["sync-tick", "Sync step"],
    ["sync-linked", "Device connected"],
    ["sync-done", "Sync finishes"],
    ["sync-fail", "Sync fails"],
  ];

  /* The open sync panel, if there is one, so a sync that happens on its own
     can paint into it and be heard without anything being pressed. */
  var syncSheet = null;

  function syncLabel(result) {
    var t = window.I18n ? window.I18n.t : function (s) { return s; };
    if (result && result.changed && result.name) {
      return t("Synced with") + " " + result.name + ".";
    }
    return t(String((result && result.message) || ""));
  }

  /* A miniature of the app for a theme card: a rail, a title and two rows of
     subject cards. It carries the palette's own data attributes, so the theme
     rules paint it from the palette's tokens instead of a hand-written swatch,
     and `data-theme` makes it show that palette in the base the app is in. */
  function themePreview(choice) {
    var mock = Board.el("span", "theme-mock");
    mock.setAttribute("aria-hidden", "true");
    mock.setAttribute("data-palette", choice.id);
    var rail = Board.el("span", "tm-rail");
    for (var i = 0; i < 3; i++) rail.appendChild(Board.el("i"));
    mock.appendChild(rail);
    var page = Board.el("span", "tm-page");
    page.appendChild(Board.el("i", "tm-title"));
    for (var row = 0; row < 2; row++) {
      var line = Board.el("span", "tm-row");
      for (var cell = 0; cell < 3; cell++) {
        line.appendChild(
          Board.el("i", "tm-cell" + (cell === (row ? 1 : 2) ? " tm-accent" : ""))
        );
      }
      page.appendChild(line);
    }
    mock.appendChild(page);
    return mock;
  }

  function switchControl(label, checked, onChange) {
    var button = Board.el("button", "switch");
    button.type = "button";
    button.setAttribute("role", "switch");
    button.setAttribute("aria-checked", String(checked));
    button.setAttribute("aria-label", label);
    button.addEventListener("click", function () {
      var next = button.getAttribute("aria-checked") !== "true";
      button.setAttribute("aria-checked", String(next));
      onChange(next);
    });
    return button;
  }

  function settingRow(title, control, sub) {
    var row = Board.el("div", "setting-row");
    var text = Board.el("div", "setting-text");
    text.appendChild(Board.el("div", "setting-title", title));
    if (sub) text.appendChild(Board.el("div", "sub", sub));
    row.appendChild(text);
    if (control) row.appendChild(control);
    return row;
  }

  function segControl(label, options, current, onPick) {
    var seg = Board.el("div", "seg");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", label);
    var buttons = options.map(function (option) {
      var on = option[0] === current;
      var button = Board.el("button", "seg-btn" + (on ? " active" : ""), option[1]);
      button.type = "button";
      button.setAttribute("aria-pressed", String(on));
      button.addEventListener("click", function () {
        if (option[0] === current) return;
        current = option[0];
        buttons.forEach(function (node) {
          node.classList.toggle("active", node === button);
          node.setAttribute("aria-pressed", String(node === button));
        });
        onPick(option[0]);
      });
      seg.appendChild(button);
      return button;
    });
    return seg;
  }

  /* Changing the interface language rebuilds every label in the app. Doing that
     in place left half of the screen in the old language until something else
     re-rendered it, so the page reloads instead: an overlay covers the swap and
     Settings reopens on the pane it was left on. */
  var LANG_REOPEN_KEY = "flip.reopenSettings";
  /* The reload that follows a language change is the app rebuilding itself, not
     a launch: it arrives without the opening cue and without a dialog sound. */
  var QUIET_BOOT_KEY = "flip.quietBoot";

  var quietBoot = false;
  try {
    quietBoot = window.sessionStorage.getItem(QUIET_BOOT_KEY) === "1";
    if (quietBoot) window.sessionStorage.removeItem(QUIET_BOOT_KEY);
  } catch (_) {
    /* private mode: every boot is a normal one */
  }

  function languageOverlay() {
    var root = document.getElementById("modal-root");
    if (!root) return null;
    Board.clear(root);
    var overlay = Board.el("div", "overlay lang-overlay");
    overlay.setAttribute("role", "alertdialog");
    overlay.setAttribute("aria-busy", "true");
    overlay.setAttribute("aria-label", "Applying language…");
    var card = Board.el("div", "lang-card");
    var ring = Board.el("span", "lang-ring");
    ring.setAttribute("aria-hidden", "true");
    card.appendChild(ring);
    card.appendChild(Board.el("div", "lang-title", "Applying language…"));
    card.appendChild(
      Board.el("div", "sub", "Flip will reopen Settings in a moment.")
    );
    overlay.appendChild(card);
    root.appendChild(overlay);
    return overlay;
  }

  /* Runs once after boot: the reload that follows a language change brings the
     settings dialog back where it was. */
  function reopenSettings() {
    var pane = null;
    try {
      pane = window.sessionStorage.getItem(LANG_REOPEN_KEY);
      if (pane) window.sessionStorage.removeItem(LANG_REOPEN_KEY);
    } catch (_) {
      /* private mode: nothing was stored, nothing to reopen */
      return;
    }
    if (pane) openSettings(pane, quietBoot);
  }

  /* Remembered while Flip is open: a collapsed theme list stays collapsed
     when a setting change rebuilds the Appearance pane. */
  var themesExpanded = false;

  function openSettings(startPane, silent) {
    var snap = lastSnapshot || {};
    var isTwelve = Boolean(snap.clock && snap.clock.is12h);
    var currentLang = String(snap.language || "en");
    var theme =
      window.FlipThemes && window.FlipThemes.modeKnown(snap.theme) ? String(snap.theme) : "light";
    var palette = String(snap.palette || "");
    var motion = String(snap.motion || "normal");
    var streakChoice = String(snap.streakEffects || "full");

    var body = Board.el("div", "settings");
    var nav = Board.el("nav", "settings-nav");
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", "Settings sections");

    /* One pill glides between the tabs; the buttons only carry their colour. */
    var navPill = Board.el("span", "settings-nav-pill");
    navPill.setAttribute("aria-hidden", "true");
    nav.appendChild(navPill);

    /* One pane per section, in the order people look for them: the everyday
       switches first, then looks, privacy, files and finally this copy. */
    var panes = {
      general: Board.el("div", "settings-pane"),
      appearance: Board.el("div", "settings-pane"),
      sounds: Board.el("div", "settings-pane"),
      privacy: Board.el("div", "settings-pane"),
      data: Board.el("div", "settings-pane"),
      about: Board.el("div", "settings-pane"),
    };
    /* The Dev pane exists only while developer mode is on, so its tab simply
       never renders for anyone else. */
    if (devModeOn()) panes.dev = Board.el("div", "settings-pane");
    var appearancePane = panes.appearance;
    var soundsPane = panes.sounds;
    var generalPane = panes.general;
    var privacyPane = panes.privacy;
    var dataPane = panes.data;
    var aboutPane = panes.about;
    var firstPane = panes[startPane] ? startPane : "general";
    Object.keys(panes).forEach(function (name) {
      panes[name].hidden = name !== firstPane;
    });

    var navButtons = [];
    var navEntries = [
      ["general", "General"],
      ["appearance", "Appearance"],
      ["sounds", "Sounds"],
      ["privacy", "Privacy"],
      ["data", "Data"],
      ["about", "About"],
    ];
    if (panes.dev) navEntries.push(["dev", "Dev"]);
    navEntries.forEach(function (entry) {
      var on = entry[0] === firstPane;
      var button = Board.el("button", on ? "active" : "", entry[1]);
      button.type = "button";
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(on));
      button.addEventListener("click", function () {
        showPane(entry[0]);
      });
      nav.appendChild(button);
      navButtons.push({ name: entry[0], button: button });
    });

    /* The highlight slides between tabs (Extra animates it; the other modes
       simply place it), so it is measured from the tab that is active now. */
    function movePill() {
      var active = null;
      navButtons.forEach(function (entry) {
        if (entry.button.classList.contains("active")) active = entry.button;
      });
      if (!active) return;
      navPill.style.width = active.offsetWidth + "px";
      navPill.style.height = active.offsetHeight + "px";
      navPill.style.transform =
        "translate(" + active.offsetLeft + "px, " + active.offsetTop + "px)";
      navPill.style.opacity = "1";
    }

    function showPane(which) {
      Object.keys(panes).forEach(function (name) {
        panes[name].hidden = name !== which;
      });
      navButtons.forEach(function (entry) {
        var on = entry.name === which;
        entry.button.classList.toggle("active", on);
        entry.button.setAttribute("aria-selected", String(on));
      });
      movePill();
      /* Only the pane scrolls, so this is the one and only scroll reset. */
      var pane = panes[which];
      if (pane) {
        pane.scrollTop = 0;
        /* Extra replays a short entrance; every other mode swaps instantly. */
        pane.classList.remove("pane-enter");
        void pane.offsetWidth;
        pane.classList.add("pane-enter");
      }
    }

    /* ---- appearance ---- */

    /* The mode and the palette move independently, so a palette keeps
       whatever base is chosen and the Light/Dark row always says which base
       the app is painted from. A new palette also brings its own accent hue,
       which the Accent section can still override afterwards. */
    function pickTheme(nextMode, nextPalette) {
      if (!window.FlipThemes) return;
      if (!window.FlipThemes.modeKnown(nextMode)) nextMode = "light";
      if (!window.FlipThemes.paletteOf(nextPalette)) nextPalette = "";
      if (nextMode === theme && nextPalette === palette) return;
      var paletteChanged = nextPalette !== palette;
      theme = nextMode;
      palette = nextPalette;
      applyTheme(theme, palette);
      paintThemes();
      var hue = paletteChanged ? window.FlipThemes.hueFor(palette) : null;
      if (hue !== null) {
        accentHue = hue;
        if (slider) slider.set(hue);
        pendingAccent = null;
        applyAccent(hue);
      }
      invoke("set_theme", { theme: theme })
        .then(function () {
          return invoke("set_palette", { palette: palette });
        })
        .then(function () {
          if (hue === null) return invoke("get_snapshot");
          return invoke("set_accent_hue", { hue: hue });
        })
        .then(render)
        .catch(function (err) {
          console.error("flip: set_theme failed", err);
        });
    }

    /* A palette is a whole look that arrives with its own accent hue, so a
       custom accent colour has to let go of the palette first; otherwise the
       two keep repainting the same token and the app ends up half one, half
       the other. */
    function releasePalette() {
      if (!palette) return;
      palette = "";
      applyTheme(theme, "");
      paintThemes();
      invoke("set_palette", { palette: "" })
        .then(render)
        .catch(function (err) {
          console.error("flip: set_palette failed", err);
        });
    }

    appearancePane.appendChild(Board.el("h3", "", "Mode"));

    var modeRow = Board.el("div", "seg theme-modes");
    modeRow.setAttribute("role", "group");
    modeRow.setAttribute("aria-label", "Theme mode");
    var modeButtons = [];
    (window.FlipThemes ? window.FlipThemes.modes : []).forEach(function (mode) {
      var button = Board.el("button", "seg-btn", mode[1]);
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", function () {
        pickTheme(mode[0], palette);
      });
      modeRow.appendChild(button);
      modeButtons.push({ name: mode[0], button: button });
      if (!mode[2]) return;
      button.title = mode[2];
    });
    appearancePane.appendChild(modeRow);
    appearancePane.appendChild(Board.el("h3", "", "Themes"));

    var grid = Board.el("div", "theme-grid theme-grid-custom");
    grid.setAttribute("role", "radiogroup");
    grid.setAttribute("aria-label", "Custom themes");
    var cards = [];

    /* Two palettes stay on show and the rest live behind a small pill, so the
       page stays short without hiding anything away. A palette the user has
       already picked always keeps its card visible, chosen or not. */
    var THEMES_SHOWN = 2;
    var allChoices = window.FlipThemes ? window.FlipThemes.custom : [];
    allChoices.forEach(function (choice, index) {
      var card = Board.el("button", "theme-card");
      card.type = "button";
      card.setAttribute("role", "radio");
      card.setAttribute("data-theme-preview", choice.id);
      card.setAttribute("aria-checked", String(choice.id === palette));
      var preview = themePreview(choice);
      card.appendChild(preview);
      var name = Board.el("span", "theme-name");
      name.appendChild(Board.el("span", "theme-dot"));
      name.appendChild(Board.el("span", "theme-label", choice.name));
      name.appendChild(Board.el("span", "theme-check"));
      card.appendChild(name);
      card.addEventListener("click", function () {
        pickTheme(theme, choice.id);
      });
      grid.appendChild(card);
      cards.push({ name: choice.id, card: card, preview: preview, index: index });
    });

    var moreButton = Board.el("button", "btn small theme-more");
    moreButton.type = "button";
    moreButton.addEventListener("click", function () {
      themesExpanded = !themesExpanded;
      layoutThemeCards();
    });

    function layoutThemeCards() {
      cards.forEach(function (entry) {
        entry.card.hidden =
          entry.index >= THEMES_SHOWN && !themesExpanded && entry.name !== palette;
      });
      moreButton.textContent = themesExpanded
        ? "Show fewer themes"
        : "View more themes";
      if (window.I18n) window.I18n.apply(moreButton);
    }
    layoutThemeCards();

    appearancePane.appendChild(grid);
    appearancePane.appendChild(moreButton);

    /* The base can change while the dialog is open (the computer flips between
       light and dark), and every preview has to follow it. */
    function themeBase() {
      var painted = document.documentElement.getAttribute("data-theme") || "light";
      return painted.indexOf("dark") === 0 ? "dark" : "light";
    }

    function paintThemes() {
      var baseTheme = themeBase();
      modeButtons.forEach(function (entry) {
        var on = entry.name === theme;
        entry.button.classList.toggle("active", on);
        entry.button.setAttribute("aria-pressed", String(on));
      });
      cards.forEach(function (entry) {
        entry.card.setAttribute("aria-checked", String(entry.name === palette));
        entry.preview.setAttribute("data-theme", baseTheme);
      });
    }
    paintThemes();
    window.addEventListener("flip-theme", paintThemes);

    appearancePane.appendChild(Board.el("h3", "", "Accent"));

    /* One slider, no colour buttons: it reaches every accent there is and
       keeps the Appearance page a single short column. */
    var accentRow = Board.el("div", "setting-row column");
    var accentHue = window.FlipColor ? Number(snap.accentHue) || 258 : 258;

    var slider = window.FlipColor
      ? window.FlipColor.hueSlider({
          value: accentHue,
          label: "Custom accent hue",
          accent: true,
          onChange: function (hue) {
            releasePalette();
            accentHue = hue;
            /* Live paint without touching the disk until the drag settles. */
            pendingAccent = hue;
            applyAccent(hue);
          },
          onCommit: function (hue) {
            releasePalette();
            accentHue = hue;
            commitAccent(hue);
          },
        })
      : null;
    if (slider) accentRow.appendChild(slider.element);
    appearancePane.appendChild(accentRow);

    appearancePane.appendChild(
      settingRow(
        "Gradient background",
        switchControl("Gradient background", snap.wash === true, function (on) {
          document.documentElement.setAttribute("data-wash", on ? "on" : "off");
          invoke("set_wash", { enabled: on })
            .then(render)
            .catch(function (err) {
              console.error("flip: set_wash failed", err);
            });
        }),
        "Paints the older accent wash behind the app. Off gives the plain theme backdrop."
      )
    );

    appearancePane.appendChild(
      settingRow(
        "Floating background shapes",
        switchControl(
          "Floating background shapes",
          window.FlipShapes ? window.FlipShapes.isFloat() : false,
          function (on) {
            if (window.FlipShapes) window.FlipShapes.setFloat(on);
          }
        ),
        "Shapes rise up the screen while they spin. Off keeps them spinning in place."
      )
    );

    /* ---- appearance > name ---- */

    /* The name after the greeting. A style is normalised through `nameStyleOf`
       before anything paints or saves it, so a half-edited control can never
       reach the Rust side with a value it would reject. Every save also paints
       the dashboard at once through `previewName`, so the change is visible
       while the command is still in flight. */
    function nameStyleOf(raw) {
      var fn = window.FlipName;
      var style = raw && typeof raw === "object" ? raw : {};
      var fill =
        style.fill === "solid" || style.fill === "gradient" ? style.fill : "default";
      return {
        fill: fill,
        color: fn && fn.isHex(style.color) ? String(style.color).toLowerCase() : "",
        stops: fn ? fn.stopsOf(style) : ["#7c5cff", "#2ec5ce"],
        angle: fn ? fn.angleOf(style) : 90,
        font: fn ? fn.font(style.font).id : "default",
        customFont: fn ? fn.customFamily(style.customFont) : "",
      };
    }

    var nameState = {
      source: snap.nameSource === "custom" ? "custom" : "windows",
      custom: String(snap.customName || ""),
      style: nameStyleOf(snap.nameStyle),
    };
    var nameSection = Board.el("div", "name-section");
    var namePreviewName = null;
    appearancePane.appendChild(Board.el("h3", "", "Name"));
    appearancePane.appendChild(nameSection);

    /* The greeting falls back to the Windows account's name, so the preview
       needs it too. Read once per dialog; nothing is stored. */
    var nameWindows = "";
    invoke("windows_display_name")
      .then(function (value) {
        nameWindows = String(value || "").trim();
        paintNamePreview();
      })
      .catch(function () {});

    function nameShown() {
      if (nameState.source === "custom" && nameState.custom) return nameState.custom;
      return nameWindows;
    }

    function paintNamePreview() {
      if (!namePreviewName || !window.FlipName) return;
      window.FlipName.paint(namePreviewName, nameState.style);
      namePreviewName.textContent = nameShown() || "Your name";
    }

    function previewNameChange() {
      if (window.Dashboard) {
        window.Dashboard.previewName(
          nameState.source,
          nameState.custom,
          JSON.parse(JSON.stringify(nameState.style))
        );
      }
      paintNamePreview();
    }

    function saveNameStyle() {
      previewNameChange();
      invoke("set_name_style", { style: nameState.style })
        .then(render)
        .catch(function (err) {
          console.error("flip: set_name_style failed", err);
        });
    }

    function nameFontLabel(id) {
      var choice = window.FlipName.font(id);
      return window.I18n ? window.I18n.t(choice.label) : choice.label;
    }

    /* A colour square: live while dragged, saved when it settles. */
    function nameSwatch(value, onPick) {
      var input = document.createElement("input");
      input.type = "color";
      input.className = "name-swatch";
      input.value = window.FlipName.isHex(value) ? value : "#7c5cff";
      input.addEventListener("input", function () {
        onPick(input.value.toLowerCase(), false);
      });
      input.addEventListener("change", function () {
        onPick(input.value.toLowerCase(), true);
      });
      return input;
    }

    function buildNameSection() {
      if (!window.FlipName) return;
      nameSection.textContent = "";

      nameSection.appendChild(
        settingRow(
          "Name source",
          segControl(
            "Name source",
            [["windows", "Use Windows name"], ["custom", "Custom name"]],
            nameState.source,
            function (value) {
              nameState.source = value;
              previewNameChange();
              invoke("set_name_source", { source: value })
                .then(render)
                .catch(function (err) {
                  console.error("flip: set_name_source failed", err);
                });
            }
          ),
          "Windows shows the name of the account Flip is running under. Custom uses the name you type."
        )
      );

      var nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.className = "name-input";
      nameInput.maxLength = 24;
      nameInput.value = nameState.custom;
      nameInput.placeholder = "Your name";
      nameInput.setAttribute("aria-label", "Your name");
      nameInput.addEventListener("input", function () {
        nameState.custom = nameInput.value.trim().slice(0, 24);
        previewNameChange();
      });
      nameInput.addEventListener("change", function () {
        nameInput.value = nameState.custom;
        invoke("set_custom_name", { name: nameState.custom })
          .then(render)
          .catch(function (err) {
            console.error("flip: set_custom_name failed", err);
          });
      });
      nameSection.appendChild(
        settingRow(
          "Custom name",
          nameInput,
          "Trimmed, up to 24 characters. Empty falls back to the Windows name."
        )
      );

      nameSection.appendChild(
        settingRow(
          "Name colour",
          segControl(
            "Name colour",
            [["default", "Default"], ["solid", "Solid"], ["gradient", "Gradient"]],
            nameState.style.fill,
            function (value) {
              nameState.style.fill = value;
              buildNameSection();
              saveNameStyle();
            }
          ),
          "Default follows the greeting's own colour."
        )
      );

      if (nameState.style.fill === "solid") {
        var solidRow = Board.el("div", "name-fill");
        solidRow.appendChild(
          nameSwatch(nameState.style.color, function (value, final) {
            nameState.style.color = value;
            previewNameChange();
            if (final) saveNameStyle();
          })
        );
        nameSection.appendChild(solidRow);
      } else if (nameState.style.fill === "gradient") {
        nameSection.appendChild(nameGradientBlock());
      }

      var fontWrap = Board.el("div", "name-font");
      var fontBtn = Board.el("button", "name-font-btn", nameFontLabel(nameState.style.font));
      fontBtn.type = "button";
      fontBtn.setAttribute("aria-haspopup", "listbox");
      fontBtn.setAttribute("aria-expanded", "false");
      var fontMenu = Board.el("div", "name-font-menu");
      fontMenu.setAttribute("role", "listbox");
      fontMenu.setAttribute("aria-label", "Name font options");
      fontMenu.hidden = true;
      window.FlipName.fonts.forEach(function (choice) {
        var item = Board.el("button", "", nameFontLabel(choice.id));
        item.type = "button";
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(choice.id === nameState.style.font));
        item.style.fontFamily = choice.family || "var(--font-ui)";
        item.addEventListener("click", function () {
          closeFontMenu();
          if (nameState.style.font === choice.id) return;
          nameState.style.font = choice.id;
          buildNameSection();
          saveNameStyle();
        });
        fontMenu.appendChild(item);
      });
      function openFontMenu() {
        fontMenu.hidden = false;
        fontBtn.setAttribute("aria-expanded", "true");
        document.addEventListener("pointerdown", onDocPointer, true);
        document.addEventListener("keydown", onDocKey, true);
      }
      function closeFontMenu() {
        if (fontMenu.hidden) return;
        fontMenu.hidden = true;
        fontBtn.setAttribute("aria-expanded", "false");
        document.removeEventListener("pointerdown", onDocPointer, true);
        document.removeEventListener("keydown", onDocKey, true);
      }
      function onDocPointer(event) {
        if (!fontWrap.contains(event.target)) closeFontMenu();
      }
      function onDocKey(event) {
        if (event.key !== "Escape") return;
        closeFontMenu();
        event.stopPropagation();
      }
      fontBtn.addEventListener("click", function () {
        if (fontMenu.hidden) openFontMenu();
        else closeFontMenu();
      });
      fontWrap.appendChild(fontBtn);
      fontWrap.appendChild(fontMenu);
      nameSection.appendChild(
        settingRow(
          "Name font",
          fontWrap,
          "Every option is drawn in its own face. Pixel and Handwriting have no Vietnamese letters, so those letters fall back to the greeting's font."
        )
      );

      if (nameState.style.font === "custom") {
        var customInput = document.createElement("input");
        customInput.type = "text";
        customInput.className = "name-input";
        customInput.value = nameState.style.customFont;
        customInput.placeholder = "e.g. Bahnschrift";
        customInput.setAttribute("aria-label", "Installed font name");
        customInput.addEventListener("change", function () {
          nameState.style.customFont = window.FlipName.customFamily(customInput.value);
          customInput.value = nameState.style.customFont;
          saveNameStyle();
        });
        nameSection.appendChild(
          settingRow(
            "Installed font name",
            customInput,
            "Type the exact name of a font installed on this computer. A missing font falls back to the greeting's own."
          )
        );
      }

      var previewBox = Board.el("div", "name-preview");
      previewBox.appendChild(Board.el("div", "name-preview-label", "Live preview"));
      var previewLine = Board.el("div", "name-preview-line");
      namePreviewName = Board.el("span", "name-preview-name");
      previewLine.appendChild(namePreviewName);
      previewBox.appendChild(previewLine);
      nameSection.appendChild(previewBox);

      var resetButton = Board.el("button", "name-reset btn small", "Reset to default");
      resetButton.type = "button";
      resetButton.addEventListener("click", function () {
        nameState = { source: "windows", custom: "", style: nameStyleOf(null) };
        buildNameSection();
        previewNameChange();
        invoke("set_name_source", { source: "windows" }).catch(function () {});
        invoke("set_custom_name", { name: "" }).catch(function () {});
        saveNameStyle();
      });
      nameSection.appendChild(resetButton);

      paintNamePreview();
    }

    function nameGradientBlock() {
      var box = Board.el("div", "name-grad");

      nameState.style.stops.forEach(function (stop, index) {
        var row = Board.el("div", "name-grad-row");
        row.appendChild(Board.el("span", "", "Gradient stop"));
        row.appendChild(
          nameSwatch(stop, function (value, final) {
            nameState.style.stops[index] = value;
            previewNameChange();
            if (final) saveNameStyle();
          })
        );
        box.appendChild(row);
      });

      var toggle = Board.el(
        "button",
        "name-reset btn small",
        nameState.style.stops.length > 2 ? "Remove the third stop" : "Add a third stop"
      );
      toggle.type = "button";
      toggle.addEventListener("click", function () {
        if (nameState.style.stops.length > 2) {
          nameState.style.stops = nameState.style.stops.slice(0, 2);
        } else {
          nameState.style.stops = nameState.style.stops
            .slice(0, 2)
            .concat([nameState.style.stops[1]]);
        }
        buildNameSection();
        saveNameStyle();
      });
      box.appendChild(toggle);

      var angleRow = Board.el("div", "name-grad-row");
      angleRow.appendChild(Board.el("span", "", "Angle"));
      var angle = document.createElement("input");
      angle.type = "range";
      angle.min = "0";
      angle.max = "359";
      angle.step = "1";
      angle.value = String(nameState.style.angle);
      angle.setAttribute("aria-label", "Gradient angle");
      var angleValue = Board.el("span", "name-angle-value", nameState.style.angle + "°");
      angle.addEventListener("input", function () {
        nameState.style.angle = Number(angle.value) || 0;
        angleValue.textContent = angle.value + "°";
        previewNameChange();
      });
      angle.addEventListener("change", function () {
        saveNameStyle();
      });
      angleRow.appendChild(angle);
      angleRow.appendChild(angleValue);
      box.appendChild(angleRow);

      box.appendChild(Board.el("div", "sub", "Presets"));
      var presets = Board.el("div", "name-presets");
      window.FlipName.presets.forEach(function (preset) {
        var button = Board.el("button", "name-preset");
        button.type = "button";
        button.title = preset.name;
        button.setAttribute("aria-label", preset.name);
        button.style.background = window.FlipName.gradient({
          fill: "gradient",
          stops: preset.stops,
          angle: preset.angle,
        });
        button.addEventListener("click", function () {
          nameState.style.stops = preset.stops.slice();
          nameState.style.angle = preset.angle;
          buildNameSection();
          saveNameStyle();
        });
        presets.appendChild(button);
      });
      box.appendChild(presets);

      return box;
    }

    buildNameSection();

    /* ---- sounds ---- */

    soundsPane.appendChild(Board.el("h3", "", "Volume"));

    var volumeRow = Board.el("div", "setting-row column");
    var volumeHead = Board.el("div", "setting-row");
    var volumeText = Board.el("div", "setting-text");
    volumeText.appendChild(Board.el("div", "setting-title", "Master volume"));
    volumeText.appendChild(
      Board.el("p", "sub", "Every interface sound plays at this level.")
    );
    volumeHead.appendChild(volumeText);
    var volumeValue = Board.el("span", "volume-value", Math.round(soundVolume) + "%");
    volumeHead.appendChild(volumeValue);
    volumeRow.appendChild(volumeHead);

    var volumeInput = document.createElement("input");
    volumeInput.type = "range";
    volumeInput.className = "volume-range";
    volumeInput.min = "0";
    volumeInput.max = "100";
    volumeInput.step = "5";
    volumeInput.value = String(Math.round(soundVolume));
    volumeInput.setAttribute("aria-label", "Master volume");

    function paintVolume() {
      var pct = Math.round(Number(volumeInput.value));
      volumeValue.textContent = pct + "%";
      volumeInput.style.setProperty("--vol", pct + "%");
      volumeInput.setAttribute("aria-valuetext", pct + "%");
    }
    paintVolume();

    /* The drag is heard at once; only the released value reaches the disk. */
    volumeInput.addEventListener("input", function () {
      soundVolume = Number(volumeInput.value) || 0;
      paintVolume();
      applyVolume();
    });
    volumeInput.addEventListener("change", function () {
      invoke("set_sound_volume", { volume: Math.round(Number(volumeInput.value)) })
        .then(render)
        .catch(function (err) {
          console.error("flip: set_sound_volume failed", err);
        });
    });
    volumeRow.appendChild(volumeInput);
    soundsPane.appendChild(volumeRow);

    soundsPane.appendChild(
      settingRow(
        "Sound effects",
        switchControl("Sound effects", snap.sound !== false, function (on) {
          paintSoundsEnabled(on);
          soundOn = on;
          invoke("set_sound", { enabled: on })
            .then(render)
            .catch(function (err) {
              console.error("flip: set_sound failed", err);
            });
        }),
        "The master switch for every sound below."
      )
    );

    var belowMaster = Board.el("div", "sounds-below");

    var cueHead = Board.el("div", "cue-head");
    cueHead.appendChild(Board.el("h3", "", "Effects"));
    var cueActions = Board.el("div", "cue-actions");
    var selectAll = Board.el("button", "btn small", "Select all");
    var deselectAll = Board.el("button", "btn small", "Deselect all");
    selectAll.type = "button";
    deselectAll.type = "button";
    cueActions.appendChild(selectAll);
    cueActions.appendChild(deselectAll);
    cueHead.appendChild(cueActions);
    belowMaster.appendChild(cueHead);

    var cueGrid = Board.el("div", "cue-grid");
    var cueSwitches = [];
    CUES.forEach(function (entry) {
      var cueName = entry[0];
      var row = Board.el("div", "cue-row");
      row.appendChild(Board.el("span", "cue-name", entry[1]));
      var controls = Board.el("div", "cue-controls");
      /* The switch only says whether a cue fires on its own; hearing one should
         not depend on that, so the triangle plays it either way. */
      var preview = Board.el("button", "cue-preview");
      preview.type = "button";
      preview.setAttribute("aria-label", "Preview sound");
      preview.title = "Preview sound";
      preview.innerHTML =
        '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.4 1.8 10 6l-6.6 4.2z"/></svg>';
      preview.addEventListener("click", function () {
        ensureAudio();
        playSound(cueName, true);
      });
      controls.appendChild(preview);
      var button = switchControl(entry[1], !soundMuted[cueName], function (on) {
        if (on) delete soundMuted[cueName];
        else soundMuted[cueName] = true;
        /* Turning one back on plays it, so the choice can be heard. */
        if (on) {
          ensureAudio();
          playSound(cueName);
        }
        invoke("set_sound_cue", { name: cueName, enabled: on })
          .then(render)
          .catch(function (err) {
            console.error("flip: set_sound_cue failed", err);
          });
      });
      controls.appendChild(button);
      row.appendChild(controls);
      cueGrid.appendChild(row);
      cueSwitches.push({ name: cueName, button: button, preview: preview });
    });
    belowMaster.appendChild(cueGrid);
    soundsPane.appendChild(belowMaster);

    function setEveryCue(enabled) {
      cueSwitches.forEach(function (entry) {
        entry.button.setAttribute("aria-checked", String(enabled));
        if (enabled) delete soundMuted[entry.name];
        else soundMuted[entry.name] = true;
      });
      invoke("set_all_sound_cues", { enabled: enabled })
        .then(render)
        .catch(function (err) {
          console.error("flip: set_all_sound_cues failed", err);
        });
    }
    selectAll.addEventListener("click", function () {
      setEveryCue(true);
    });
    deselectAll.addEventListener("click", function () {
      setEveryCue(false);
    });

    /* With the master switch off the cue list is inert and visibly greyed. */
    function paintSoundsEnabled(on) {
      belowMaster.classList.toggle("is-off", !on);
      belowMaster.setAttribute("aria-disabled", String(!on));
      selectAll.disabled = !on;
      deselectAll.disabled = !on;
      cueSwitches.forEach(function (entry) {
        entry.button.disabled = !on;
        entry.preview.disabled = !on;
      });
    }
    paintSoundsEnabled(snap.sound !== false);

    /* ---- general ---- */

    /* Language sits alone at the top; everything else belongs to a group. */

    generalPane.appendChild(
      settingRow(
        "Language",
        segControl(
          "Language",
          [["en", "English"], ["vi", "Tiếng Việt"]],
          currentLang,
          function (value) {
            if (value === currentLang) return;
            /* The dialog will not be closed in the usual way, so an accent that
               is still only a preview is saved before the page reloads. */
            commitAccent();
            var overlay = languageOverlay();
            try {
              /* The page is about to rebuild itself, so the dialog is asked for
                 again on the other side of the reload. */
              window.sessionStorage.setItem(LANG_REOPEN_KEY, "general");
              window.sessionStorage.setItem(QUIET_BOOT_KEY, "1");
            } catch (_) {
              /* private mode: the language still changes, the dialog just closes */
            }
            invoke("set_language", { language: value })
              .then(function () {
                window.location.reload();
              })
              .catch(function (err) {
                console.error("flip: set_language failed", err);
                try {
                  window.sessionStorage.removeItem(LANG_REOPEN_KEY);
                  window.sessionStorage.removeItem(QUIET_BOOT_KEY);
                } catch (_) {
                  /* nothing to clean up */
                }
                if (overlay && overlay.parentNode) {
                  overlay.parentNode.removeChild(overlay);
                }
              });
          }
        )
      )
    );

    generalPane.appendChild(Board.el("h3", "", "Clock & calendar"));

    generalPane.appendChild(
      settingRow(
        "Clock",
        segControl(
          "Clock format",
          [[false, "24-hour"], [true, "12-hour"]],
          isTwelve,
          function (value) {
            invoke("set_hour_format", { use12h: value })
              .then(render)
              .catch(function (err) {
                console.error("flip: set_hour_format failed", err);
              });
          }
        )
      )
    );

    generalPane.appendChild(
      settingRow(
        "Default schedule view",
        segControl(
          "Default schedule view",
          [["timetable", "Timetable"], ["calendar", "Calendar"]],
          window.Timetable && window.Timetable.defaultMode
            ? window.Timetable.defaultMode()
            : "timetable",
          function (value) {
            /* The setting is what the tab opens with from now on; it also
               moves the screen now, so the choice is visible at once. */
            if (window.Timetable && window.Timetable.setDefaultMode) {
              window.Timetable.setDefaultMode(value);
            }
            window.Timetable.setMode(value);
          }
        ),
        "What the Timetable tab opens with: the week grid or the month calendar."
      )
    );

    generalPane.appendChild(
      settingRow(
        "Calendar entry",
        segControl(
          "Calendar entry",
          [["tab", "Calendar tab"], ["title", "Click title"]],
          calendarEntry(),
          function (value) {
            try {
              window.localStorage.setItem("flip.calendarEntry", value);
            } catch (_) {
              /* private window: the choice lasts for this session */
            }
            paintCalendarEntry();
          }
        ),
        "Open the calendar with a Calendar tab, or by clicking the Timetable title. The other way is switched off."
      )
    );

    generalPane.appendChild(
      settingRow(
        "Snap to",
        segControl(
          "Snap to",
          [["1", "1 min"], ["5", "5 min"], ["10", "10 min"], ["15", "15 min"]],
          calendarSnapChoice(),
          function (value) {
            try {
              window.localStorage.setItem("flip.calendarSnap", value);
            } catch (_) {
              /* private window: the choice lasts for this session */
            }
          }
        ),
        "The step dragging and resizing snap to in the Calendar. Hold Alt while dragging to place a block at the exact minute."
      )
    );

    generalPane.appendChild(Board.el("h3", "", "Motion & effects"));

    generalPane.appendChild(
      settingRow(
        "Streak effects",
        segControl(
          "Streak effects",
          [["full", "Full"], ["notification", "Notification"], ["none", "None"]],
          streakChoice,
          function (value) {
            streakChoice = value;
            invoke("set_streak_effects", { mode: value })
              .then(render)
              .catch(function (err) {
                console.error("flip: set_streak_effects failed", err);
              });
          }
        ),
        "What plays when your study streak grows."
      )
    );

    generalPane.appendChild(
      settingRow(
        "Animations",
        segControl(
          "Animations",
          [
            ["extra", "Extra"],
            ["normal", "Normal"],
            ["fast", "Fast"],
            ["snappy", "Snappy"],
          ],
          motion,
          function (value) {
            invoke("set_motion", { motion: value })
              .then(render)
              .catch(function (err) {
                console.error("flip: set_motion failed", err);
              });
          }
        )
      )
    );

    generalPane.appendChild(
      settingRow(
        "Startup animation",
        switchControl("Startup animation", snap.startupAnim !== false, function (on) {
          try {
            window.localStorage.setItem("flip.startupAnim", on ? "on" : "off");
          } catch (_) {
            /* the backend keeps the choice even if storage refuses it */
          }
          invoke("set_startup_anim", { enabled: on })
            .then(render)
            .catch(function (err) {
              console.error("flip: set_startup_anim failed", err);
            });
        }),
        "Plays the opening animation when Flip starts."
      )
    );

    /* The floating clock is a desktop idea: a phone has nothing to float
       above. Rust owns the second window; this switch only asks for it. */
    if (!ANDROID) {
      generalPane.appendChild(Board.el("h3", "", "Desktop"));
      generalPane.appendChild(
        settingRow(
          "Overlay clock",
          switchControl("Overlay clock", snap.overlay === true, function (on) {
            invoke("set_overlay", { on: on })
              .then(render)
              .catch(function (err) {
                console.error("flip: set_overlay failed", err);
              });
          }),
          "A small always-on-top clock you can drag anywhere and see over other apps. Hover it to change its opacity."
        )
      );
    }

    /* ---- what this build sends, and what it never sends ---- */

    privacyPane.appendChild(
      settingRow(
        "Discord Rich Presence",
        switchControl("Discord Rich Presence", snap.discord !== false, function (on) {
          invoke("set_discord", { enabled: on })
            .then(render)
            .catch(function (err) {
              console.error("flip: set_discord failed", err);
            });
        }),
        "Shows Flip is open, and whether a timer is running. Never your tasks, subjects or study time."
      )
    );

    var telemetryRow = Board.el("div", "setting-row column");
    var telemetryHead = Board.el("div", "setting-row");
    var telemetryLabel = Board.el("div", "setting-text");
    telemetryLabel.appendChild(Board.el("div", "setting-title", "Share anonymous usage"));
    telemetryLabel.appendChild(
      Board.el("div", "sub", "Off unless you turn it on. One ping a day, and nothing personal.")
    );
    telemetryHead.appendChild(telemetryLabel);
    telemetryHead.appendChild(
      switchControl("Share anonymous usage", snap.telemetry === true, function (on) {
        invoke("set_telemetry", { enabled: on })
          .then(function (next) {
            render(next);
            if (on && window.FlipTelemetry) window.FlipTelemetry.pingNow();
          })
          .catch(function (err) {
            console.error("flip: set_telemetry failed", err);
          });
      })
    );
    telemetryRow.appendChild(telemetryHead);

    var telemetryDetail = Board.el("div", "setting-detail");
    telemetryDetail.appendChild(
      Board.el("div", "", "Sends: a random install id made on this computer, the app version, your interface language, and the date.")
    );
    telemetryDetail.appendChild(
      Board.el("div", "", "Never sends: tasks, subjects, timetable, notes, timers, settings, file names, your name, or anything that identifies your PC.")
    );
    telemetryDetail.appendChild(
      Board.el("div", "", "Your IP address is not stored, and nothing is linked to an account.")
    );
    telemetryRow.appendChild(telemetryDetail);
    privacyPane.appendChild(telemetryRow);

    /* ---- this copy ---- */

    var updateBox = Board.el("div", "setting-row column");
    var updateText = Board.el("div", "setting-text");
    updateText.appendChild(Board.el("div", "setting-title", "Updates"));
    updateBox.appendChild(updateText);
    if (window.FlipUpdate) window.FlipUpdate.mount(updateBox);
    aboutPane.appendChild(updateBox);

    var tourRow = Board.el("div", "setting-row");
    var tourText = Board.el("div", "setting-text");
    tourText.appendChild(Board.el("div", "setting-title", "Guided tour"));
    tourRow.appendChild(tourText);
    var tourButton = Board.el("button", "btn small primary", "Take the tour");
    tourButton.type = "button";
    tourButton.addEventListener("click", function () {
      Board.closeModal();
      if (window.FlipTour) window.FlipTour.start();
    });
    tourRow.appendChild(tourButton);
    aboutPane.appendChild(tourRow);

    /* ---- dev (developer mode) ---- */

    if (panes.dev) {
      var devPane = panes.dev;

      function devSection(title) {
        var head = Board.el("div", "setting-title dev-heading", title);
        devPane.appendChild(head);
        return head;
      }

      function devButton(label, onClick) {
        var button = Board.el("button", "btn small", label);
        button.type = "button";
        button.addEventListener("click", onClick);
        return button;
      }

      function devGrid(buttons) {
        var grid = Board.el("div", "dev-grid");
        buttons.forEach(function (button) {
          grid.appendChild(button);
        });
        devPane.appendChild(grid);
        return grid;
      }

      /* Live copy of everything a bug report might ask for. The version
         arrives from Rust, so it fills in when it does. */
      devSection("App");
      var devInfo = Board.el("div", "dev-info");
      devInfo.textContent = "Version …";
      devPane.appendChild(devInfo);
      invoke("app_version")
        .then(function (version) {
          devInfo.textContent = [
            "Version " + version,
            "Language " + currentLang,
            "Theme " + theme + (palette ? " / " + palette : ""),
            "Motion " + motion,
            "Viewport " + window.innerWidth + "×" + window.innerHeight + " @" + window.devicePixelRatio,
            "Onboarded " + String(snap.onboarded !== false),
          ].join("\n");
        })
        .catch(function (err) {
          devInfo.textContent = "Version unknown: " + String((err && err.message) || err);
        });

      /* The flows a tester would otherwise trigger by hand. */
      devSection("Flows");
      devGrid([
        devButton("Take the tour", function () {
          Board.closeModal();
          if (window.FlipTour) window.FlipTour.start();
        }),
        devButton("Streak cutscene", function () {
          window.FlipDev.streakCue(7);
        }),
        devButton("Show a toast", function () {
          Board.toast("A toast from developer mode");
        }),
      ]);

      /* Every look in one click each, no hunting through Appearance. */
      devSection("Themes");
      var themeButtons = [
        devButton("Light", function () {
          pickTheme("light", "");
        }),
        devButton("Dark", function () {
          pickTheme("dark", "");
        }),
      ];
      if (window.FlipThemes) {
        window.FlipThemes.custom.forEach(function (entry) {
          themeButtons.push(
            devButton(entry.name, function () {
              pickTheme(entry.base, entry.id);
            })
          );
        });
      }
      devGrid(themeButtons);

      /* One button per recording, played as an audition so it sounds even
         when the cue itself is switched off. */
      devSection("Sounds");
      var soundButtons = Object.keys(SOUND_FILES).map(function (name) {
        return devButton(name, function () {
          window.FlipSound.play(name, true);
        });
      });
      devGrid(soundButtons);

      /* State surgery: the two things that normally need a fresh install. */
      devSection("State");
      devGrid([
        devButton("Replay onboarding", function () {
          invoke("set_onboarded", { done: false })
            .then(function () {
              Board.closeModal();
              if (window.FlipTour) window.FlipTour.start();
            })
            .catch(function (err) {
              console.error("flip: set_onboarded failed", err);
            });
        }),
        devButton("Dump snapshot", function () {
          invoke("get_snapshot")
            .then(function (dump) {
              console.log("flip: snapshot", dump);
              /* Console only: a clipboard write pops a WebView2 permission
                 dialog, which is a poor look for a hidden dev pane. */
              Board.toast("Snapshot in the console");
            })
            .catch(function (err) {
              Board.toast("Could not read the snapshot");
              console.error("flip: get_snapshot failed", err);
            });
        }),
      ]);

      /* Diagnostics. The FPS badge lives outside the app root, so renders
         never knock it off. */
      devSection("Diagnostics");
      var fpsButton = devButton("", function () {
        var on = !window.FlipDev.fpsRunning();
        window.FlipDev.fps(on);
        fpsButton.textContent = on ? "Hide FPS" : "Show FPS";
      });
      fpsButton.textContent = window.FlipDev.fpsRunning() ? "Hide FPS" : "Show FPS";
      devGrid([fpsButton]);

      /* The way back out, for anyone who lost count of their clicks. */
      devGrid([
        devButton("Turn off developer mode", function () {
          setDevMode(false);
          window.FlipDev.fps(false);
          Board.toast("Developer mode off");
          Board.closeModal();
          openSettings("about");
        }),
      ]);
    }

    /* ---- data ---- */

    if (window.FlipData) {
      dataPane.appendChild(window.FlipData.section());
    } else {
      dataPane.appendChild(Board.el("p", "sub", "Backups are unavailable in this build."));
    }

    function commitAccent(hue) {
      var value = typeof hue === "number" ? hue : accentHue;
      if (pendingAccent === null && typeof hue !== "number") return;
      pendingAccent = null;
      invoke("set_accent_hue", { hue: value })
        .then(render)
        .catch(function (err) {
          console.error("flip: set_accent_hue failed", err);
        });
    }

    body.appendChild(nav);
    Object.keys(panes).forEach(function (name) {
      body.appendChild(panes[name]);
    });

    Board.modal({
      title: "Settings",
      body: body,
      saveLabel: "Done",
      hideCancel: true,
      /* Settings has one way out, the Done button, so that button speaks the
         dismissal the corner × used to. */
      hideClose: true,
      saveCue: "dialog-dismiss",
      className: "modal-settings",
      silent: silent === true,
      onSave: function () {
        commitAccent();
      },
      onClose: function () {
        window.removeEventListener("flip-theme", paintThemes);
        if (pendingAccent !== null) commitAccent(pendingAccent);
      },
    });

    /* Place the highlight once, before transitions exist, so the dialog opens
       with the pill already sitting on Appearance. */
    movePill();
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        nav.classList.add("pill-ready");
      });
    });

    /* The dialog is built at the top; nothing here may scroll it. The tabs are
       deliberately not focused: the dialog already hands focus to its first
       field, and a second, programmatic focus drew a second ring around the
       active tab. */
    Object.keys(panes).forEach(function (name) {
      panes[name].scrollTop = 0;
    });
  }

  /* ---------------------------------------------------------------- wi-fi sync */

  /* Pairing is a three-step handshake, in the shape of a phone-linking app:
     the Wi-Fi rule first, then the six digits, then a short animation while the
     two devices actually talk. A device address is never shown, only its code. */
  function openSync() {
    var t = window.I18n ? window.I18n.t : function (s) { return s; };
    var closed = false;
    var timers = [];
    var running = false;
    var autoTimer = 0;
    var lastCode = "";
    var stage = "verify";

    function wait(ms) {
      return new Promise(function (resolve) {
        timers.push(setTimeout(resolve, ms));
      });
    }

    function errText(err) {
      return String(err && err.message ? err.message : err);
    }

    var body = Board.el("div", "sync-sheet");
    body.dataset.dir = "fwd";

    var rail = Board.el("div", "sync-rail");
    var railSegs = [];
    for (var r = 0; r < 3; r++) {
      var seg = Board.el("span", "sync-rail-seg");
      seg.setAttribute("aria-hidden", "true");
      rail.appendChild(seg);
      railSegs.push(seg);
    }
    body.appendChild(rail);

    var steps = [];
    function addStep() {
      var section = Board.el("section", "sync-step");
      body.appendChild(section);
      steps.push(section);
      return section;
    }

    /* ---- step 1: who is sending ---- */

    /* The first screen is the choice itself. It used to open on this device's
       code with a "I have the other code" button underneath, which never said
       which device was sending and which was receiving. */
    var stepOne = addStep();
    stepOne.appendChild(
      Board.el(
        "p",
        "sync-notice",
        "Make sure both devices are connected to the same network."
      )
    );

    function choiceButton(label, sub, onPick, primary) {
      var button = Board.el("button", "btn sync-choice-btn" + (primary ? " primary" : ""));
      button.type = "button";
      button.appendChild(Board.el("span", "sync-choice-label", label));
      button.appendChild(Board.el("span", "sync-choice-sub", sub));
      button.addEventListener("click", onPick);
      return button;
    }

    var choiceRow = Board.el("div", "sync-choice");
    var sendButton = choiceButton("Send", "Show this device's code", function () {
      goStep(2);
    }, true);
    var receiveButton = choiceButton("Receive", "Enter the other device's code", function () {
      goStep(3, false, true);
    }, false);
    choiceRow.appendChild(sendButton);
    choiceRow.appendChild(receiveButton);
    stepOne.appendChild(choiceRow);

    /* ---- step 2: this device sends its code ---- */

    var stepTwo = addStep();
    stepTwo.appendChild(Board.el("h3", "sync-title", "Your code"));
    stepTwo.appendChild(
      Board.el("p", "sub sync-lede", "Type this code on the other device.")
    );

    var codeBlock = Board.el("div", "sync-code-block");
    var codeValue = Board.el("strong", "sync-code-value", "———");
    codeBlock.appendChild(codeValue);
    stepTwo.appendChild(codeBlock);

    /* The other device pulls the data, so this side waits, then says what
       happened as soon as a sync lands. */
    var sendLine = Board.el("div", "sync-line busy");
    sendLine.appendChild(Board.el("span", "sync-dot"));
    var sendLineText = Board.el("span", "sync-line-text", "Waiting for your other device…");
    sendLine.appendChild(sendLineText);
    stepTwo.appendChild(sendLine);

    var sendActions = Board.el("div", "sync-actions");
    var sendBack = Board.el("button", "btn small", "Back");
    sendBack.type = "button";
    sendActions.appendChild(sendBack);
    stepTwo.appendChild(sendActions);

    /* ---- step 3: this device receives, with the six digits ---- */

    var stepReceive = addStep();
    stepReceive.appendChild(Board.el("h3", "sync-title", "Enter their code"));
    stepReceive.appendChild(
      Board.el("p", "sub sync-lede", "Type the six digits shown on your other device.")
    );

    var otp = Board.el("div", "sync-otp");
    otp.setAttribute("role", "group");
    otp.setAttribute("aria-label", t("Pairing code"));
    var cells = [];
    for (var c = 0; c < 6; c++) {
      var cell = document.createElement("input");
      cell.type = "text";
      cell.className = "sync-otp-cell";
      cell.inputMode = "numeric";
      cell.maxLength = 1;
      cell.autocomplete = "one-time-code";
      cell.spellcheck = false;
      cells.push(cell);
      otp.appendChild(cell);
    }
    stepReceive.appendChild(otp);

    var line = Board.el("div", "sync-line");
    line.hidden = true;
    line.appendChild(Board.el("span", "sync-dot"));
    var lineText = Board.el("span", "sync-line-text", "");
    line.appendChild(lineText);
    stepReceive.appendChild(line);

    var actions = Board.el("div", "sync-actions");
    var backButton = Board.el("button", "btn small", "Back");
    backButton.type = "button";
    var goButton = Board.el("button", "btn primary", "Connect");
    goButton.type = "button";
    actions.appendChild(backButton);
    actions.appendChild(goButton);
    stepReceive.appendChild(actions);

    /* ---- step 4: verify, then copy ---- */

    var stepResult = addStep();
    var stageBox = Board.el("div", "sync-stage");
    stageBox.setAttribute("aria-hidden", "true");
    var spinner = Board.el("span", "sync-ring");
    var check = Board.el("div", "sync-check");
    check.innerHTML =
      '<svg viewBox="0 0 48 48"><circle class="sync-check-ring" cx="24" cy="24" r="21"/>' +
      '<path class="sync-check-mark" d="M15 25.2l6.4 6.4L33.6 18.8"/></svg>';
    var fail = Board.el("div", "sync-fail");
    fail.innerHTML =
      '<svg viewBox="0 0 48 48"><circle class="sync-check-ring" cx="24" cy="24" r="21"/>' +
      '<path class="sync-check-mark" d="M18 18l12 12M30 18L18 30"/></svg>';
    stageBox.appendChild(spinner);
    stageBox.appendChild(check);
    stageBox.appendChild(fail);
    stepResult.appendChild(stageBox);

    var stageTitle = Board.el("h3", "sync-title", "Verifying code");
    var stageText = Board.el("p", "sub sync-lede", "Talking to your other device…");
    stepResult.appendChild(stageTitle);
    stepResult.appendChild(stageText);

    var progress = Board.el("div", "sync-progress");
    var progressFill = Board.el("span", "sync-progress-fill");
    progress.appendChild(progressFill);
    stepResult.appendChild(progress);

    var retryButton = Board.el("button", "btn small sync-retry", "Try again");
    retryButton.type = "button";
    stepResult.appendChild(retryButton);

    var autoRow = Board.el("div", "setting-row sync-auto");
    var autoText = Board.el("div", "setting-text");
    autoText.appendChild(Board.el("div", "setting-title", "Sync automatically"));
    autoText.appendChild(
      Board.el("div", "sub", "Checks every few seconds while both apps are open.")
    );
    autoRow.appendChild(autoText);
    var autoSwitch = switchControl("Sync automatically", true, function (on) {
      if (!lastCode) return;
      invoke("set_pair_code", { code: lastCode, auto: on })
        .then(paint)
        .catch(function (err) {
          console.error("flip: set_pair_code failed", err);
        });
    });
    autoRow.appendChild(autoSwitch);
    stepResult.appendChild(autoRow);

    var current = 1;

    function goStep(n, silent, fresh) {
      if (closed) return;
      /* Choosing Receive always starts from empty boxes: the code from the last
         pairing is last time's code, and a pre-filled row made it look as if
         something had already been typed. */
      if (n === 3 && fresh) fillOtp("");
      body.dataset.dir = n < current ? "back" : "fwd";
      current = n;
      steps.forEach(function (section, index) {
        section.classList.toggle("is-active", index + 1 === n);
      });
      /* Three marks for four screens: choosing a side, the code screen, then
         the copy itself. Send and Receive are the same middle beat. */
      var railAt = n <= 1 ? 1 : n === 4 ? 3 : 2;
      railSegs.forEach(function (seg, index) {
        seg.classList.toggle("is-on", index + 1 <= railAt);
        seg.classList.toggle("is-now", index + 1 === railAt);
      });
      if (!silent) playSound("sync-tick");
      if (n === 3) {
        timers.push(
          setTimeout(function () {
            if (closed) return;
            var target = cells[5];
            for (var i = 0; i < cells.length; i++) {
              if (!cells[i].value) {
                target = cells[i];
                break;
              }
            }
            target.focus({ preventScroll: true });
          }, 90)
        );
      }
    }

    function setStage(name, title, text) {
      stage = name;
      stepResult.classList.remove("is-verify", "is-connected", "is-sync", "is-done", "is-error");
      stepResult.classList.add("is-" + name);
      stageTitle.textContent = title;
      stageText.textContent = text;
    }

    function setLine(kind, message) {
      line.classList.remove("busy", "ok", "error");
      if (kind) line.classList.add(kind);
      lineText.textContent = message || "";
      line.hidden = !message;
    }

    function cellValue() {
      var digits = "";
      for (var i = 0; i < cells.length; i++) digits += cells[i].value.replace(/\D/g, "");
      return digits;
    }

    function fillOtp(code) {
      var digits = String(code || "").replace(/\D/g, "").slice(0, 6);
      for (var i = 0; i < cells.length; i++) {
        cells[i].value = digits.charAt(i) || "";
        cells[i].classList.toggle("is-filled", Boolean(cells[i].value));
      }
    }

    function paint(info) {
      if (!info) return info;
      var digits = String(info.code || "");
      codeValue.textContent = digits.replace(/^(\d{3})(\d{3})$/, "$1 $2") || "———";
      if (info.peerCode) lastCode = String(info.peerCode);
      if (typeof info.auto === "boolean") {
        autoSwitch.setAttribute("aria-checked", String(info.auto));
      }
      return info;
    }

    /* The sync status event can land right after the sheet has already said it
       is done, and the sheet speaks once for that moment. */
    var lastDoneAt = 0;

    function speakDone() {
      var now = window.performance.now();
      if (now - lastDoneAt < 1200) return;
      lastDoneAt = now;
      playSound("sync-done");
    }

    function finish(result) {
      var changed = Boolean(result && result.changed);
      progressFill.style.width = "100%";
      setStage("done", t("All set"), syncLabel(result));
      if (changed) speakDone();
      else playSound("sync-linked");
      if (changed) {
        window.Board.load().catch(function () {});
      }
    }

    function start() {
      var code = cellValue();
      if (code.length !== 6) {
        setLine("error", t("Type all six digits."));
        playSound("sync-fail");
        return;
      }
      if (running || closed) return;
      running = true;
      clearTimeout(autoTimer);
      lastCode = code;
      setLine("", "");
      goButton.disabled = true;
      goStep(4);
      setStage("verify", t("Verifying code"), t("Talking to your other device…"));
      progressFill.style.width = "0%";
      playSound("sync-start");

      var result = null;
      var work = invoke("set_pair_code", { code: code, auto: null }).then(function (info) {
        paint(info);
        /* sync_start brings the inbound listeners up on demand, so the
           Windows firewall question is asked here and only here. */
        return invoke("sync_start");
      });

      /* The two devices really are quick; the pauses are what makes the steps
         readable instead of a flicker. */
      Promise.all([work, wait(900)])
        .then(function (out) {
          if (closed) return;
          result = out[0] || {};
          setStage("connected", t("Connected"), result.name || t("Your other device"));
          playSound("sync-linked");
          return wait(620).then(function () {
            if (closed) return;
            setStage("sync", t("Syncing"), t("Moving your timetable and tasks…"));
            progressFill.style.width = "6%";
            requestAnimationFrame(function () {
              progressFill.style.width = "88%";
            });
            return wait(820);
          });
        })
        .then(function () {
          if (closed) return;
          finish(result || {});
        })
        .catch(function (err) {
          if (closed) return;
          setStage("error", t("Couldn't connect"), t(errText(err)));
          progressFill.style.width = "0%";
          playSound("sync-fail");
        })
        .then(function () {
          running = false;
          goButton.disabled = false;
        });
    }

    /* ---- wiring ---- */

    sendBack.addEventListener("click", function () {
      goStep(1);
    });
    backButton.addEventListener("click", function () {
      goStep(1);
    });
    goButton.addEventListener("click", start);
    retryButton.addEventListener("click", function () {
      setLine("", "");
      progressFill.style.width = "0%";
      goStep(3);
    });

    cells.forEach(function (cell, index) {
      cell.addEventListener("input", function () {
        var digits = cell.value.replace(/\D/g, "");
        cell.value = digits.slice(-1);
        cell.classList.toggle("is-filled", Boolean(cell.value));
        if (!cell.value) return;
        if (index < 5) cells[index + 1].focus();
        if (cellValue().length === 6) {
          clearTimeout(autoTimer);
          autoTimer = setTimeout(start, 260);
        }
      });
      cell.addEventListener("keydown", function (event) {
        /* Correcting a digit must cancel the auto-start the last one queued. */
        if (event.key === "Backspace") clearTimeout(autoTimer);
        if (event.key === "Backspace" && !cell.value && index > 0) {
          event.preventDefault();
          cells[index - 1].value = "";
          cells[index - 1].classList.remove("is-filled");
          cells[index - 1].focus();
        } else if (event.key === "ArrowLeft" && index > 0) {
          event.preventDefault();
          cells[index - 1].focus();
        } else if (event.key === "ArrowRight" && index < 5) {
          event.preventDefault();
          cells[index + 1].focus();
        } else if (event.key === "Enter") {
          event.preventDefault();
          start();
        }
      });
      cell.addEventListener("focus", function () {
        cell.select();
      });
    });

    otp.addEventListener("paste", function (event) {
      var clip = event.clipboardData || window.clipboardData;
      var digits = String((clip && clip.getData("text")) || "")
        .replace(/\D/g, "")
        .slice(0, 6);
      if (!digits) return;
      event.preventDefault();
      fillOtp(digits);
      if (digits.length === 6) start();
    });

    syncSheet = {
      show: function (result) {
        /* A background sync only speaks up when it actually moved something. */
        if (!result || !result.changed) return;
        window.Board.load().catch(function () {});
        var spoke = false;
        if (stage === "done") {
          stageText.textContent = syncLabel(result);
          spoke = true;
        }
        /* This device was showing its code and the other one just pulled. */
        if (current === 2) {
          sendLine.classList.remove("busy");
          sendLine.classList.add("ok");
          sendLineText.textContent = syncLabel(result);
          spoke = true;
        }
        /* One card, one sound: both branches above describe the same sync. */
        if (spoke) speakDone();
      },
    };

    invoke("sync_info")
      .then(function (info) {
        if (closed) return;
        paint(info);
        /* The remembered code only feeds the automatic check; the boxes stay
           empty for the next pairing. */
        if (info && info.peerCode) lastCode = String(info.peerCode);
      })
      .catch(function (err) {
        console.error("flip: sync_info failed", err);
      });

    goStep(1, true);

    Board.modal({
      title: "Wi-Fi sync",
      body: body,
      saveLabel: "Done",
      hideCancel: true,
      className: "modal-sync",
      onSave: function () {},
      onClose: function () {
        closed = true;
        timers.forEach(clearTimeout);
        timers = [];
        clearTimeout(autoTimer);
        syncSheet = null;
      },
    });
  }

  /* The toolbar icon read as refresh, so sync lives in Settings > Data now. */
  window.FlipSync = { open: openSync };

  if (settingsButton) {
    settingsButton.addEventListener("click", openSettings);
  }

  if (setTimerButton) {
    setTimerButton.addEventListener("click", function () {
      ensureAudio();
      openSetTimer();
    });
  }

  if (resetTimerButton) {
    resetTimerButton.addEventListener("click", function () {
      send("timer_reset");
    });
  }

  /* ------------------------------------------------------------------ render */

  /* How lively the interface is: extra, normal, fast or snappy (none). */
  function applyMotion(mode) {
    var wanted = ["extra", "fast", "snappy"].indexOf(mode) >= 0 ? mode : "normal";
    if (document.documentElement.getAttribute("data-motion") !== wanted) {
      document.documentElement.setAttribute("data-motion", wanted);
      /* Decorations that run their own clocks (the background shapes) re-read
         the setting live instead of polling. */
      window.dispatchEvent(new CustomEvent("flip-motion"));
    }
  }

  /* Flipped once after the first painted snapshot; the splash listens for it. */
  var announcedReady = false;

  /* What the boot script will read next launch. Read back once, then only
     written when the user actually changes the choice. */
  var startupAnimStored;

  function rememberStartupAnim(want) {
    if (startupAnimStored === undefined) {
      try {
        startupAnimStored = window.localStorage.getItem("flip.startupAnim");
      } catch (_) {
        startupAnimStored = want;
      }
    }
    if (startupAnimStored === want) return;
    startupAnimStored = want;
    try {
      window.localStorage.setItem("flip.startupAnim", want);
    } catch (_) {
      /* a refused store only means the next launch keeps the default */
    }
  }

  function render(snap) {
    if (!snap) return;
    var wasTimer = lastSnapshot && lastSnapshot.timer ? lastSnapshot.timer.state : null;
    soundOn = snap.sound !== false;
    soundVolume = typeof snap.soundVolume === "number" ? snap.soundVolume : 100;
    soundMuted = {};
    (snap.soundMuted || []).forEach(function (id) {
      soundMuted[id] = true;
    });
    applyVolume();
    paintOverlay(snap.overlay === true);
    streakMode = String(snap.streakEffects || "full");
    applyMotion(snap.motion);
    /* The snapshot arrives every second, but these two only matter when they
       change: writing the same attribute forces a style pass, and writing the
       same localStorage entry reaches the disk. */
    var wash = snap.wash === true ? "on" : "off";
    if (document.documentElement.getAttribute("data-wash") !== wash) {
      document.documentElement.setAttribute("data-wash", wash);
    }
    /* The opening animation starts before any snapshot arrives, so the choice
       is mirrored where the boot script can read it synchronously. */
    rememberStartupAnim(snap.startupAnim === false ? "off" : "on");

    if (window.FlipTelemetry) window.FlipTelemetry.send(snap);
    lastSnapshot = snap;
    /* Whatever started the countdown (button, Space, Enter), its state change
       is the one place that knows it began or paused. A reset has its own cue
       at the command, so it is left out here. */
    var nowTimer = snap.timer && snap.timer.state;
    if (wasTimer && nowTimer && nowTimer !== wasTimer) {
      if (nowTimer === "running") playSound("timer-start");
      else if (nowTimer === "paused") playSound("timer-pause");
    }
    applyTheme(snap.theme, snap.palette);
    /* A preview inside the settings dialog wins until it is committed. */
    if (pendingAccent === null) applyAccent(snap.accentHue);

    var isClock = snap.mode === "clock";
    clockGroup.classList.toggle("active", isClock);
    timerGroup.classList.toggle("active", !isClock);
    modeIsClock = isClock;
    modeButtons.forEach(function (button) {
      var on = (button.dataset.mode === "clock") === isClock;
      button.classList.toggle("active", on);
      button.setAttribute("aria-pressed", String(on));
    });

    var clock = snap.clock || {};
    clockH.set(text(clock.h, "--"));
    clockM.set(text(clock.m, "--"));
    if (ampm) {
      ampm.textContent = clock.pm ? "PM" : "AM";
      ampm.style.display = clock.is12h ? "" : "none";
    }

    var timer = snap.timer || {};
    timerH.set(text(timer.h, "00"));
    timerM.set(text(timer.m, "00"));
    timerS.set(text(timer.s, "00"));

    var showHours = Boolean(timer.showHours);
    timerGroup.classList.toggle("l3", showHours);
    timerGroup.classList.toggle("l2", !showHours);
    timerGroup.classList.toggle("paused", timer.state === "paused");
    timerGroup.classList.toggle("typing", Boolean(timer.typing));
    paintFocusChip(snap);

    for (var i = 0; i < snapshotListeners.length; i++) {
      try {
        snapshotListeners[i](snap);
      } catch (err) {
        console.error("flip: snapshot listener failed", err);
      }
    }

    /* The opening animation waits for this: it is the signal that the first
       snapshot has been painted, so the show cannot start behind a cold first
       render and stutter. */
    if (!announcedReady) {
      announcedReady = true;
      window.__flipReady = true;
      window.dispatchEvent(new Event("flip-ready"));
    }
  }

  function send(command, args) {
    if (command === "timer_reset") playSound("timer-reset");
    return invoke(command, args)
      .then(render)
      .catch(function (err) {
        console.error("flip: " + command + " failed", err);
      });
  }

  /* -------------------------------------------------------------------- tabs */

  /** Lights the tab that matches the view — and, on the shared Timetable
      view, the schedule mode. Used by setView and by mode switches. When the
      Calendar tab is hidden (title entry), the Timetable tab stands in for
      both modes, so the pill never loses its home. */
  function paintTabs(activeView) {
    var calTab = document.getElementById("tab-calendar");
    var titleEntry = !calTab || calTab.hidden;
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (tab) {
      var active =
        tab.dataset.view === activeView &&
        (activeView !== "timetable" ||
          titleEntry ||
          (tab.dataset.mode || "timetable") === scheduleMode());
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    /* In title entry the one visible tab wears the mode's glyph: the
       Timetable icon on the week grid, the Calendar icon on the calendar. */
    var ttTab = document.getElementById("tab-timetable");
    if (ttTab) {
      ttTab.classList.toggle(
        "shows-calendar",
        titleEntry && scheduleMode() === "calendar"
      );
    }
  }

  function setView(name, fromHistory) {
    if (name === currentView) return;
    /* Leaving the Timetable tab puts its mode back to the "Default schedule
       view" setting, so coming back always opens what the setting promises
       instead of wherever a title click last landed. */
    if (
      currentView === "timetable" &&
      window.Timetable &&
      window.Timetable.setMode
    ) {
      window.Timetable.setMode(window.Timetable.defaultMode(), { instant: true });
    }
    currentView = name;
    /* One entry per section, so Android's back button and the browser's back
       both walk through the app instead of leaving it. */
    if (!fromHistory) {
      try {
        window.history.pushState({ flipView: name }, "");
      } catch (_) {
        /* no history is still a working app */
      }
    }
    document.body.dataset.view = name;
    if (name === "timetable" || name === "tasks") warmSections();

    if (window.Dashboard) {
      if (name === "dashboard") window.Dashboard.show();
      else window.Dashboard.hide();
    }

    var leaving = document.querySelector(".view.active:not([hidden])");
    Array.prototype.forEach.call(document.querySelectorAll(".view"), function (section) {
      var active = section.dataset.view === name;
      section.classList.toggle("active", active);
      if (active) {
        /* A still-running exit animation would hold this view invisible —
           cancel it so the entry starts from full opacity. */
        if (section._flipExit) {
          section._flipExit.cancel();
          section._flipExit = null;
        }
        section.hidden = false;
        pinTop(section);
      }
    });
    paintTabs(name);
    layoutChrome();

    /* The old view leaves in place: a short fade and settle instead of
       vanishing. Snappy (and Windows reduce motion) hides it straight away. */
    if (
      leaving &&
      leaving.dataset.view !== name &&
      window.FlipMotion &&
      !FlipMotion.still()
    ) {
      var out = leaving.animate(
        [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(0.985) translateY(4px)" }
        ],
        { duration: FlipMotion.dur("small"), easing: "cubic-bezier(0.3, 0, 0.8, 0.15)", fill: "both" }
      );
      leaving._flipExit = out;
      out.finished
        .then(function () {
          if (!leaving.classList.contains("active")) {
            leaving.hidden = true;
          }
          out.cancel();
          leaving._flipExit = null;
        })
        .catch(function () {
          leaving._flipExit = null;
        });
    } else if (leaving && leaving.dataset.view !== name) {
      leaving.hidden = true;
    }

    if (!booting) playSound("tab-switch");
    var fresh = document.querySelector('.view[data-view="' + name + '"]');
    if (fresh) {
      /* Cards arrive in a short wave. This used to flip a .stagger class on
         the whole view — two full style recalcs of every card in it per
         switch. Now the first few cards get a WAAPI run each: compositor
         work, no recalc, capped so a long list never holds the wave open. */
      if (fresh._flipStagger) {
        fresh._flipStagger.forEach(function (a) { a.cancel(); });
      }
      fresh._flipStagger = [];
      fresh.classList.remove("stagger");
      if (window.FlipMotion && !FlipMotion.still()) {
        var rootStyle = getComputedStyle(document.documentElement);
        var step = parseFloat(rootStyle.getPropertyValue("--stagger-step")) || 0;
        var cardDur = parseFloat(rootStyle.getPropertyValue("--m-card")) || 380;
        var cards = fresh.querySelectorAll(
          ".widget, .task, .day-col, .setting-row, .list-group"
        );
        /* The cap counts top-level items only: a card inside a column or
           group is already covered by its ancestor's wave slot. Without
           this the slots fill up with the first columns' inner cards and
           the last day column pops in unanimated. */
        var wave = 0;
        var picked = [];
        for (var s = 0; s < cards.length && wave < 7; s++) {
          for (var p = 0; p < picked.length && !picked[p].contains(cards[s]); p++);
          if (p < picked.length) continue;
          picked.push(cards[s]);
          fresh._flipStagger.push(
            cards[s].animate(
              [
                { opacity: 0, transform: "translateY(10px) scale(0.996)" },
                { opacity: 1, transform: "none" }
              ],
              {
                duration: cardDur,
                delay: step * wave,
                easing: "cubic-bezier(0.2, 0.75, 0.25, 1)",
                fill: "backwards"
              }
            )
          );
          wave++;
        }
      }
    }

    if (name !== "timer") {
      window.Board.tooltip.hide();
      document.body.classList.remove("hide-cursor");
      document.body.classList.remove("is-idle");
      setImmersive(false);
    } else {
      render(lastSnapshot);
      armCursorHide();
      wakeClock();
    }
  }

  /* The Timetable screen has two modes, the week grid and the month calendar.
     The mode itself lives in timetable.js; this only reads it for the tabs. */
  function scheduleMode() {
    if (window.Timetable && window.Timetable.getMode) return window.Timetable.getMode();
    try {
      return window.localStorage.getItem("flip.scheduleView") === "calendar" ? "calendar" : "timetable";
    } catch (_) {
      return "timetable";
    }
  }

  Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (tab) {
    tab.addEventListener("click", function () {
      /* The Calendar tab is the timetable view wearing its calendar mode, so
         the mode is set before the view: the pane swap is already on screen.
         In title entry there is only the one tab, and it opens the "Default
         schedule view" setting instead — leaving the tab already reset the
         mode to it, so the click must not force the grid back on. */
      if (tab.dataset.view === "timetable" && tab.dataset.mode) {
        var calTab = document.getElementById("tab-calendar");
        if (!(calTab && calTab.hidden)) {
          window.Timetable.setMode(tab.dataset.mode);
        }
      }
      setView(tab.dataset.view);
    });
    /* The label below the glyph is the styled tooltip, so the native one - which
       opens a second later and would cover it - is dropped the moment the
       pointer or the keyboard arrives. The attribute stays in the markup for
       anything that reads it before that; the name itself is the aria-label. */
    tab.addEventListener("pointerenter", function () {
      tab.removeAttribute("title");
    });
    tab.addEventListener("focus", function () {
      tab.removeAttribute("title");
    });
  });

  /* The selected section is one chip that travels between the four glyphs, like
     the settings list: the tabs stay transparent and only the glyph colour
     changes, so the row never moves and nothing reflows. */
  var tabsNav = document.getElementById("tabs");
  var tabsPill = document.getElementById("tabs-pill");

  function moveTabsPill() {
    if (!tabsNav || !tabsPill) return;
    var active = tabsNav.querySelector(".tab.active");
    if (!active) return;
    tabsPill.style.width = active.offsetWidth + "px";
    tabsPill.style.height = active.offsetHeight + "px";
    tabsPill.style.transform =
      "translate(" + active.offsetLeft + "px, " + active.offsetTop + "px)";
    tabsPill.style.opacity = "1";
    /* It only starts animating once it sits on the right tab, so the first paint
       never slides it in from the corner. */
    if (!tabsNav.classList.contains("pill-ready")) {
      requestAnimationFrame(function () {
        tabsNav.classList.add("pill-ready");
      });
    }
  }

  /* The page column is measured, not guessed, and it belongs to the app rather
     than to whichever section is showing: the clock has no title block and its
     own scrollbar, and reading the column there moved both pills. So the number
     is taken on a page that has a column (padding plus the reserved scrollbar
     gutter) and reused for every section until the window is resized. */
  var desktopNav = window.matchMedia("(min-width: 840px)");
  var chromeColumn = { left: 0, right: 0, padLeft: 22, padRight: 22, gutter: 0 };

  var measuredColumn = "";

  function columnOf(view) {
    /* The paddings and the scrollbar gutter are the same for every page that
       has a title block, and neither moves unless the window does. Measuring
       again on every tab switch forced a full layout of the view that was just
       shown - the most expensive thing a switch did. */
    var key =
      (view.id || "view") + "|" + document.documentElement.clientWidth + "|" +
      window.innerWidth + "|" + desktopNav.matches;
    if (key === measuredColumn) return;
    measuredColumn = key;
    var styles = getComputedStyle(view);
    var padLeft = parseFloat(styles.paddingLeft);
    var padRight = parseFloat(styles.paddingRight);
    if (isFinite(padLeft)) chromeColumn.padLeft = padLeft;
    if (isFinite(padRight)) chromeColumn.padRight = padRight;
    /* A scrolling page reserves this gutter even when it does not need it, so
       the clock's column lines up with the pages that do. */
    var gutter = view.offsetWidth - view.clientWidth;
    if (gutter > 0) chromeColumn.gutter = gutter;
    recomputeColumn();
  }

  /* The insets follow from the paddings, the gutter and the window width, so a
     resize can recompute them even on a page that cannot be measured: the
     clock has no title block, and restoring a maximized window there used to
     keep the maximized insets (and the maximized window a windowed pair). */
  function recomputeColumn() {
    var width = (document.documentElement.clientWidth || window.innerWidth) - chromeColumn.gutter;
    var inner = width - chromeColumn.padLeft - chromeColumn.padRight;
    var column = Math.min(inner, 1400);
    var slack = Math.max(0, (inner - column) / 2);
    chromeColumn.left = Math.round(chromeColumn.padLeft + slack);
    chromeColumn.right = Math.round(chromeColumn.padRight + slack + chromeColumn.gutter);
  }

  function alignChrome() {
    var head = document.getElementById("chrome");
    var view = document.querySelector(".view.active");
    if (!head) return;
    if (!desktopNav.matches || !view) {
      head.style.paddingLeft = "";
      head.style.paddingRight = "";
      return;
    }
    if (view.querySelector(".view-head")) columnOf(view);
    else recomputeColumn();
    if (!chromeColumn.left && !chromeColumn.right) return;
    head.style.paddingLeft = chromeColumn.left + "px";
    head.style.paddingRight = chromeColumn.right + "px";
  }

  function layoutChrome() {
    alignChrome();
    moveTabsPill();
  }

  layoutChrome();
  window.addEventListener("resize", layoutChrome);
  /* The drag snap step the Calendar uses; the same list calendar.js reads. */
  function calendarSnapChoice() {
    try {
      var value = Number(window.localStorage.getItem("flip.calendarSnap"));
      return [1, 5, 10, 15].indexOf(value) >= 0 ? String(value) : "15";
    } catch (_) {
      return "15";
    }
  }

  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutChrome);

  /* Switching schedule mode moves the active tab from Timetable to Calendar
     (or back) without a setView, so the highlight and the pill follow it. */
  window.addEventListener("flip-schedule-mode", function () {
    paintTabs("timetable");
    layoutChrome();
  });

  /* How the calendar is reached, chosen in Settings: a Calendar tab in the
     nav ("tab"), or clicking the Timetable screen's title ("title"), which
     hides the tab so only one of the two exists at a time. */
  function calendarEntry() {
    try {
      return window.localStorage.getItem("flip.calendarEntry") === "title" ? "title" : "tab";
    } catch (_) {
      return "tab";
    }
  }

  function paintCalendarEntry() {
    var tab = document.getElementById("tab-calendar");
    if (tab) tab.hidden = calendarEntry() === "title";
    if (window.Timetable && window.Timetable.paintEntry) window.Timetable.paintEntry();
    /* Hiding or restoring the tab changes which one can hold the pill, so
       the lit tab and the pill itself follow the new entry at once. */
    paintTabs(currentView);
    layoutChrome();
  }

  paintCalendarEntry();

  window.addEventListener("popstate", function (event) {
    /* A dialog or menu closing itself removes its own history entry with a
       back(); that pop is not a tab change, and used to leave the user on the
       wrong tab after pressing Done. */
    if (window.Board && window.Board.consumeSelfBack && window.Board.consumeSelfBack()) return;
    /* An open dialog owns its own history entry and closes itself. */
    if (window.Board && window.Board.isModalOpen()) return;
    var state = event.state || {};
    if (state.flipView) setView(state.flipView, true);
    else if (currentView !== "dashboard") setView("dashboard", true);
  });

  /* On a phone the on-screen keyboard covers the bottom of the window; bring
     the field being typed into back into view once the keyboard has settled. */
  document.addEventListener("focusin", function (event) {
    var node = event.target;
    if (!node || !/^(INPUT|TEXTAREA)$/i.test(String(node.tagName || ""))) return;
    if (String(node.type || "").toLowerCase() === "range") return;
    setTimeout(function () {
      var rect = node.getBoundingClientRect();
      var viewport = window.innerHeight || document.documentElement.clientHeight;
      /* A keyboard opening on a phone covers the bottom third; a field that is
         already fully in view must not move the page at all. */
      if (rect.top >= 8 && rect.bottom <= viewport - 8) return;
      try {
        node.scrollIntoView({ block: "nearest" });
      } catch (_) {
        /* older webviews ignore the options object */
      }
    }, 260);
  });

  /* ---- audio ------------------------------------------------------------ */

  var ctx = null;
  /* One gain stage in front of the speakers carries the master volume, so the
     slider moves every cue at once without touching each sound. */
  var master = null;
  var soundOn = true;
  var soundVolume = 100;
  var soundMuted = {};

  function volumeLevel() {
    var value = Math.max(0, Math.min(100, Number(soundVolume) || 0));
    return (value / 100) * 0.9;
  }

  var appliedVolume = -1;

  function applyVolume() {
    if (!ctx || !master) return;
    /* A snapshot carries the volume every second; only a real change needs a
       new ramp. */
    if (appliedVolume === soundVolume) return;
    appliedVolume = soundVolume;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(volumeLevel(), ctx.currentTime, 0.02);
  }

  /* Opening the output device is the expensive part (a few hundred ms on
     Windows), and it used to happen inside whichever click played the first
     cue. It is built once, while the app is idle after the opening, so the
     first sound is just a sound. */
  function createAudio() {
    if (ctx) return;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain();
      master.gain.value = volumeLevel();
      master.connect(ctx.destination);
    } catch (_) {
      ctx = null;
      master = null;
    }
  }

  function ensureAudio() {
    createAudio();
    if (ctx && ctx.state === "suspended") ctx.resume();
    /* Not every cue at once: decoding the whole set on the first sound is what
       made a cold start stutter behind the opening animation. */
    schedulePriming();
  }

  /* Opening the device at boot kept a silent audio process alive for as long as
     the app sat untouched, which is most of its life here. The window is used
     long before it is clicked, so the device opens on the first sign of use and
     the first cue still finds it ready. */
  (function warmAudioOnUse() {
    var armed = false;

    function warm() {
      if (armed) return;
      armed = true;
      window.removeEventListener("pointermove", warm, true);
      window.removeEventListener("pointerdown", warm, true);
      window.removeEventListener("keydown", warm, true);
      createAudio();
    }

    window.addEventListener("flip-booted", function () {
      window.addEventListener("pointermove", warm, true);
      window.addEventListener("pointerdown", warm, true);
      window.addEventListener("keydown", warm, true);
    });
  })();

  /* The cues ship as recordings in `sfx/`. Each is decoded once and kept, so
     the second play of a cue never touches the disk again. */
  var SOUND_FILES = {
    /* Timer */
    "timer-start": "sfx/timer-start.wav",
    "timer-pause": "sfx/timer-pause.wav",
    "timer-reset": "sfx/timer-reset.wav",
    "timer-done": "sfx/timer-done.wav",
    /* Tasks */
    "task-check": "sfx/task-check.wav",
    "task-uncheck": "sfx/task-uncheck.wav",
    "task-remove": "sfx/task-remove.wav",
    /* Interface */
    "tab-switch": "sfx/tab-switch.wav",
    "dialog-open": "sfx/dialog-open.wav",
    "dialog-save": "sfx/dialog-save.wav",
    "dialog-dismiss": "sfx/dialog-dismiss.wav",
    "toast-in": "sfx/toast-in.wav",
    /* Sync */
    "sync-start": "sfx/sync-start.wav",
    "sync-tick": "sfx/sync-tick.wav",
    "sync-linked": "sfx/sync-linked.wav",
    "sync-done": "sfx/sync-done.wav",
    "sync-fail": "sfx/sync-fail.wav",
    /* The streak cutscene's own voice; auditioned, so muting one cue cannot
       mute the celebration. */
    "streak-ignite": "sfx/streak-ignite.wav",
    "streak-payoff": "sfx/streak-payoff.wav",
    "streak-boom": "sfx/streak-boom.wav",
    "streak-milestone": "sfx/streak-milestone.wav"
  };

  /* The recordings peak around -14 dBFS, below the old synthesis, so one fixed
     lift restores a normal level without disturbing the balance between cues. */
  var SAMPLE_GAIN = 2;

  var samples = {};

  function decodeSample(data) {
    return new Promise(function (resolve, reject) {
      /* Older Android webviews only understand the callback form. */
      var pending = ctx.decodeAudioData(data, resolve, reject);
      if (pending && typeof pending.then === "function") pending.then(resolve, reject);
    });
  }

  function loadSample(name) {
    if (samples[name]) return samples[name];
    var path = SOUND_FILES[name];
    if (!ctx || !path) return null;
    samples[name] = fetch(path)
      .then(function (res) {
        if (!res.ok) throw new Error("sfx " + name + " responded " + res.status);
        return res.arrayBuffer();
      })
      .then(decodeSample)
      .catch(function (err) {
        /* A cue that cannot load goes quiet; nothing else breaks. */
        console.error("flip: sound " + name + " failed", err);
        return null;
      });
    return samples[name];
  }

  /* Warm every cue as soon as the context exists, so the first press of a
     button is already decoded. */
  var priming = false;
  var primingScheduled = false;

  /* The rest of the set arrives while the machine is idle, so no click ever
     pays for seventeen decodes. */
  function schedulePriming() {
    if (priming || primingScheduled) return;
    primingScheduled = true;
    var idle = function () {
      if (window.requestIdleCallback) window.requestIdleCallback(primeSamples, { timeout: 2500 });
      else setTimeout(primeSamples, 1600);
    };
    /* Never while the cover is up: the opening animation owns the main thread
       until the splash has left. */
    if (document.documentElement.classList.contains("flip-booting")) {
      window.addEventListener(
        "flip-booted",
        function () {
          idle();
        },
        { once: true }
      );
      return;
    }
    if (document.readyState === "complete") idle();
    else window.addEventListener("load", idle, { once: true });
  }

  function primeSamples() {
    if (priming || !ctx) return;
    priming = true;
    Object.keys(SOUND_FILES).forEach(function (name) {
      loadSample(name);
    });
  }

  function playBuffer(buffer) {
    if (!ctx || !buffer) return;
    try {
      var source = ctx.createBufferSource();
      var level = ctx.createGain();
      source.buffer = buffer;
      level.gain.value = SAMPLE_GAIN;
      source.connect(level).connect(master || ctx.destination);
      source.start();
    } catch (_) {
      /* audio is a nicety; never let it break a click */
    }
  }

  function playSound(name, audition) {
    /* `audition` is the Settings preview: it plays even when that one cue is
       switched off, otherwise the preview would be a silent button. */
    if (!soundOn || (!audition && soundMuted[name]) || !SOUND_FILES[name]) return;
    ensureAudio();
    if (!ctx) return;
    var sample = loadSample(name);
    if (sample) sample.then(playBuffer);
    /* Tell the toast stack a cue just spoke for this moment. */
    if (window.Board && window.Board.noteCue) window.Board.noteCue();
  }

  /* The focus timer's own bell, still reachable under its old name. */
  function chime() {
    playSound("timer-done");
  }

  window.FlipSound = {
    play: playSound,
    get enabled() {
      return soundOn;
    }
  };

  /* ---- developer mode --------------------------------------------------- */

  /* Off by default and never advertised: it turns on when the version line in
     Settings is clicked seven times in a row, Android style. The flag lives in
     localStorage only, so a normal install never sees any of this. */
  var DEV_KEY = "flip-dev-mode";
  var devClicks = 0;
  var devClickTimer = null;

  function devModeOn() {
    try {
      return localStorage.getItem(DEV_KEY) === "1";
    } catch (_) {
      return false;
    }
  }

  function setDevMode(on) {
    try {
      localStorage.setItem(DEV_KEY, on ? "1" : "0");
    } catch (_) {
      /* private mode: dev mode just never sticks */
    }
  }

  /* A tiny frames-per-second badge for checking whether an animation jank is
     real or imagined. One overlay at a time, driven by its own rAF loop. */
  var fpsBadge = null;
  var fpsRaf = 0;

  function fpsOverlay(on) {
    if (fpsBadge) {
      cancelAnimationFrame(fpsRaf);
      fpsBadge.remove();
      fpsBadge = null;
    }
    if (!on) return;
    fpsBadge = document.createElement("div");
    fpsBadge.className = "fps-overlay";
    document.body.appendChild(fpsBadge);
    var frames = 0;
    var last = performance.now();
    var tick = function (now) {
      frames++;
      if (now - last >= 1000) {
        fpsBadge.textContent = Math.round((frames * 1000) / (now - last)) + " fps";
        frames = 0;
        last = now;
      }
      fpsRaf = requestAnimationFrame(tick);
    };
    fpsRaf = requestAnimationFrame(tick);
  }

  function fpsRunning() {
    return Boolean(fpsBadge);
  }

  window.FlipDev = {
    get enabled() {
      return devModeOn();
    },
    streakCue: function (count) {
      showStreakCue(Number(count) || 7);
    },
    /* Paints the share card into the page so it can be inspected in place. */
    streakCard: function (count) {
      var canvas = streakShareCard(Number(count) || 7);
      if (canvas) {
        canvas.style.cssText =
          "position:fixed;z-index:9999;left:24px;top:24px;width:400px;box-shadow:0 18px 60px rgba(0,0,0,.5)";
        document.body.appendChild(canvas);
      }
      return canvas ? "painted" : "no-canvas";
    },
    fps: fpsOverlay,
    fpsRunning: fpsRunning,
    versionTap: function () {
      devClicks++;
      if (devClickTimer) clearTimeout(devClickTimer);
      devClickTimer = setTimeout(function () {
        devClicks = 0;
      }, 2000);
      if (devClicks >= 7) {
        devClicks = 0;
        var next = !devModeOn();
        setDevMode(next);
        Board.toast(next ? "Developer mode on" : "Developer mode off");
        /* Rebuild the settings modal so the Dev tab appears (or leaves) at
           once, landing on the pane that proves it worked. */
        Board.closeModal();
        openSettings(next ? "dev" : "about");
        return;
      }
      if (devClicks >= 3) {
        Board.toast(7 - devClicks + " more clicks…", { duration: 1600 });
      }
    },
  };

  /* ---- feedback cues ---------------------------------------------------- */

  function pulse() {
    timerGroup.classList.remove("finished-pulse");
    void timerGroup.offsetWidth;
    timerGroup.classList.add("finished-pulse");
    clearTimeout(finishedTimeout);
    finishedTimeout = setTimeout(function () {
      timerGroup.classList.remove("finished-pulse");
    }, 1200);
  }

  function shake() {
    timerGroup.classList.remove("shake");
    void timerGroup.offsetWidth;
    timerGroup.classList.add("shake");
    clearTimeout(shakeTimeout);
    shakeTimeout = setTimeout(function () {
      timerGroup.classList.remove("shake");
    }, 300);
  }

  /* ---- streak celebration ---------------------------------------------- */

  var streakMode = "full";
  var lastStreak = null;
  var streakCue = null;
  var streakCueTimer = 0;
  var streakCueSounds = [];

  function closeStreakCue() {
    clearTimeout(streakCueTimer);
    streakCueSounds.forEach(clearTimeout);
    streakCueSounds.length = 0;
    document.body.classList.remove("streak-shake");
    if (!streakCue) return;
    var cue = streakCue;
    streakCue = null;
    cue.classList.add("is-closing");
    setTimeout(function () {
      if (cue.parentNode) cue.parentNode.removeChild(cue);
    }, 240);
    /* The header flame answers: one pop as the celebration lands. */
    var chip = document.getElementById("streak-chip");
    if (chip) {
      chip.classList.remove("streak-ack");
      void chip.offsetWidth;
      chip.classList.add("streak-ack");
    }
  }

  /* Round counts earn a headline: the fire burns bigger for a week, a month,
     a year than it does for an ordinary Tuesday. */
  function streakMilestone(count) {
    var fixed = {
      7: "One week",
      14: "Two weeks",
      21: "Three weeks",
      30: "One month",
      60: "Two months",
      100: "100 days",
      180: "Half a year",
      365: "One year",
      500: "500 days",
      730: "Two years",
      1000: "1000 days",
    };
    if (fixed[count]) return fixed[count];
    if (count > 1000 && count % 100 === 0) return String(count) + " days";
    return null;
  }

  /* The full cutscene, in three beats. Ignite: the room dims and the flame
     catches from nothing. Payoff: the number slams in, a burst of sparks and
     two shockwave rings answer the moment it lands, and the scene speaks —
     a soft catch, then the confirm beat, a bell for milestones. Resolution:
     the scene holds a moment longer for a milestone, then lifts away. */
  function showStreakCue(count) {
    closeStreakCue();
    count = Math.max(1, count);
    var milestone = streakMilestone(count);
    var t = window.I18n ? window.I18n.t : function (s) { return s; };

    var cue = Board.el("div", "streak-cue" + (milestone ? " is-milestone" : ""));
    cue.setAttribute("role", "status");
    cue.setAttribute("aria-live", "polite");

    /* Ambient embers rise across the whole screen, so the room itself is in
       on the celebration, not just the card. */
    var dust = Board.el("span", "streak-dust");
    for (var d = 0; d < 36; d++) {
      var mote = Board.el("i");
      mote.style.setProperty("--left", Math.round(Math.random() * 100) + "%");
      mote.style.setProperty("--dur", (2.6 + Math.random() * 2.2).toFixed(2) + "s");
      mote.style.setProperty("--delay", Math.round(Math.random() * 1600) + "ms");
      mote.style.setProperty("--s", (0.5 + Math.random() * 0.9).toFixed(2));
      dust.appendChild(mote);
    }
    cue.appendChild(dust);

    /* Fireworks: rockets climb the screen edges and detonate against the top
       of the sky right on the payoff beats. Milestones send up a third. */
    var rockets = Board.el("span", "streak-rockets");
    var shots = milestone ? [8, 26, 46, 66, 84] : [14, 68];
    for (var f = 0; f < shots.length; f++) {
      var rocket = Board.el("i");
      var flight = 0.95;
      var lift = 260 + f * 180;
      rocket.style.setProperty("--left", shots[f] + "%");
      rocket.style.setProperty("--delay", Math.round(400 + f * 150) + "ms");
      rocket.style.setProperty("--dur", flight.toFixed(2) + "s");
      /* Every boom lands just after the slam, as part of the release. */
      rocket.style.setProperty("--boom", Math.round(1350 + f * 150) + "ms");
      rocket.style.setProperty("--peak", Math.round(lift) + "px");
      /* The shell: fourteen sparks that blow outward from the boom point the
         instant the rocket dies, falling away like a real burst. */
      var shell = Board.el("span", "streak-shell");
      for (var b = 0; b < 14; b++) {
        var bit = Board.el("i");
        var ang = (b / 14) * Math.PI * 2 + Math.random() * 0.25;
        var rad = 42 + Math.random() * 44;
        bit.style.setProperty("--x", Math.round(Math.cos(ang) * rad) + "px");
        bit.style.setProperty("--y", Math.round(Math.sin(ang) * rad) + "px");
        bit.style.setProperty("--s", (0.5 + Math.random() * 0.8).toFixed(2));
        shell.appendChild(bit);
      }
      rocket.appendChild(shell);
      rockets.appendChild(rocket);
    }
    cue.appendChild(rockets);

    /* Ember geysers: two fans of fire erupting from the floor corners on the
       payoff, so the ground joins the sky. */
    var geysers = Board.el("span", "streak-geysers");
    [4, 96].forEach(function (side) {
      for (var e = 0; e < 9; e++) {
        var jet = Board.el("i");
        var lean = (side ? 1 : -1) * (0.12 + Math.random() * 0.55);
        var ang = -Math.PI / 2 + lean;
        var reach = 130 + Math.random() * 190;
        jet.style.setProperty("--left", side + "%");
        jet.style.setProperty("--x", Math.round(Math.sin(lean) * reach * (side ? 1 : 1)) + "px");
        jet.style.setProperty("--y", Math.round(Math.cos(ang) * reach) + "px");
        jet.style.setProperty("--delay", Math.round(1650 + Math.random() * 420) + "ms");
        jet.style.setProperty("--dur", (0.9 + Math.random() * 0.7).toFixed(2) + "s");
        jet.style.setProperty("--s", (0.55 + Math.random() * 0.85).toFixed(2));
        geysers.appendChild(jet);
      }
    });
    cue.appendChild(geysers);

    /* A meteor drags its tail across the sky while the flame is catching. */
    cue.appendChild(Board.el("span", "streak-comet"));

    /* Sunburst rays wake behind the flame on the payoff beat and keep turning
       for the rest of the scene — brighter for a milestone. */
    var rays = Board.el("span", "streak-rays");
    cue.appendChild(rays);

    /* Shockwave rings bloom past the card; a milestone earns a third. */
    var ring1 = Board.el("span", "streak-ring");
    var ring2 = Board.el("span", "streak-ring late");
    cue.appendChild(ring1);
    cue.appendChild(ring2);
    if (milestone) cue.appendChild(Board.el("span", "streak-ring last"));

    /* A milestone rains fire from the top of the screen after the payoff. */
    if (milestone) {
      var rain = Board.el("span", "streak-rain");
      for (var r = 0; r < 12; r++) {
        var drop = Board.el("i");
        drop.style.setProperty("--left", Math.round(Math.random() * 100) + "%");
        drop.style.setProperty("--dur", (1.6 + Math.random() * 1.4).toFixed(2) + "s");
        drop.style.setProperty("--delay", Math.round(1400 + Math.random() * 1100) + "ms");
        drop.style.setProperty("--s", (0.5 + Math.random() * 0.9).toFixed(2));
        rain.appendChild(drop);
      }
      cue.appendChild(rain);
    }

    /* The white-hot frame: one light bloom over everything on the payoff. */
    cue.appendChild(Board.el("span", "streak-flash"));

    var card = Board.el("div", "streak-card");
    var flame = Board.el("span", "streak-flame");
    flame.innerHTML = flameSVG();
    /* Embers, not confetti: a fan of sparks that rise off the flame and keep
       drifting for the whole scene, plus a short bright crackle at ignition.
       Each carries its own drift, size and pace through the CSS variables. */
    var sparks = Board.el("span", "streak-sparks");
    for (var i = 0; i < 22; i++) {
      var spark = Board.el("i");
      var crackle = i < 5;
      var spread = crackle ? 2.4 : 1.15;
      var angle = -Math.PI / 2 + (Math.random() - 0.5) * spread;
      var distance = crackle ? 26 + Math.random() * 22 : 54 + Math.random() * 66;
      spark.style.setProperty("--x", Math.round(Math.cos(angle) * distance) + "px");
      spark.style.setProperty("--y", Math.round(Math.sin(angle) * distance) + "px");
      spark.style.setProperty(
        "--delay",
        crackle
          ? Math.round(Math.random() * 120) + "ms"
          : Math.round(200 + Math.random() * 1700) + "ms"
      );
      spark.style.setProperty("--dur", Math.round((crackle ? 0.55 : 1.15) + Math.random() * 0.75) + "s");
      spark.style.setProperty("--s", (crackle ? 0.5 : 0.65 + Math.random() * 0.9).toFixed(2));
      sparks.appendChild(spark);
    }
    flame.appendChild(sparks);
    card.appendChild(flame);

    /* The figure carries the number and two waves of burst sparks anchored to
       it: the first fires the moment the count lands, the second answers it. */
    var figure = Board.el("span", "streak-figure");
    var number = Board.el("span", "streak-count", "0");
    for (var wave = 0; wave < 2; wave++) {
      var burst = Board.el("span", "streak-burst" + (wave ? " late" : ""));
      for (var j = 0; j < 16; j++) {
        var bit = Board.el("i");
        var out = (j / 16) * Math.PI * 2 + Math.random() * 0.3;
        var reach = (wave ? 34 : 46) + Math.random() * 66;
        bit.style.setProperty("--x", Math.round(Math.cos(out) * reach) + "px");
        bit.style.setProperty("--y", Math.round(Math.sin(out) * reach) + "px");
        bit.style.setProperty("--s", (0.5 + Math.random() * 0.8).toFixed(2));
        burst.appendChild(bit);
      }
      figure.appendChild(burst);
    }
    /* The number paints above its sparks. */
    figure.appendChild(number);
    card.appendChild(figure);
    card.appendChild(Board.el("span", "streak-label", t("day streak")));
    if (milestone) card.appendChild(Board.el("span", "streak-title", t(milestone)));
    var share = document.createElement("button");
    share.className = "streak-share";
    share.type = "button";
    share.textContent = t("Share");
    share.addEventListener("click", function (event) {
      event.stopPropagation();
      shareStreak(count);
      closeStreakCue();
    });
    card.appendChild(share);
    cue.appendChild(card);
    cue.addEventListener("click", closeStreakCue);
    document.body.appendChild(cue);
    streakCue = cue;

    /* The celebration has its own voice: a soft catch at ignition, the confirm
       beat with a tactile snap on the payoff, a bell on top for milestones.
       All auditioned, so muting one cue cannot mute the cutscene. */
    /* The whole room jolts on the payoff: one short camera shake on the app
       itself, removed the moment the cue leaves. */
    document.body.classList.remove("streak-shake");
    void document.body.offsetWidth;
    document.body.classList.add("streak-shake");

    /* The scene has one script now. Ignite: the flame catches in silence.
       Roll: the count spins up with accelerating ticks, tension rising.
       Slam: at 1.55s the number locks and EVERYTHING answers on that single
       beat — flash, kick, rings, bursts, shake and the payoff sound. Then the
       release: firework booms walk away, geysers erupt, the chime lands. */
    playSound("streak-ignite", true);
    [950, 1120, 1290, 1460].forEach(function (at) {
      streakCueSounds.push(setTimeout(function () {
        if (streakCue) playSound("sync-tick", true);
      }, at));
    });
    streakCueSounds.push(setTimeout(function () {
      if (!streakCue) return;
      playSound("streak-payoff", true);
    }, 1550));
    /* Each detonation gets its own pop, landing just after the slam. */
    var pops = milestone ? [1650, 1800, 1950, 2100, 2250] : [1650, 1800];
    pops.forEach(function (at) {
      streakCueSounds.push(setTimeout(function () {
        if (streakCue) playSound("streak-boom", true);
      }, at));
    });
    if (milestone) {
      streakCueSounds.push(setTimeout(function () {
        if (streakCue) playSound("streak-milestone", true);
      }, 1750));
    }

    /* The count is a slot roll: it spins up from 950ms, fast at first and
       slowing as it nears the answer, then locks on the real number exactly
       on the slam. Blurred while spinning, crisp the instant it lands. */
    var rollFrom = count - Math.min(count, 24);
    var started = null;
    function tick(now) {
      if (!streakCue) return;
      if (started == null) {
        started = now + 950;
        number.classList.add("is-rolling");
      }
      var t = Math.min(1, Math.max(0, (now - started) / 600));
      var eased = 1 - Math.pow(1 - t, 3);
      number.textContent = String(Math.round(rollFrom + (count - rollFrom) * eased));
      if (t < 1) {
        window.requestAnimationFrame(tick);
      } else {
        number.classList.remove("is-rolling");
        number.classList.add("is-locked");
      }
    }
    window.requestAnimationFrame(tick);
    streakCueTimer = setTimeout(closeStreakCue, milestone ? 7000 : 4400);
  }

  function celebrateStreak(count) {
    if (streakMode === "none" || count < 1) return;
    if (streakMode === "notification") {
      var t = window.I18n ? window.I18n.t : function (s) { return s; };
      window.Board.toast(String(count) + " " + t("day streak"), { duration: 4200 });
      return;
    }
    showStreakCue(count);
  }

  /* ---- idle cursor hide ------------------------------------------------- */

  var cursorTimeout = 0;

  /* The clock and the timer are the two screens worth watching from across a
     room, so their controls step aside after ten quiet seconds. Any tap on the
     stage - or any key - brings them straight back. */
  var idleTimeout = 0;
  var IDLE_MS = 10000;

  /* The system bars follow the controls: hidden while the clock is idle, back
     the moment anything is touched. Android only; the desktop call is a no-op. */
  var immersive = false;

  function setImmersive(on) {
    if (immersive === on) return;
    immersive = on;
    if (!ANDROID) return;
    invoke("set_immersive", { on: on }).catch(function (err) {
      console.error("flip: set_immersive failed", err);
    });
  }

  function wakeClock() {
    clearTimeout(idleTimeout);
    if (document.body.classList.contains("is-idle")) {
      document.body.classList.remove("is-idle");
    }
    setImmersive(false);
    idleTimeout = setTimeout(function () {
      if (currentView !== "timer") return;
      if (window.Board && window.Board.isModalOpen()) return;
      /* The portrait warning is a message, not the clock: it stays put. */
      if (document.documentElement.classList.contains("android-portrait")) return;
      document.body.classList.add("is-idle");
      setImmersive(true);
    }, IDLE_MS);
  }

  ["pointerdown", "mousedown", "touchstart", "mousemove", "keydown", "wheel"].forEach(
    function (name) {
      window.addEventListener(name, wakeClock, { passive: true });
    }
  );

  function looksFullscreen() {
    if (document.fullscreenElement) return true;
    if (typeof screen === "undefined") return false;
    return (
      window.innerWidth >= screen.availWidth - 2 &&
      window.innerHeight >= screen.availHeight - 2
    );
  }

  function armCursorHide() {
    clearTimeout(cursorTimeout);
    document.body.classList.remove("hide-cursor");
    cursorTimeout = setTimeout(function () {
      /* A phone has no cursor to hide, and this class also hides the timer
         tools - which are the only gear the timer has. The ten second idle
         rule below is what puts the phone's controls away. */
      if (currentView === "timer" && looksFullscreen() && !ANDROID) {
        document.body.classList.add("hide-cursor");
      }
    }, 2000);
  }

  window.addEventListener("mousemove", armCursorHide);
  window.addEventListener("resize", armCursorHide);
  armCursorHide();

  /* ---- keyboard --------------------------------------------------------- */

  function isField(node) {
    if (!node) return false;
    var tag = String(node.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || node.isContentEditable;
  }

  function isControl(node) {
    if (!node) return false;
    var tag = String(node.tagName || "").toLowerCase();
    return tag === "button" || tag === "a";
  }

  window.addEventListener("keydown", function (e) {
    if (window.Board && window.Board.isModalOpen()) return;
    if (isField(e.target)) return;

    /* Ctrl/Cmd + 1-5 jumps between the sections, like browser tabs. The
       numbering follows the tab bar: with the Calendar as its own tab (the
       calendar entry setting) it takes number 4 and Tasks moves to 5; in
       title entry Tasks stays on 4. */
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[1-5]$/.test(e.key)) {
      e.preventDefault();
      if (e.repeat) return;
      var target = [
        { view: "dashboard" },
        { view: "timer" },
        { view: "timetable", mode: "timetable" },
        calendarEntry() === "tab"
          ? { view: "timetable", mode: "calendar" }
          : { view: "tasks" },
        calendarEntry() === "tab" ? { view: "tasks" } : null,
      ][Number(e.key) - 1];
      if (!target) return;
      /* Same rule as clicking the tab: the Calendar and Timetable tabs are
         one view wearing two modes, so the mode is set before the view. In
         title entry there is no mode tab, and the "Default schedule view"
         setting decides what the timetable opens as. */
      if (target.mode && calendarEntry() === "tab" &&
          window.Timetable && window.Timetable.setMode) {
        window.Timetable.setMode(target.mode);
      }
      setView(target.view);
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    ensureAudio();

    /* Keys that belong to the whole app, not just the timer section. */
    if (e.key === "F11") {
      e.preventDefault();
      if (!e.repeat) send("toggle_fullscreen");
      return;
    }

    if (e.key === "?") {
      e.preventDefault();
      if (!e.repeat) openShortcuts();
      return;
    }

    if (e.key === "Escape") {
      send("exit_fullscreen");
      return;
    }

    if (e.key.toLowerCase() === "f") {
      e.preventDefault();
      if (!e.repeat) send("toggle_fullscreen");
      return;
    }

    /* N is the short way to the New task button on the two task screens. */
    if (e.key.toLowerCase() === "n") {
      var newTask =
        currentView === "tasks"
          ? document.getElementById("new-task")
          : currentView === "dashboard"
            ? document.getElementById("dash-new-task")
            : null;
      if (newTask) {
        e.preventDefault();
        if (!e.repeat) newTask.click();
        return;
      }
    }

    if (currentView !== "timer") return;

    if (isControl(e.target) && (e.key === " " || e.key === "Enter")) {
      return; // let a focused button do its own job
    }

    if (e.key === "Tab") {
      e.preventDefault();
      if (!e.repeat) send("switch_mode");
      return;
    }

    if (e.key === " ") {
      e.preventDefault();
      if (!e.repeat) send("timer_toggle");
      return;
    }

    if (e.key === "Enter") {
      if (!e.repeat) send("timer_toggle");
      return;
    }

    if (e.key === "Backspace") {
      e.preventDefault();
      send("timer_backspace");
      return;
    }

    if (/^[0-9]$/.test(e.key)) {
      if (!e.repeat) send("timer_digit", { d: Number(e.key) });
      return;
    }

    var key = e.key.toLowerCase();
    /* Reset is a timer action: on the clock face R would silently throw
       away a countdown the user cannot see. */
    if (key === "r") {
      if (!e.repeat && !modeIsClock) send("timer_reset");
      return;
    }
    if (key === "s") {
      e.preventDefault();
      if (!e.repeat) openSetTimer();
      return;
    }
    if (key === "t") {
      if (!e.repeat) send("toggle_hour_format");
      return;
    }
  });

  /* ---- startup ---------------------------------------------------------- */

  async function start() {
    try {
      var first = await invoke("get_snapshot");
      render(first);
      if (!first.onboarded && window.FlipTour) window.FlipTour.start();
      else reopenSettings();
    } catch (err) {
      console.error("flip: get_snapshot failed", err);
    }
    try {
      await listen("snapshot", function (event) {
        render(event.payload);
      });
      await listen("timer-finished", function () {
        pulse();
        playSound("timer-done");
        /* A run that was logged as study time says so through the
           focus-finished event, so only an uncounted run needs its own toast. */
        if (!lastSnapshot || (!lastSnapshot.focusActive && !lastSnapshot.timerFocus)) {
          window.Board.toast("Time's up");
        }
      });
      await listen("shake", function () {
        shake();
      });
      await listen("board-changed", function () {
        window.Board.load().catch(function (err) {
          console.error("flip: board reload failed", err);
        });
      });
      await listen("sync-status", function (event) {
        if (syncSheet) syncSheet.show(event.payload);
      });
      await listen("focus-finished", function (event) {
        var secs = Number(event && event.payload ? event.payload : 0);
        window.Board.toast(
          "Focus session saved · " +
            window.I18n.count(Math.max(1, Math.round(secs / 60)), "minute", "minutes")
        );
      });
    } catch (err) {
      console.error("flip: could not subscribe to events", err);
    }
  }

  window.addEventListener("pointerdown", ensureAudio, { once: true });

  /* Small shared surface for the dashboard and the data pane. */
  window.Flip = {
    snapshot: function () {
      return lastSnapshot;
    },
    apply: render,
    stopFocus: stopFocus,
    go: function (view) {
      setView(view);
    },
    subscribe: function (fn) {
      snapshotListeners.push(fn);
      if (lastSnapshot) fn(lastSnapshot);
      return function off() {
        snapshotListeners = snapshotListeners.filter(function (item) {
          return item !== fn;
        });
      };
    },
  };

  document.body.dataset.view = currentView;
  paintOrientation();

  /* The board sections register their renderers first, then load their data. */
  window.Dashboard.init();
  window.Dashboard.show();

  /* Flip always opens on the Dashboard, whatever was on screen last time. */
  if (currentView !== "dashboard") setView("dashboard", true);
  booting = false;



  /* The timetable and the task board are the two largest builds in the app and
     neither is on screen at launch, so they are built after the first frame.
     Board.on hands them whatever data has already arrived. */
  var sectionsReady = false;

  /* A view always opens at its top. The webview can scroll a freshly shown
     pane to its old offset — or straight to the bottom (~100ms after display,
     no focus or script involved, and it happens with every motion setting) —
     so hold the top for a beat. A later deliberate scroll (the keyboard-focus
     helper, at 260ms) still wins. */
  function pinTop(section) {
    section.scrollTop = 0;
    requestAnimationFrame(function () {
      if (!section.hidden) section.scrollTop = 0;
    });
    setTimeout(function () {
      if (!section.hidden) section.scrollTop = 0;
    }, 200);
  }

  function warmSections() {    if (sectionsReady) return;
    sectionsReady = true;
    window.Timetable.init();
    if (window.Calendar) window.Calendar.init();
    window.Tasks.init();
  }

  /* A finished session reloads the board; when the run of study days grows,
     that is the moment to celebrate it. */
  window.Board.on(function (view) {
    var streak = view && view.focus ? Number(view.focus.streak) || 0 : 0;
    if (lastStreak === null) {
      lastStreak = streak;
      return;
    }
    if (streak > lastStreak) celebrateStreak(streak);
    lastStreak = streak;
  });

  window.Board.load().catch(function (err) {
    console.error("flip: get_board failed", err);
  });


  start();

  if (window.requestIdleCallback) {
    window.requestIdleCallback(warmSections, { timeout: 600 });
  } else {
    setTimeout(warmSections, 16);
  }
})();
