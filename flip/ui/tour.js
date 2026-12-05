/* The guided tour — Flip's whole onboarding.

   It teaches the way games do: the app stays live, a spotlight finds the real
   control, and the step completes when the user actually does the thing -
   click the tab, click an empty slot, save the subject. Every step can also
   just be stepped over with Next, and Skip leaves at any point. It opens by
   itself on a fresh install and replays from Settings, under Guided tour.

   The overlay never swallows a click: the hole and the dim are pointer-events
   none, so the user is always using the real UI while the tour watches. */
(function () {
  "use strict";

  var invoke =
    window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__.core.invoke : null;

  var hole = null;
  var bubble = null;
  var root = null;
  var stepIndex = 0;
  var steps = [];
  /* What done() read when the current step was shown. Only a change from
     this counts as the user doing the thing - otherwise steps whose condition
     already holds would skip themselves the moment they appeared. */
  var doneBaseline = false;
  var pollTimer = null;
  var frame = 0;

  /* Rust remembers the tour was seen, so a fresh install shows it once and
     it never nags again after Finish, Skip or Escape. */
  function markOnboarded() {
    if (!invoke) return;
    invoke("set_onboarded", { done: true }).catch(function (err) {
      console.error("flip: set_onboarded failed", err);
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function t(text) {
    return window.I18n ? window.I18n.t(text) : text;
  }

  /* Each step: target finds the element to spotlight (null centres the
     bubble), done reports when the user has done the real thing, and text
     teaches it. done is polled, but a step only auto-advances when its
     condition turns true after the step was shown - a condition that already
     holds (the sheet is closed, the view is open) waits for Next instead, so
     steps never flash past on their own. */
  function buildSteps() {
    var viewVisible = function (id) {
      var view = document.getElementById(id);
      return Boolean(view && !view.hidden);
    };
    var emptyCell = function () {
      return document.querySelector("#tt-grid .tt-cell.empty");
    };
    return [
      {
        target: function () {
          return document.getElementById("tabs");
        },
        done: function () {
          return viewVisible("timetable");
        },
        text:
          "This guide happens in the real app - no slides. First stop: your timetable. Click the Timetable tab.",
      },
      {
        target: function () {
          /* A brand-new timetable has no boxes yet: point at the build card
             until the week exists, then at the first empty box. */
          return emptyCell() || document.getElementById("tt-setup");
        },
        done: function () {
          return window.Board ? window.Board.isModalOpen() : false;
        },
        text: emptyCell()
          ? "Every box is a period. Click any empty box to put a subject there."
          :
            "First, build your week: pick your days and periods here. Every box they create is a period you can click - click an empty one to put a subject there.",
      },
      {
        target: function () {
          return document.querySelector(".modal");
        },
        done: function () {
          return window.Board ? !window.Board.isModalOpen() : false;
        },
        text: "The subject sheet: give it a name, pick a colour, then Save. Escape backs out.",
      },
      {
        target: function () {
          var brush = document.getElementById("tt-brush");
          return brush && !brush.hidden ? brush : null;
        },
        done: function () {
          return Boolean(document.querySelector("#tt-grid.painting"));
        },
        text:
          "The colour row: pick a subject here, then click more boxes to paint them. The pin keeps this row in place.",
      },
      {
        target: function () {
          return document.getElementById("tab-tasks");
        },
        done: function () {
          return viewVisible("tasks");
        },
        text: "Homework lives in Tasks. Open it.",
      },
      {
        target: function () {
          return document.querySelector("#tasks .day-col");
        },
        done: function () {
          return false;
        },
        text:
          "The week board: drag a task to another day to reschedule it. Week and List switch views.",
      },
      {
        target: function () {
          return document.getElementById("tab-timer");
        },
        done: function () {
          return viewVisible("stage");
        },
        text: "Now the fun part - the flip clock. Open the Timer.",
      },
      {
        target: function () {
          /* The play button only exists in Timer mode; until then, point at
             the switch that gets there. */
          var toggle = document.getElementById("timer-toggle");
          if (toggle && toggle.getBoundingClientRect().height > 4) return toggle;
          return document.querySelector('#stage .mode-btn[data-mode="timer"]');
        },
        done: function () {
          var toggle = document.getElementById("timer-toggle");
          return toggle && toggle.getAttribute("aria-pressed") === "true";
        },
        text:
          "Switch to Timer, then press play. The clock flips every second.",
      },
      {
        target: function () {
          return document.getElementById("tab-dashboard");
        },
        done: function () {
          return viewVisible("dashboard");
        },
        text: "Back to the dashboard - your day at a glance.",
      },
      {
        target: function () {
          return document.querySelector("#dash-grid .widget");
        },
        done: function () {
          return false;
        },
        text:
          "The cards rearrange with Arrange, and ? shows the shortcuts any time. That is the whole loop - happy studying!",
        last: true,
      },
    ];
  }

  /* ------------------------------------------------------------- painting */

  function position() {
    if (!root) return;
    var step = steps[stepIndex];
    if (!step) return;
    var target = null;
    try {
      target = step.target();
    } catch (_) {
      target = null;
    }
    var vw = window.innerWidth;
    var vh = window.innerHeight;

    var rect = null;
    if (target && target.getBoundingClientRect) {
      rect = target.getBoundingClientRect();
      /* An element that scrolled away or collapsed teaches nothing; fall back
         to a centred bubble rather than pointing at nothing. */
      if (
        rect.width < 4 ||
        rect.height < 4 ||
        rect.bottom < 0 ||
        rect.top > vh ||
        rect.right < 0 ||
        rect.left > vw
      ) {
        rect = null;
      }
    }

    if (rect) {
      var pad = 6;
      hole.hidden = false;
      hole.style.left = Math.max(0, rect.left - pad) + "px";
      hole.style.top = Math.max(0, rect.top - pad) + "px";
      hole.style.width = Math.min(vw, rect.width + pad * 2) + "px";
      hole.style.height = rect.height + pad * 2 + "px";
    } else {
      hole.hidden = true;
    }

    layoutBubble(rect, vw, vh);
  }

  function layoutBubble(rect, vw, vh) {
    var b = bubble.getBoundingClientRect();
    var margin = 12;
    var gap = 14;
    var left;
    var top;

    if (rect) {
      left = rect.left + rect.width / 2 - b.width / 2;
      top = rect.bottom + gap;
      if (top + b.height > vh - margin && rect.top - gap - b.height > margin) {
        top = rect.top - gap - b.height;
      }
    } else {
      left = vw / 2 - b.width / 2;
      top = vh / 2 - b.height / 2;
    }

    left = Math.min(Math.max(margin, left), vw - b.width - margin);
    top = Math.min(Math.max(margin, top), Math.max(margin, vh - b.height - margin));
    bubble.style.left = Math.round(left) + "px";
    bubble.style.top = Math.round(top) + "px";
  }

  function render() {
    var step = steps[stepIndex];
    if (!step) return;

    bubble.textContent = "";

    var kicker = el(
      "span",
      "tour-kicker",
      t("Step " + (stepIndex + 1) + " of " + steps.length)
    );
    bubble.appendChild(kicker);
    bubble.appendChild(el("p", "tour-text", t(step.text)));

    var foot = el("div", "tour-foot");

    var skip = el("button", "btn small tour-skip", t("Skip tour"));
    skip.type = "button";
    skip.addEventListener("click", quit);
    foot.appendChild(skip);

    var next = el(
      "button",
      "btn small primary",
      step.last ? t("Finish") : t("Next")
    );
    next.type = "button";
    next.addEventListener("click", advance);
    foot.appendChild(next);

    bubble.appendChild(foot);

    /* i18n walks the DOM on language switches; the bubble is fresh nodes, so
       give it one pass now. */
    if (window.I18n) window.I18n.apply(bubble);

    requestAnimationFrame(function () {
      position();
      bubble.classList.remove("enter");
      void bubble.offsetWidth;
      bubble.classList.add("enter");
      /* Arm the step: whatever done() reads now is "not done yet", even when
         it is already true - only a change after this advances on its own. */
      doneBaseline = readDone();
    });
  }

  function readDone() {
    var step = steps[stepIndex];
    if (!step || !step.done) return false;
    try {
      return step.done();
    } catch (_) {
      return false;
    }
  }

  function advance() {
    stepIndex += 1;
    if (stepIndex >= steps.length) {
      finish();
      return;
    }
    render();
  }

  function checkDone() {
    if (!root) return;
    if (readDone() !== true || doneBaseline === true) return;
    doneBaseline = true;
    advance();
  }

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(function () {
      frame = 0;
      position();
    });
  }

  /* Leaving the tour, whatever the door: Finish, Skip or Escape all count as
     seen, so the tour never re-opens itself on the next launch. */
  function quit() {
    if (root) markOnboarded();
    stop();
  }

  function finish() {
    var had = Boolean(root);
    quit();
    if (had && window.Board) {
      window.Board.toast(t("Tour finished - press ? any time for shortcuts."), {
        duration: 4000,
      });
    }
  }

  function stop() {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    window.removeEventListener("resize", schedule, true);
    window.removeEventListener("scroll", schedule, true);
    document.removeEventListener("keydown", onKey, true);
    if (root) {
      root.remove();
      root = null;
      hole = null;
      bubble = null;
    }
  }

  function onKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      quit();
    }
  }

  function start() {
    stop();
    steps = buildSteps();
    stepIndex = 0;

    root = el("div", "tour-root");
    hole = el("div", "tour-hole");
    hole.hidden = true;
    bubble = el("div", "tour-bubble");
    root.appendChild(hole);
    root.appendChild(bubble);
    document.body.appendChild(root);

    window.addEventListener("resize", schedule, true);
    window.addEventListener("scroll", schedule, true);
    document.addEventListener("keydown", onKey, true);

    render();
    /* The tick both watches for the step's action and re-aims the spotlight:
       views swap and modals open without a resize or scroll, so the hole and
       bubble would otherwise point at where the target used to be. */
    pollTimer = window.setInterval(function () {
      checkDone();
      position();
    }, 300);
  }

  window.FlipTour = {
    start: start,
    stop: stop,
    get isActive() {
      return Boolean(root);
    },
  };
})();
