const STORAGE_KEYS = {
  active: "timerapp.active",
  history: "timerapp.history",
  names: "timerapp.names",
};

const minutesInput = document.getElementById("timer-minutes");
const startBtn = document.getElementById("start-btn");
const quickNames = document.getElementById("quick-names");
const activeGroups = document.getElementById("active-groups");
const activeEmpty = document.getElementById("active-empty");
const historyFilters = document.getElementById("history-filters");
const historyGroups = document.getElementById("history-groups");
const historyEmpty = document.getElementById("history-empty");
const toast = document.getElementById("toast");
const alarmSound = document.getElementById("alarm-sound");

let activeTimers = loadJSON(STORAGE_KEYS.active, []);
let history = loadJSON(STORAGE_KEYS.history, []);
let savedNames = loadJSON(STORAGE_KEYS.names, ["BB", "Hellodev"]);

// "Personal" is merged into "Other" (names, running timers and history). Runs once; later loads change nothing.
(function mergePersonalIntoOther() {
  const isPersonal = (n) => typeof n === "string" && n.trim().toLowerCase() === "personal";
  const isOther = (n) => typeof n === "string" && n.trim().toLowerCase() === "other";
  let changedNames = false;
  let changedActive = false;
  let changedHistory = false;
  if (savedNames.some(isPersonal)) {
    const hadOther = savedNames.some(isOther);
    const merged = [];
    savedNames.forEach((n) => {
      if (isPersonal(n)) {
        if (hadOther || merged.includes("Other")) return;
        merged.push("Other");
      } else if (!merged.includes(n)) {
        merged.push(n);
      }
    });
    savedNames = merged;
    changedNames = true;
  }
  activeTimers.forEach((t) => {
    if (isPersonal(t.name)) {
      t.name = "Other";
      changedActive = true;
    }
  });
  history.forEach((e) => {
    if (isPersonal(e.name)) {
      e.name = "Other";
      changedHistory = true;
    }
  });
  if (changedNames) localStorage.setItem(STORAGE_KEYS.names, JSON.stringify(savedNames));
  if (changedActive) localStorage.setItem(STORAGE_KEYS.active, JSON.stringify(activeTimers));
  if (changedHistory) localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history));
})();

let selectedName = savedNames[0] || null;
let historyFilter = "today";
let expandedGroups = new Set();
let toastTimeout = null;

if (window.Notification && Notification.permission === "default") {
  Notification.requestPermission();
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function saveActive() {
  localStorage.setItem(STORAGE_KEYS.active, JSON.stringify(activeTimers));
}

function saveHistory() {
  localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history));
}

function saveNames() {
  localStorage.setItem(STORAGE_KEYS.names, JSON.stringify(savedNames));
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function formatClock(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatDateTime(ts) {
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isToday(ts) {
  const d = new Date(ts);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

// Monday 00:00 of this week, shifted by whole weeks (-1 = last week, 1 = next week)
function weekStart(offset) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + offset * 7);
}

// First day of this month, shifted by whole months (-1 = last month)
function monthStart(offset) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + offset, 1);
}

const inWeek = (offset) => (ts) => ts >= weekStart(offset).getTime() && ts < weekStart(offset + 1).getTime();
const inMonth = (offset) => (ts) => ts >= monthStart(offset).getTime() && ts < monthStart(offset + 1).getTime();

const HISTORY_FILTERS = {
  today: isToday,
  week: inWeek(0),
  lastWeek: inWeek(-1),
  month: inMonth(0),
  lastMonth: inMonth(-1),
};
const HISTORY_EMPTY = {
  today: "today yet",
  week: "this week yet",
  lastWeek: "last week",
  month: "this month yet",
  lastMonth: "last month",
};
const HISTORY_RANGE_LABELS = {
  week: () => weekRangeLabel(0),
  lastWeek: () => weekRangeLabel(-1),
  month: () => monthRangeLabel(0),
  lastMonth: () => monthRangeLabel(-1),
};

function formatDuration(minutes) {
  const rounded = Math.round(minutes);
  if (rounded % 60 === 0) {
    const h = rounded / 60;
    return `${h} hr${h !== 1 ? "s" : ""}`;
  }
  if (rounded < 60) return `${rounded} min`;
  const h = Math.floor(rounded / 60);
  const m = rounded % 60;
  return `${h}h ${m}m`;
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toast.hidden = true;
  }, 4000);
}

function notify(name) {
  showToast(`"${name}" timer finished!`);
  try {
    alarmSound.currentTime = 0;
    alarmSound.play().catch(() => {});
  } catch (e) {}
  if (window.Notification && Notification.permission === "granted") {
    new Notification("Timer finished", { body: `"${name}" is done.` });
  }
}

// --- Saved names (the only way to pick a timer's name — no free-text field) ---

function addName() {
  const name = (window.prompt("New timer name:") || "").trim();
  if (!name) return;
  if (!savedNames.includes(name)) {
    savedNames.push(name);
    saveNames();
  }
  selectedName = name;
  render();
}

function renderQuickNames() {
  quickNames.innerHTML = "";

  savedNames.forEach((name) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    if (selectedName === name) chip.classList.add("active");

    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = "chip-btn";
    selectBtn.textContent = name;
    selectBtn.addEventListener("click", () => {
      selectedName = name;
      render();
    });
    chip.appendChild(selectBtn);

    quickNames.appendChild(chip);
  });

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "chip-add";
  addBtn.textContent = "+ Add name";
  addBtn.addEventListener("click", addName);
  quickNames.appendChild(addBtn);
}

// --- Timer lifecycle ---

// Only one timer runs at a time: freeze every other running one
function pauseOthers(id) {
  activeTimers.forEach((t) => {
    if (t.id === id || t.paused) return;
    t.remainingMs = Math.max(0, t.endsAt - Date.now());
    t.paused = true;
  });
}

function startTimer(name, minutes) {
  const now = Date.now();
  const timer = {
    id: uid(),
    name,
    durationMinutes: minutes,
    startedAt: now,
    endsAt: now + minutes * 60 * 1000,
    paused: false,
    remainingMs: null,
  };
  pauseOthers(timer.id);
  activeTimers.push(timer);
  saveActive();
  render();
}

function pauseTimer(id) {
  const timer = activeTimers.find((t) => t.id === id);
  if (!timer || timer.paused) return;
  timer.remainingMs = Math.max(0, timer.endsAt - Date.now());
  timer.paused = true;
  saveActive();
  render();
}

function resumeTimer(id) {
  const timer = activeTimers.find((t) => t.id === id);
  if (!timer || !timer.paused) return;
  timer.endsAt = Date.now() + timer.remainingMs;
  timer.paused = false;
  timer.remainingMs = null;
  pauseOthers(timer.id);
  saveActive();
  render();
}

function finishTimer(id, status) {
  const idx = activeTimers.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const timer = activeTimers[idx];
  activeTimers.splice(idx, 1);
  saveActive();

  history.unshift({
    id: timer.id,
    name: timer.name,
    durationMinutes: timer.durationMinutes,
    startedAt: timer.startedAt,
    endedAt: Date.now(),
    status,
  });
  saveHistory();
  return timer;
}

function cancelTimer(id) {
  finishTimer(id, "stopped");
  render();
}

function completeTimer(id) {
  const timer = finishTimer(id, "completed");
  render();
  if (timer) notify(timer.name);
}

function markDoneTimer(id) {
  finishTimer(id, "completed");
  render();
}

// --- Grouping helper ---

function groupByName(items) {
  const map = new Map();
  items.forEach((item) => {
    if (!map.has(item.name)) map.set(item.name, []);
    map.get(item.name).push(item);
  });
  return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
}

// --- Rendering ---

function buildTimerCard(timer) {
  const li = document.createElement("li");
  li.className = "timer-card";
  li.dataset.id = timer.id;

  const remaining = timer.paused ? timer.remainingMs : timer.endsAt - Date.now();

  const info = document.createElement("div");
  info.className = "timer-info";
  const metaEl = document.createElement("div");
  metaEl.className = "timer-meta";
  metaEl.textContent = `${formatDuration(timer.durationMinutes)} · started ${formatDateTime(timer.startedAt)}`;
  info.appendChild(metaEl);

  const clock = document.createElement("div");
  clock.className = "timer-clock";
  if (timer.paused) {
    clock.classList.add("paused");
  } else if (remaining <= 60000) {
    clock.classList.add("urgent");
  } else if (remaining <= 5 * 60000) {
    clock.classList.add("warning");
  }
  clock.textContent = formatClock(remaining);
  if (timer.paused) {
    const badge = document.createElement("span");
    badge.className = "pause-badge";
    badge.textContent = "Paused";
    clock.appendChild(badge);
  }

  const actions = document.createElement("div");
  actions.className = "timer-actions";

  const pauseBtn = document.createElement("button");
  pauseBtn.className = "icon-btn";
  pauseBtn.textContent = timer.paused ? "Resume" : "Pause";
  pauseBtn.addEventListener("click", () => {
    if (timer.paused) resumeTimer(timer.id);
    else pauseTimer(timer.id);
  });

  const cancelBtn = document.createElement("button");
  cancelBtn.className = "icon-btn danger";
  cancelBtn.textContent = "Stop";
  cancelBtn.addEventListener("click", () => cancelTimer(timer.id));
  actions.appendChild(cancelBtn);
  actions.appendChild(pauseBtn);

  const doneBtn = document.createElement("button");
  doneBtn.className = "icon-btn success";
  doneBtn.textContent = "Done";
  doneBtn.title = "Mark as completed without waiting for the countdown";
  doneBtn.addEventListener("click", () => markDoneTimer(timer.id));
  actions.appendChild(doneBtn);

  li.appendChild(info);
  li.appendChild(clock);
  li.appendChild(actions);
  return li;
}

function renderActive() {
  activeGroups.innerHTML = "";
  activeEmpty.hidden = activeTimers.length > 0;

  const groups = groupByName(activeTimers);
  groups.forEach(([name, timers]) => {
    const block = document.createElement("div");
    block.className = "group-block";

    const header = document.createElement("div");
    header.className = "group-header";
    const title = document.createElement("div");
    title.className = "group-title";
    title.textContent = name;
    const summary = document.createElement("div");
    summary.className = "group-summary";
    const runningCount = timers.filter((t) => !t.paused).length;
    const pausedCount = timers.length - runningCount;
    summary.textContent =
      timers.length === 1
        ? pausedCount ? "paused" : "running"
        : `${runningCount} running${pausedCount ? `, ${pausedCount} paused` : ""}`;
    header.appendChild(title);
    header.appendChild(summary);

    const list = document.createElement("ul");
    list.className = "active-list";
    timers.forEach((timer) => list.appendChild(buildTimerCard(timer)));

    block.appendChild(header);
    block.appendChild(list);
    activeGroups.appendChild(block);
  });
}

// Monday to Sunday of a week (0 = this week, -1 = last week) as "7 - 13 Dec" (or "29 Dec - 4 Jan")
function weekRangeLabel(offset) {
  const start = weekStart(offset);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const month = (d) => d.toLocaleString("en-US", { month: "short" });
  if (start.getMonth() === end.getMonth()) return `${start.getDate()} - ${end.getDate()} ${month(end)}`;
  return `${start.getDate()} ${month(start)} - ${end.getDate()} ${month(end)}`;
}

// A month (0 = this month, -1 = last month) as just its short name, e.g. "Dec"
function monthRangeLabel(offset) {
  return monthStart(offset).toLocaleString("en-US", { month: "short" });
}

// One summary card per name. Left shows the unit (1 hr), right how many of that unit were done in total,
// e.g. 3.5x means 3.5 hr. "Today" shows when the last session started and ended; the week and month filters
// show the date range at the top right and when the last session ended.
function buildSummaryCard(entries, rangeLabel) {
  const list = document.createElement("ul");
  list.className = "history-list";
  const totalHours = entries.reduce((sum, e) => sum + e.durationMinutes, 0) / 60;
  const times = Math.round(totalHours * 10) / 10;
  const last = entries.reduce((a, b) => (b.endedAt > a.endedAt ? b : a));

  const card = document.createElement("li");
  card.className = "history-card history-summary-card";
  const unit = document.createElement("div");
  unit.className = "history-duration";
  unit.textContent = "1 hr";
  const count = document.createElement("div");
  count.className = "history-times-total";
  count.textContent = `${times}x`;
  const row = document.createElement("div");
  row.className = "history-summary-row";
  row.append(unit, count);

  const anyCompleted = entries.some((e) => e.status === "completed");
  const badge = document.createElement("span");
  badge.className = `status-badge ${anyCompleted ? "status-completed" : "status-stopped"}`;
  badge.textContent = anyCompleted ? "Completed" : "Stopped early";

  const top = document.createElement("div");
  top.className = "history-card-top";
  top.appendChild(badge);
  if (rangeLabel) {
    const range = document.createElement("div");
    range.className = "history-range";
    range.textContent = rangeLabel;
    top.appendChild(range);
  }

  const field = (label, value) => {
    const f = document.createElement("div");
    f.className = "history-field";
    const l = document.createElement("span");
    l.className = "history-label";
    l.textContent = label;
    const v = document.createElement("span");
    v.textContent = value;
    f.append(l, v);
    return f;
  };
  const times2 = document.createElement("div");
  times2.className = "history-times";
  if (rangeLabel) {
    times2.append(field("Last ended", formatDateTime(last.endedAt)));
  } else {
    times2.append(field("Started", formatDateTime(last.startedAt)), field("Ended", formatDateTime(last.endedAt)));
  }

  card.append(top, row, times2);
  list.appendChild(card);
  return list;
}

function renderHistoryFilters() {
  historyFilters.innerHTML = "";
  [
    ["today", "Today"],
    ["week", "This week"],
    ["lastWeek", "Last week"],
    ["month", "This month"],
    ["lastMonth", "Last month"],
  ].forEach(([value, label]) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "filter-tab";
    if (historyFilter === value) tab.classList.add("active");
    tab.textContent = label;
    tab.addEventListener("click", () => {
      if (historyFilter === value) return;
      historyFilter = value;
      expandedGroups.clear();
      renderHistory();
    });
    historyFilters.appendChild(tab);
  });
}

function renderHistory() {
  renderHistoryFilters();

  historyGroups.innerHTML = "";
  // Stopped sessions are not done sessions: they stay saved but are not counted
  const visibleHistory = history.filter((e) => e.status === "completed" && HISTORY_FILTERS[historyFilter](e.startedAt));
  historyEmpty.hidden = visibleHistory.length > 0;
  historyEmpty.textContent =
    history.length > 0 ? `No timers ${HISTORY_EMPTY[historyFilter]}.` : "No completed timers yet.";

  const groups = groupByName(visibleHistory);
  groups.forEach(([name, entries]) => {
    const block = document.createElement("div");
    block.className = "group-block";

    const header = document.createElement("div");
    header.className = "group-header";
    const title = document.createElement("div");
    title.className = "group-title";
    title.textContent = name;
    header.appendChild(title);

    block.appendChild(header);
    const rangeLabel = HISTORY_RANGE_LABELS[historyFilter] ? HISTORY_RANGE_LABELS[historyFilter]() : null;
    block.appendChild(buildSummaryCard(entries, rangeLabel));
    historyGroups.appendChild(block);
  });
}

function render() {
  renderQuickNames();
  renderActive();
  renderHistory();
}

function tick() {
  let changed = false;
  activeTimers.slice().forEach((timer) => {
    if (!timer.paused && Date.now() >= timer.endsAt) {
      completeTimer(timer.id);
      changed = true;
    }
  });
  if (!changed) renderActive();
}

startBtn.addEventListener("click", () => {
  if (!selectedName) {
    showToast("Add a name first");
    return;
  }
  const minutes = Math.max(1, Math.min(600, parseInt(minutesInput.value, 10) || 60));
  startTimer(selectedName, minutes);
  minutesInput.value = "60";
});

// Timers saved as running side by side: keep only the newest one going
const runningNow = activeTimers
  .filter((t) => !t.paused && t.endsAt > Date.now())
  .sort((a, b) => b.startedAt - a.startedAt);
if (runningNow.length > 1) {
  pauseOthers(runningNow[0].id);
  saveActive();
}
render();
setInterval(tick, 1000);
