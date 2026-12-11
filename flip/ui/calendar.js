/* The Calendar mode of the Timetable screen. The main view is a week with a
   real time axis: every lesson is placed at the timetable's own clock times,
   and the user can hold + drag on empty space to draw their own events. A
   compact month minimap jumps between weeks, and the full month grid stays
   available as a second layout. Nothing is copied: lessons re-read the board
   on every render, so the calendar can never drift from the timetable. */
(function () {
  "use strict";

  var weekEl = null;
  var weekScroll = null;
  var weekBody = null;
  var grid = null;
  var monthScroll = null;
  var view = null;
  var section = null;

  /* Monday of the week on display; defaults to the board's current week. */
  var weekAnchor = null;
  /* First of the month the full month grid shows. */
  var shown = null;
  var layout = "week";
  /* Where the week/month navigation stands right now; the "?" help bubble
     shows it, since the bar itself no longer names the period. */
  var periodText = "";

  var ZOOM_KEY = "flip.calendarZoom";
  var LAYOUT_KEY = "flip.calendarLayout";

  /* Minutes rendered at zoom 1: 30-minute slot = 34px, hour = 68px. */
  var PX_PER_MIN = 34 / 30;
  /* The drawn preview and new events snap to a step from Settings; Alt asks
     for the exact minute instead. */
  var SNAP_KEY = "flip.calendarSnap";
  /* The axis always shows at least the school morning the mock uses. */
  var DAY_START_MIN = 7 * 60;
  var DAY_END_MIN = 17 * 60;

  function snapMinutes() {
    try {
      var value = Number(window.localStorage.getItem(SNAP_KEY));
      return [1, 5, 10, 15].indexOf(value) >= 0 ? value : 15;
    } catch (_) {
      return 15;
    }
  }

  var WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  var DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  /* The board's day keys are the timetable's own column names: Mon..Sun. */
  var DAY_KEYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  var MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  var MAX_CHIPS = 3;

  /* ------------------------------------------------------------- helpers */

  function nowMinutes() {
    var now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }

  function minutesOf(text) {
    var parts = String(text || "").split(":");
    var hours = Number(parts[0]);
    var mins = Number(parts[1]);
    if (!isFinite(hours) || !isFinite(mins)) return null;
    return hours * 60 + mins;
  }

  function clockOf(minutes) {
    var value = ((Math.round(minutes) % 1440) + 1440) % 1440;
    var h = Math.floor(value / 60);
    var m = value % 60;
    return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;
  }

  function dateKey(date) {
    var m = date.getMonth() + 1;
    var d = date.getDate();
    return date.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (d < 10 ? "0" : "") + d;
  }

  function parseKey(text) {
    var parts = String(text || "").split("-");
    if (parts.length !== 3) return null;
    var y = Number(parts[0]);
    var m = Number(parts[1]);
    var d = Number(parts[2]);
    if (!isFinite(y) || !isFinite(m) || !isFinite(d)) return null;
    return new Date(y, m - 1, d);
  }

  function dayKeyOf(date) {
    return DAY_KEYS[(date.getDay() + 6) % 7];
  }

  function mondayOf(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
  }

  function sameDay(a, b) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  function colourOf(hue) {
    if (window.FlipColor) return window.FlipColor.subjectColorFromHue(hue);
    return { fill: "var(--panel-2)", text: "var(--ink)", border: "var(--accent)", badge: "var(--accent-soft)" };
  }

  function nextHue() {
    if (!window.FlipColor || !view) return 51;
    var hues = (view.subjects || []).map(function (subject) { return subject.hue; });
    hues = hues.concat((view.events || []).map(function (event) { return event.hue; }));
    return window.FlipColor.nextHue(hues);
  }

  /* -------------------------------------------------------------- blocks */

  /** Every lesson the timetable holds on one weekday, in clock order. */
  function lessonsOn(dayKey, dateKey) {
    if (!view) return [];
    var periods = view.periods || [];
    var cells = view.cells || {};
    var overrides = view.lessonOverrides || {};
    var lessons = [];
    periods.forEach(function (period) {
      if (period["break"]) return;
      var cell = cells[dayKey + "-" + period.id];
      if (!cell) return;
      /* A drag on the calendar stores this date's own times; the row the
         lesson comes from keeps its times every other week. */
      var over = overrides[dateKey + "#" + period.id];
      var startText = over ? over.start : period.start;
      var endText = over ? over.end : period.end;
      var start = minutesOf(startText);
      var end = minutesOf(endText);
      lessons.push({
        kind: "lesson",
        periodId: period.id,
        name: cell.name,
        room: cell.room,
        hue: cell.hue,
        subjectId: cell.subjectId,
        start: start === null ? 0 : start,
        end: end === null ? 1440 : end,
        range: startText + " – " + endText,
      });
    });
    return lessons;
  }

  /** The user's own events stored on the board for one date key. */
  function eventsOn(key) {
    if (!view) return [];
    return (view.events || [])
      .filter(function (event) { return event.date === key; })
      .map(function (event) {
        return {
          kind: "event",
          id: event.id,
          name: event.name,
          hue: event.hue,
          start: minutesOf(event.start),
          end: minutesOf(event.end),
          range: event.start + " – " + event.end,
        };
      });
  }

  function blocksOn(date) {
    return lessonsOn(dayKeyOf(date), dateKey(date))
      .concat(eventsOn(dateKey(date)))
      .sort(function (a, b) { return a.start - b.start || a.end - b.end; });
  }

  /** Greedy lane packing so overlapping blocks sit side by side. */
  function packLanes(blocks) {
    var lanes = [];
    blocks.forEach(function (block) {
      var lane = lanes.findIndex(function (end) { return end <= block.start; });
      if (lane < 0) {
        lanes.push(block.end);
        lane = lanes.length - 1;
      } else {
        lanes[lane] = block.end;
      }
      block.lane = lane;
    });
    blocks.forEach(function (block) { block.lanes = lanes.length; });
    return blocks;
  }

  /** A half-hidden time ("07:50 – 0…") is worse than none: the ellipsis eats
      the minutes the user needs. Once the blocks are laid out, any time line
      that still overflows its block goes away and the name stands alone. */
  function trimUnfitTimes(root, blockSelector, timeSelector) {
    root.querySelectorAll(blockSelector + " " + timeSelector).forEach(function (time) {
      if (time.scrollWidth > time.clientWidth + 1) {
        time.parentNode.removeChild(time);
      }
    });
  }

  /* ---------------------------------------------------------- week view */

  function weekRange() {
    var anchor = weekAnchor || mondayOf(new Date());
    weekAnchor = anchor;
    var days = [];
    for (var i = 0; i < 7; i++) {
      days.push(new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + i));
    }
    return days;
  }

  function renderWeek() {
    if (!weekEl || !view) return;
    var days = weekRange();
    var today = new Date();

    var lo = DAY_START_MIN;
    var hi = DAY_END_MIN;
    days.forEach(function (date) {
      blocksOn(date).forEach(function (block) {
        lo = Math.min(lo, Math.floor(block.start / 60) * 60);
        hi = Math.max(hi, Math.ceil(block.end / 30) * 30);
      });
    });

    var px = PX_PER_MIN * zoom;
    var height = (hi - lo) * px;
    /* Drawing and the edit popover need the same window on their own. */
    weekLo = lo;
    weekHi = hi;

    var frag = document.createDocumentFragment();

    var heads = Board.el("div", "cal-week-heads");
    heads.appendChild(Board.el("div", "cal-week-gutter", ""));
    days.forEach(function (date) {
      var head = Board.el(
        "div",
        "cal-week-head" + (sameDay(date, today) ? " today" : ""),
        DAY_NAMES[date.getDay()] + ", " + date.getDate() + " " + MONTHS_SHORT[date.getMonth()]
      );
      head.setAttribute("role", "columnheader");
      heads.appendChild(head);
    });
    frag.appendChild(heads);

    var body = Board.el("div", "cal-week-body");

    var gutter = Board.el("div", "cal-week-gutter cal-times");
    for (var m = lo; m <= hi; m += 30) {
      var label = Board.el("span", "cal-time", clockOf(m));
      label.style.top = ((m - lo) * px) + "px";
      gutter.appendChild(label);
    }
    body.appendChild(gutter);

    var now = nowMinutes();
    days.forEach(function (date) {
      var isToday = sameDay(date, today);
      var col = Board.el("div", "cal-col" + (isToday ? " today" : ""));
      col.style.height = height + "px";
      col.dataset.date = dateKey(date);

      packLanes(blocksOn(date)).forEach(function (block) {
        col.appendChild(weekBlock(block, lo, px, isToday && block.end < now));
      });

      if (isToday && now >= lo && now <= hi) {
        var line = Board.el("div", "cal-now");
        line.style.top = ((now - lo) * px) + "px";
        col.appendChild(line);
      }

      wireDraw(col);
      body.appendChild(col);
    });

    frag.appendChild(body);

    Board.clear(weekEl);
    weekEl.appendChild(frag);
    weekEl.style.setProperty("--cal-slot", (30 * px) + "px");
    weekEl.style.setProperty("--cal-height", height + "px");
    trimUnfitTimes(weekEl, ".cal-block", ".cal-block-time");

    periodText = MONTHS[days[0].getMonth()] + " " + days[0].getFullYear();
  }
  function weekBlock(block, lo, px, dim) {
    var colour = colourOf(block.hue);
    var node = Board.el("button", "cal-block " + block.kind + (dim ? " past" : ""));
    node.type = "button";
    var width = 100 / block.lanes;
    node.style.top = ((block.start - lo) * px) + "px";
    node.style.height = Math.max(14, (block.end - block.start) * px - 2) + "px";
    node.style.left = "calc(" + block.lane * width + "% + 2px)";
    node.style.width = "calc(" + width + "% - 4px)";
    node.style.setProperty("--subj", colour.mark);
    node.style.setProperty("--subj-fill", colour.fill);
    node.style.setProperty("--subj-ink", colour.text);
    node.style.setProperty("--subj-edge", colour.edge);
    node.appendChild(Board.el("span", "cal-block-name", block.name));
    if ((block.end - block.start) * px > 34) {
      node.appendChild(Board.el("span", "cal-block-time", block.range));
    }
    node.setAttribute("aria-label", block.range + ", " + block.name);
    /* Every block stretches from its top or bottom edge. For an event that
       resizes the event; for a lesson it moves the timetable row's time, the
       same edit the row's own dialog makes. */
    node.appendChild(Board.el("span", "cal-grip top"));
    node.appendChild(Board.el("span", "cal-grip bottom"));
    node.addEventListener("pointerdown", function (down) {
      if (down.pointerType !== "mouse" || down.button !== 0) return;
      var grip = down.target.closest(".cal-grip");
      if (!grip) return;
      startResize(down, node, block, grip.classList.contains("top") ? "top" : "bottom");
    });
    node.addEventListener("click", function () {
      /* A resize ends with a click on the same block; it must not open the
         editor the stretch just sized. */
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      if (block.kind === "lesson") {
        if (window.Tasks) {
          window.Tasks.openForSubject(block.subjectId, block.name);
        }
        return;
      }
      openEventPopover(block.id);
    });
    /* Right-click offers the same edits the click and grips do. */
    node.addEventListener("contextmenu", function (event) {
      event.preventDefault();
      var t = window.I18n ? window.I18n.t : function (text) { return text; };
      var col = node.parentNode;
      var dateKeyValue = col && col.dataset ? col.dataset.date : "";
      var items = [
        {
          label: t("Edit…"),
          run: function () {
            if (block.kind === "lesson") {
              if (window.Tasks) window.Tasks.openForSubject(block.subjectId, block.name);
            } else {
              openEventPopover(block.id);
            }
          },
        },
        { label: t("Set exact time…"), run: function () { editBlockTimes(block, dateKeyValue); } },
      ];
      if (block.kind === "event") {
        items.push({
          label: t("Duplicate"),
          run: function () {
            Board.action({
              kind: "saveEvent",
              id: null,
              date: dateKeyValue,
              start: clockOf(block.start),
              end: clockOf(block.end),
              name: block.name,
              hue: Number(block.hue),
            });
          },
        });
      }
      items.push({
        label: t("Delete"),
        danger: true,
        confirm: block.kind === "lesson" ? t("Delete this lesson?") : t("Delete this event?"),
        run: function () {
          if (block.kind === "lesson") {
            var date = parseKey(dateKeyValue) || new Date();
            Board.action({ kind: "clearCell", day: dayKeyOf(date), periodId: block.periodId });
          } else {
            Board.action({ kind: "deleteEvent", id: block.id }).then(function (ok) {
              if (ok) {
                Board.toast("Event deleted", "Undo", function () { Board.undo(); });
              }
            });
          }
        },
      });
      Board.menu({ x: event.clientX, y: event.clientY }, items);
    });
    return node;
  }

  /* ---------------------------------------------------------- month view */

  function renderMonth() {
    if (!grid || !view) return;
    var target = shown || new Date();
    var first = new Date(target.getFullYear(), target.getMonth(), 1);
    shown = first;

    periodText = MONTHS[first.getMonth()] + " " + first.getFullYear();

    var today = new Date();
    /* Weeks run Sunday to Saturday: one lead cell for the first week's gap. */
    var lead = first.getDay();
    var start = new Date(first.getFullYear(), first.getMonth(), 1 - lead);
    var dayCount = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    var weeks = Math.ceil((lead + dayCount) / 7);

    var frag = document.createDocumentFragment();

    WEEKDAYS.forEach(function (name) {
      var head = Board.el("div", "cal-weekday", name);
      head.setAttribute("role", "columnheader");
      frag.appendChild(head);
    });

    var timetableEmpty = !(view.days || []).length || !Object.keys(view.cells || {}).length;

    for (var i = 0; i < weeks * 7; i++) {
      var date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      var isToday = sameDay(date, today);
      var cell = Board.el("div", "cal-day" + (isToday ? " today" : ""));
      cell.setAttribute("role", "gridcell");
      var out = date.getMonth() !== first.getMonth();
      if (out) cell.classList.add("out");

      var num = Board.el("span", "cal-num", String(date.getDate()));
      if (isToday) num.setAttribute("aria-label", "Today");
      cell.appendChild(num);

      var blocks = out ? [] : blocksOn(date);
      if (!timetableEmpty || blocks.length) {
        blocks.slice(0, MAX_CHIPS).forEach(function (block) {
          cell.appendChild(eventChip(block, isToday && block.end < nowMinutes()));
        });
        if (blocks.length > MAX_CHIPS) {
          cell.appendChild(
            Board.el("span", "cal-more", "+" + (blocks.length - MAX_CHIPS) + " more")
          );
        }
        if (!blocks.length && isToday) {
          cell.appendChild(Board.el("span", "cal-free", "No classes"));
        }
      } else if (!out && timetableEmpty && isToday) {
        cell.appendChild(Board.el("span", "cal-free", "No timetable"));
      }

      frag.appendChild(cell);
    }

    Board.clear(grid);
    grid.appendChild(frag);
    trimUnfitTimes(grid, ".cal-chip", ".cal-chip-time");
  }

  function eventChip(block, dim) {
    var colour = colourOf(block.hue);
    var chip = Board.el("button", "cal-chip" + (dim ? " past" : ""));
    chip.type = "button";
    chip.style.setProperty("--subj", colour.mark);
    chip.style.setProperty("--subj-fill", colour.fill);
    chip.style.setProperty("--subj-ink", colour.text);
    chip.style.setProperty("--subj-edge", colour.edge);
    chip.appendChild(Board.el("span", "cal-chip-time", block.range));
    chip.appendChild(Board.el("span", "cal-chip-name", block.name));
    chip.setAttribute(
      "aria-label",
      block.range + ", " + block.name + (block.room ? ", " + block.room : "")
    );
    chip.addEventListener("click", function () {
      if (block.kind === "event") {
        setLayout("week");
        weekAnchor = mondayOf(parseKey(dateKeyOfChip(chip)) || weekAnchor || new Date());
        render();
        openEventPopover(block.id);
        return;
      }
      if (window.Tasks) {
        window.Tasks.openForSubject(block.subjectId, block.name);
      }
    });
    return chip;
  }

  /* The chip carries no date of its own; the cell it sits in does. */
  function dateKeyOfChip(chip) {
    var cell = chip.closest(".cal-day");
    if (!cell) return "";
    var nums = cell.querySelectorAll(".cal-num");
    if (!nums.length) return "";
    var first = shown || new Date();
    var day = Number(nums[0].textContent);
    if (!isFinite(day)) return "";
    return dateKey(new Date(first.getFullYear(), first.getMonth(), day));
  }

  /* -------------------------------------------------------- draw to create */

  var HOLD_MS = 300;
  var draw = null;

  function clearPreview() {
    weekEl.querySelectorAll(".cal-draw-preview").forEach(function (node) {
      node.parentNode.removeChild(node);
    });
  }

  function paintPreview() {
    clearPreview();
    if (!draw || !draw.armed) return;
    var px = PX_PER_MIN * zoom;
    var lo = draw.lo;
    var node = Board.el("div", "cal-draw-preview");
    node.style.top = ((draw.startMin - lo) * px) + "px";
    node.style.height = Math.max(px * 10, (draw.endMin - draw.startMin) * px) + "px";
    draw.col.appendChild(node);
  }

  function cancelDraw() {
    if (!draw) return;
    clearTimeout(draw.timer);
    document.removeEventListener("pointermove", onDrawMove, true);
    document.removeEventListener("pointerup", onDrawUp, true);
    document.removeEventListener("keydown", draw.onKey, true);
    weekEl.classList.remove("drawing");
    clearPreview();
    hideDragTip();
    draw = null;
  }

  function minuteAt(col, event) {
    var rect = col.getBoundingClientRect();
    var px = PX_PER_MIN * zoom;
    /* Pixels over pixels-per-minute is minutes from the top of the axis. */
    return draw.lo + (event.clientY - rect.top) / px;
  }

  function snap(minute, event) {
    /* Alt asks for the exact minute; otherwise the step from Settings. */
    var step = event && event.altKey ? 1 : snapMinutes();
    return Math.round(minute / step) * step;
  }

  /* A live "07:50 – 08:35" pill that follows the pointer while a block is
     being drawn or a grip dragged. One element, reused for every drag. */
  var dragTip = null;
  function showDragTip(x, y, text) {
    if (!dragTip) {
      dragTip = Board.el("span", "cal-drag-tip");
      document.body.appendChild(dragTip);
    }
    dragTip.textContent = text;
    dragTip.style.left = "0px";
    dragTip.style.top = "0px";
    dragTip.classList.add("on");
    /* Keep the pill inside the window when the pointer nears an edge. */
    var rect = dragTip.getBoundingClientRect();
    dragTip.style.left =
      Math.max(8, Math.min(x + 14, window.innerWidth - rect.width - 8)) + "px";
    dragTip.style.top =
      Math.max(8, Math.min(y + 14, window.innerHeight - rect.height - 8)) + "px";
  }
  function hideDragTip() {
    if (dragTip) dragTip.classList.remove("on");
  }
  function dragRangeText(a, b) {
    return clockOf(Math.min(a, b)) + " – " + clockOf(Math.max(a, b));
  }

  function onDrawMove(event) {
    if (!draw || !draw.armed) return;
    var minute = minuteAt(draw.col, event);
    if (minute === null) return;
    /* The block stays on the axis even when the pointer runs past its ends. */
    var snapped = snap(Math.max(weekLo, Math.min(weekHi, minute)), event);
    if (snapped !== draw.endMin) {
      draw.endMin = snapped;
      draw.moved = true;
      paintPreview();
    }
    showDragTip(event.clientX, event.clientY, dragRangeText(draw.startMin, draw.endMin));
  }

  function onDrawUp() {
    if (!draw || !draw.armed) {
      cancelDraw();
      return;
    }
    var col = draw.col;
    var startMin = Math.min(draw.startMin, draw.endMin);
    var endMin = Math.max(draw.startMin, draw.endMin);
    if (endMin - startMin < snapMinutes()) endMin = startMin + 60;
    document.removeEventListener("pointermove", onDrawMove, true);
    document.removeEventListener("pointerup", onDrawUp, true);
    document.removeEventListener("keydown", draw.onKey, true);
    weekEl.classList.remove("drawing");
    hideDragTip();
    /* The preview stays on the grid while the naming popover is open; the
       popover's close wipes it, and a save replaces it with the real block. */
    draw = null;
    openEventPopover(null, {
      date: col.dataset.date,
      start: startMin,
      end: endMin,
      col: col,
    });
  }

  /** Arms a draw when the pointer rests on empty column space: hold, drag
      down, release. A quick click disarms itself and does nothing. */
  function wireDraw(col) {
    /* Right-click on empty space starts a new event at that minute. */
    col.addEventListener("contextmenu", function (event) {
      if (event.target.closest(".cal-block")) return;
      if (!view) return;
      event.preventDefault();
      var t = window.I18n ? window.I18n.t : function (text) { return text; };
      var rect = col.getBoundingClientRect();
      var px = PX_PER_MIN * zoom;
      var minute = snap(weekLo + (event.clientY - rect.top) / px, event);
      minute = Math.max(weekLo, Math.min(weekHi, minute));
      Board.menu({ x: event.clientX, y: event.clientY }, [
        {
          label: t("New event here…"),
          run: function () {
            openEventPopover(null, {
              date: col.dataset.date,
              start: minute,
              end: Math.min(weekHi, minute + 60),
              col: col,
            });
          },
        },
      ]);
    });
    col.addEventListener("pointerdown", function (event) {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      if (event.target.closest(".cal-block")) return;
      if (!view) return;
      /* The drag must not select text or start a native drag under the
         preview. */
      event.preventDefault();
      cancelDraw();
      var rect = col.getBoundingClientRect();
      var px = PX_PER_MIN * zoom;
      var lo = dayLo();
      var startMin = snap(lo + (event.clientY - rect.top) / px, event);
      draw = {
        col: col,
        lo: lo,
        startMin: startMin,
        endMin: startMin,
        armed: false,
        moved: false,
        onKey: function (keyEvent) {
          if (keyEvent.key === "Escape") {
            keyEvent.preventDefault();
            cancelDraw();
          }
        },
        timer: window.setTimeout(function () {
          if (!draw) return;
          draw.armed = true;
          weekEl.classList.add("drawing");
          paintPreview();
        }, HOLD_MS),
      };
      document.addEventListener("pointermove", onDrawMove, true);
      document.addEventListener("pointerup", onDrawUp, true);
      document.addEventListener("keydown", draw.onKey, true);
    });
  }

  /* The minute window the week currently renders; renderWeek records it. */
  var weekLo = DAY_START_MIN;
  var weekHi = DAY_END_MIN;
  function dayLo() {
    return weekLo;
  }

  /* -------------------------------------------------------- edge resize */

  var resize = null;
  var suppressClick = false;

  function startResize(down, node, block, edge) {
    down.preventDefault();
    down.stopPropagation();
    cancelDraw();
    var col = node.parentNode;
    resize = {
      node: node,
      id: block.id,
      kind: block.kind,
      periodId: block.periodId,
      date: col ? col.dataset.date : "",
      name: block.name,
      hue: block.hue,
      edge: edge,
      px: PX_PER_MIN * zoom,
      start: block.start,
      end: block.end,
      moved: false,
      onKey: function (keyEvent) {
        if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          cancelResize(true);
        }
      },
    };
    weekEl.classList.add("resizing");
    document.addEventListener("pointermove", onResizeMove, true);
    document.addEventListener("pointerup", onResizeUp, true);
    document.addEventListener("keydown", resize.onKey, true);
  }

  function cancelResize(repaint) {
    if (!resize) return;
    document.removeEventListener("pointermove", onResizeMove, true);
    document.removeEventListener("pointerup", onResizeUp, true);
    document.removeEventListener("keydown", resize.onKey, true);
    weekEl.classList.remove("resizing");
    hideDragTip();
    resize = null;
    if (repaint) render();
  }

  function onResizeMove(event) {
    if (!resize) return;
    var col = resize.node.parentNode;
    if (!col) return;
    var rect = col.getBoundingClientRect();
    /* Alt asks for the exact minute; otherwise the edge lands on the step
       from Settings. The fold guard uses the same step, so Alt can make a
       one-minute block but the default step never folds below itself. */
    var step = event.altKey ? 1 : snapMinutes();
    var minute = snap(weekLo + (event.clientY - rect.top) / resize.px, event);
    /* The grabbed edge follows the pointer; the other edge never moves, and
       the block can never fold below one step. */
    minute = Math.max(weekLo, Math.min(weekHi, minute));
    var start = resize.start;
    var end = resize.end;
    if (resize.edge === "top") {
      start = Math.min(minute, resize.end - step);
    } else {
      end = Math.max(minute, resize.start + step);
    }
    if (start === resize.start && end === resize.end) return;
    resize.start = start;
    resize.end = end;
    resize.moved = true;
    paintResize();
    showDragTip(event.clientX, event.clientY, dragRangeText(resize.start, resize.end));
  }

  function paintResize() {
    var node = resize.node;
    node.style.top = ((resize.start - weekLo) * resize.px) + "px";
    node.style.height = Math.max(14, (resize.end - resize.start) * resize.px - 2) + "px";
    var tall = (resize.end - resize.start) * resize.px > 34;
    node.classList.toggle("short", !tall);
    var time = node.querySelector(".cal-block-time");
    if (tall) {
      if (!time) {
        time = Board.el("span", "cal-block-time");
        node.appendChild(time);
      }
      time.textContent = clockOf(resize.start) + " – " + clockOf(resize.end);
    }
  }

  function onResizeUp() {
    if (!resize) return;
    var done = resize;
    cancelResize(false);
    hideDragTip();
    if (!done.moved) return;
    /* The painted block already shows the new size; the render after the
       save replaces it with the stored one. The flag dies with this tick in
       case the release happened off the block and fires no click at all. */
    suppressClick = true;
    window.setTimeout(function () { suppressClick = false; }, 0);
    if (done.kind === "lesson") {
      /* A lesson's drag stores this date's own times: the timetable row the
         lesson comes from keeps its times every other week. The backend
         refuses an impossible range; the repaint then restores the old size. */
      Board.action({
        kind: "overrideLesson",
        date: done.date,
        periodId: done.periodId,
        start: clockOf(done.start),
        end: clockOf(done.end),
      }).then(function (ok) {
        if (ok) {
          Board.toast("Lesson resized", "Undo", function () {
            Board.undo();
          });
        } else {
          render();
          Board.toast("That time was not saved");
        }
      });
      return;
    }
    Board.action({
      kind: "saveEvent",
      id: done.id,
      date: done.date,
      start: clockOf(done.start),
      end: clockOf(done.end),
      name: done.name,
      hue: Number(done.hue),
    }).then(function (ok) {
      if (ok) {
        Board.toast("Event resized", "Undo", function () {
          Board.undo();
        });
      }
    });
  }  /* ------------------------------------------------------- event popover */

  /** "Set exact time…" on a week block: a lesson stores this date's own
      times (an override), an event saves itself. */
  function editBlockTimes(block, dateKeyValue) {
    var t = window.I18n ? window.I18n.t : function (text) { return text; };
    Board.timeRangeDialog({
      title: block.name,
      startMin: block.start,
      endMin: block.end,
      onSave: function (start, end) {
        if (block.kind === "lesson") {
          return Board.action({
            kind: "overrideLesson",
            date: dateKeyValue,
            periodId: block.periodId,
            start: clockOf(start),
            end: clockOf(end),
          }).then(function (ok) {
            if (ok) {
              Board.toast("Lesson moved", "Undo", function () { Board.undo(); });
            } else {
              Board.toast("That time was not saved");
            }
          });
        }
        return Board.action({
          kind: "saveEvent",
          id: block.id,
          date: dateKeyValue,
          start: clockOf(start),
          end: clockOf(end),
          name: block.name,
          hue: Number(block.hue),
        }).then(function (ok) {
          if (ok) {
            Board.toast("Event saved", "Undo", function () { Board.undo(); });
          }
        });
      },
    });
  }

  function openEventPopover(id, drawn) {
    var event = null;
    if (id) {
      event = (view.events || []).find(function (candidate) { return candidate.id === id; });
      if (!event) return;
    }
    var dateKeyValue = event ? event.date : drawn.date;
    var date = parseKey(dateKeyValue) || new Date();
    var startMin = event ? minutesOf(event.start) : drawn.start;
    var endMin = event ? minutesOf(event.end) : drawn.end;
    var hue = event ? event.hue : nextHue();

    var pop = document.createElement("div");
    pop.className = "draw-pop cal-draw-pop";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", event ? "Edit event" : "New event");

    var head = Board.el("div", "draw-pop-head");
    head.appendChild(Board.el("span", "draw-pop-title",
      DAY_NAMES[date.getDay()] + ", " + date.getDate() + " " + MONTHS_SHORT[date.getMonth()]));
    var close = Board.el("button", "icon-btn", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Cancel");
    head.appendChild(close);
    pop.appendChild(head);

    var nameField = Board.el("label", "field");
    nameField.appendChild(Board.el("span", "", "Name"));
    var nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.maxLength = 40;
    nameInput.placeholder = "Study session";
    nameInput.autocomplete = "off";
    nameInput.value = event ? event.name : "";
    nameField.appendChild(nameInput);
    pop.appendChild(nameField);

    var times = Board.el("div", "draw-pop-times");
    var startField = Board.el("label", "field");
    startField.appendChild(Board.el("span", "", "From"));
    var startInput = document.createElement("input");
    startInput.type = "time";
    startInput.value = clockOf(startMin);
    startField.appendChild(startInput);
    var endField = Board.el("label", "field");
    endField.appendChild(Board.el("span", "", "To"));
    var endInput = document.createElement("input");
    endInput.type = "time";
    endInput.value = clockOf(endMin);
    endField.appendChild(endInput);
    times.appendChild(startField);
    times.appendChild(endField);
    pop.appendChild(times);

    var colourField = Board.el("div", "field");
    colourField.appendChild(Board.el("span", "", "Color"));
    var slider = window.FlipColor
      ? window.FlipColor.hueSlider({
          value: hue,
          label: "Color",
          onChange: function (next) { hue = next; },
          onCommit: function (next) { hue = next; },
        })
      : null;
    if (slider) colourField.appendChild(slider.element);
    pop.appendChild(colourField);

    var error = Board.el("p", "form-error");
    error.hidden = true;
    pop.appendChild(error);

    var actions = Board.el("div", "draw-pop-actions");
    var remove = null;
    if (event) {
      remove = Board.el("button", "btn danger", "Delete");
      remove.type = "button";
      actions.appendChild(remove);
    }
    var save = Board.el("button", "btn primary", event ? "Save" : "Add event");
    save.type = "button";
    var cancel = Board.el("button", "btn", "Cancel");
    cancel.type = "button";
    actions.appendChild(cancel);
    actions.appendChild(save);
    pop.appendChild(actions);

    function closePop() {
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("keydown", onKey, true);
      if (pop.parentNode) pop.parentNode.removeChild(pop);
      /* A cancelled draw takes its preview home with it; a save re-renders
         first, so the preview the render cleared is already gone. */
      clearPreview();
    }

    function onOutside(click) {
      if (!pop.contains(click.target)) closePop();
    }

    function onKey(keyEvent) {
      if (keyEvent.key === "Escape") {
        keyEvent.preventDefault();
        closePop();
      }
    }

    function saveEvent() {
      var name = nameInput.value.trim();
      if (!name) {
        error.textContent = "Event name is required.";
        error.hidden = false;
        return;
      }
      var start = minutesOf(startInput.value);
      var end = minutesOf(endInput.value);
      if (start === null || end === null || end <= start) {
        error.textContent = "The end time must be after the start.";
        error.hidden = false;
        return;
      }
      Board.action({
        kind: "saveEvent",
        id: event ? event.id : null,
        date: dateKey(date),
        start: clockOf(start),
        end: clockOf(end),
        name: name,
        hue: Number(hue),
      }).then(function (ok) {
        closePop();
        if (!ok) return;
        Board.toast(event ? "Event saved" : "Event added", "Undo", function () {
          Board.undo();
        });
      });
    }

    save.addEventListener("click", saveEvent);
    nameInput.addEventListener("keydown", function (keyEvent) {
      if (keyEvent.key === "Enter") {
        keyEvent.preventDefault();
        saveEvent();
      }
    });
    if (remove) {
      remove.addEventListener("click", function () {
        Board.action({ kind: "deleteEvent", id: event.id }).then(function (ok) {
          closePop();
          if (ok) Board.toast("Event deleted", "Undo", function () { Board.undo(); });
        });
      });
    }
    cancel.addEventListener("click", closePop);
    close.addEventListener("click", closePop);
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("keydown", onKey, true);

    document.body.appendChild(pop);
    /* Anchor beside the block itself — the drawn range or the stored event —
       never the whole column, and never a column that a re-render replaced. */
    var anchorRect = anchorFor(
      event ? event.date : drawn.date,
      event ? minutesOf(event.start) : drawn.start,
      event ? minutesOf(event.end) : drawn.end
    );
    var width = pop.offsetWidth;
    var height = pop.offsetHeight;
    var left = (anchorRect.right || anchorRect.left) + 10;
    if (left + width > window.innerWidth - 12) {
      left = (anchorRect.left || anchorRect.right) - width - 10;
    }
    pop.style.left = Math.round(Math.max(12, left)) + "px";
    var topCap = window.innerHeight - height - 12;
    pop.style.top =
      Math.round(Math.max(12, Math.min(anchorRect.top, Math.max(12, topCap)))) + "px";
    nameInput.focus({ preventScroll: true });
  }

  /** Where a block spanning start–end sits on screen right now. */
  function anchorFor(dateKeyValue, startMin, endMin) {
    var col = weekEl && weekEl.querySelector('.cal-col[data-date="' + dateKeyValue + '"]');
    if (!col) return { left: 80, right: 80, top: 80 };
    var px = PX_PER_MIN * zoom;
    var rect = col.getBoundingClientRect();
    var top = rect.top + (startMin - weekLo) * px;
    var bottom = rect.top + (endMin - weekLo) * px;
    return { left: rect.left, right: rect.right, top: top, bottom: bottom };
  }

  /* ---------------------------------------------------------------- zoom */

  var zoom = 1;

  function applyZoom(value) {
    zoom = value;
    if (grid) grid.style.setProperty("--cal-zoom", String(value));
  }

  function readZoom() {
    var raw = Number(window.localStorage.getItem(ZOOM_KEY));
    /* Zoom never goes under 100%: below that the labels and block text
       cramp and clip, so the range starts where the text still fits. */
    return raw >= 1 && raw <= 1.8 ? raw : 1;
  }

  function wireZoom(scroller) {
    if (!scroller) return;
    scroller.addEventListener("wheel", function (event) {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      var current = readZoom();
      var next = Math.round((current + (event.deltaY < 0 ? 0.1 : -0.1)) * 10) / 10;
      next = Math.max(1, Math.min(1.8, next));
      /* Always persist, so a stale sub-100% value from an older build gets
         cleaned out on the very first scroll. */
      try {
        window.localStorage.setItem(ZOOM_KEY, String(next));
      } catch (_) {
        /* the zoom still applies for this session */
      }
      if (next === current) return;
      applyZoom(next);
      render();
    }, { passive: false });
  }

  /* ------------------------------------------------------------ plumbing */

  var MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function setLayout(next) {
    layout = next === "month" ? "month" : "week";
    try {
      window.localStorage.setItem(LAYOUT_KEY, layout);
    } catch (_) {
      /* session-only choice */
    }
    paintLayout();
    render();
  }

  function paintLayout() {
    var weekActive = layout === "week";
    document.getElementById("cal-mode-week").classList.toggle("active", weekActive);
    document.getElementById("cal-mode-week").setAttribute("aria-pressed", String(weekActive));
    document.getElementById("cal-mode-month").classList.toggle("active", !weekActive);
    document.getElementById("cal-mode-month").setAttribute("aria-pressed", String(!weekActive));
    weekBody.hidden = !weekActive;
    monthScroll.hidden = weekActive;
  }

  function render() {
    if (layout === "month") {
      renderMonth();
    } else {
      renderWeek();
    }
  }

  function step(delta) {
    if (layout === "month") {
      var base = shown || new Date();
      shown = new Date(base.getFullYear(), base.getMonth() + delta, 1);
    } else {
      weekAnchor = weekAnchor || mondayOf(new Date());
      weekAnchor = new Date(weekAnchor.getFullYear(), weekAnchor.getMonth(), weekAnchor.getDate() + delta * 7);
    }
    /* The grid glides in the direction the user is going. */
    var host = layout === "month" ? monthScroll : weekScroll;
    if (window.FlipMotion) {
      FlipMotion.slide(host, delta, render);
    } else {
      render();
    }
  }

  function goToday() {
    var today = new Date();
    if (layout === "month") {
      shown = new Date(today.getFullYear(), today.getMonth(), 1);
    } else {
      weekAnchor = mondayOf(today);
    }
    render();
  }

  function show() {
    if (!inited) return;
    /* The timetable may have moved on while the pane was hidden: the show
       always redraws from the board. */
    render();
  }

  var inited = false;

  function init() {
    if (inited) return;
    weekEl = document.getElementById("cal-week");
    weekScroll = document.getElementById("cal-week-scroll");
    weekBody = document.getElementById("cal-week-body");
    grid = document.getElementById("cal-grid");
    monthScroll = document.getElementById("cal-month-scroll");
    section = document.getElementById("timetable");
    if (!weekEl || !grid) return;
    inited = true;

    try {
      var savedLayout = window.localStorage.getItem(LAYOUT_KEY);
      if (savedLayout === "month" || savedLayout === "week") layout = savedLayout;
    } catch (_) {
      /* default layout */
    }

    document.getElementById("cal-mode-week").addEventListener("click", function () {
      setLayout("week");
    });
    document.getElementById("cal-mode-month").addEventListener("click", function () {
      setLayout("month");
    });
    document.getElementById("cal-prev").addEventListener("click", function () {
      step(-1);
    });
    document.getElementById("cal-next").addEventListener("click", function () {
      step(1);
    });
    document.getElementById("cal-today").addEventListener("click", goToday);

    wireHelp();

    wireZoom(weekScroll);
    wireZoom(monthScroll);
    applyZoom(readZoom());

    /* Midnight must turn the today ring over without waiting for a re-render
       of the whole screen. */
    window.setInterval(function () {
      if (!section || section.hidden) return;
      if (window.Timetable && window.Timetable.getMode() !== "calendar") return;
      render();
    }, 60000);

    Board.on(function (next) {
      if (!next) return;
      view = next;
      if (section && !section.hidden && window.Timetable && window.Timetable.getMode() === "calendar") {
        render();
      }
    });

    /* Coming back to the Timetable screen in calendar mode: catch up on
       whatever changed while the pane was hidden. */
    if (section && window.MutationObserver) {
      new MutationObserver(function () {
        if (!section.hidden && window.Timetable && window.Timetable.getMode() === "calendar") {
          render();
        }
      }).observe(section, { attributes: true, attributeFilter: ["hidden"] });
    }
  }

  /* ---------------------------------------------------------------- help */

  /** The small "?" circle beside the title: what the calendar can do, for
      whoever needs it — the period on show, where lessons come from, and
      how to draw, zoom and move. */
  function wireHelp() {
    var btn = document.getElementById("cal-help");
    if (!btn) return;
    btn.addEventListener("click", function () {
      var open = document.getElementById("cal-help-pop");
      if (open) {
        open.parentNode.removeChild(open);
        return;
      }
      var pop = document.createElement("div");
      pop.className = "cal-help-pop";
      pop.id = "cal-help-pop";
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-label", "Calendar help");
      pop.appendChild(Board.el("p", "",
        "Lessons come from your timetable. Hold and drag on the grid to add your own events."));
      pop.appendChild(Board.el("p", "",
        "Ctrl + scroll to zoom. The arrows move a week or month, Today jumps back."));
      document.body.appendChild(pop);
      var rect = btn.getBoundingClientRect();
      var left = Math.min(rect.left, window.innerWidth - pop.offsetWidth - 12);
      pop.style.left = Math.max(12, left) + "px";
      var topCap = window.innerHeight - pop.offsetHeight - 12;
      pop.style.top = Math.min(rect.bottom + 8, Math.max(12, topCap)) + "px";

      function close() {
        document.removeEventListener("pointerdown", onOutside, true);
        document.removeEventListener("keydown", onKey, true);
        if (pop.parentNode) pop.parentNode.removeChild(pop);
      }
      function onOutside(click) {
        if (!pop.contains(click.target) && !btn.contains(click.target)) close();
      }
      function onKey(keyEvent) {
        if (keyEvent.key === "Escape") {
          keyEvent.preventDefault();
          close();
        }
      }
      document.addEventListener("pointerdown", onOutside, true);
      document.addEventListener("keydown", onKey, true);
    });
  }

  window.Calendar = {
    init: init,
    show: show,
    period: function () { return periodText; },
  };
})();
