const TASKS_KEY = "timerapp.board";
const taskBoard = document.getElementById("task-board");

// --- Task data: lists of tasks, one level of subtasks (parentId) ---

function newList(name) {
  return { id: uid(), name, tasks: [], showCompleted: false };
}

function newSection(name) {
  return { id: uid(), name, collapsed: false, lists: [newList("To do")] };
}

let sections = loadJSON(TASKS_KEY, null) || [newSection("This week"), newSection("This month")];
// "This week" sits above "This month" (sections are not reorderable, so this is safe to repeat)
(function () {
  const w = sections.findIndex((s) => s.name === "This week");
  const m = sections.findIndex((s) => s.name === "This month");
  if (w > m && m !== -1) {
    const [week] = sections.splice(w, 1);
    sections.splice(m, 0, week);
  }
})();
let editor = null; // { listId, taskId, parentId } while an add/edit form is open
let openMenuId = null;

function saveTasks() {
  localStorage.setItem(TASKS_KEY, JSON.stringify(sections));
}

// New top-level tasks go to the top of the list; subtasks are added after their siblings
function addTask(list, title, notes, parentId, today, pending, soon) {
  const task = { id: uid(), title, notes, today: !!today, pending: !!pending, soon: !!soon, done: false, parentId: parentId || null, createdAt: Date.now() };
  if (parentId) list.tasks.push(task);
  else list.tasks.unshift(task);
}

function fireIcon() {
  const span = el("span", "fire-icon");
  span.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>';
  return span;
}

// "Cooking" status. Its saved key is still "soon" (its first name), so tasks marked earlier keep it
function potIcon() {
  const span = el("span", "fire-icon filled");
  span.innerHTML =
    '<svg viewBox="0 0 256 256" aria-hidden="true"><path d="M88,48V16a8,8,0,0,1,16,0V48a8,8,0,0,1-16,0Zm40,8a8,8,0,0,0,8-8V16a8,8,0,0,0-16,0V48A8,8,0,0,0,128,56Zm32,0a8,8,0,0,0,8-8V16a8,8,0,0,0-16,0V48A8,8,0,0,0,160,56Zm92.8,46.4L224,124v60a32,32,0,0,1-32,32H64a32,32,0,0,1-32-32V124L3.2,102.4a8,8,0,0,1,9.6-12.8L32,104V80a8,8,0,0,1,8-8H216a8,8,0,0,1,8,8v24l19.2-14.4a8,8,0,0,1,9.6,12.8ZM208,88H48v96a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16Z"/></svg>';
  return span;
}

function clockIcon() {
  const span = el("span", "fire-icon");
  span.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>';
  return span;
}

function setDone(list, task, done) {
  const affected = [task, ...list.tasks.filter((t) => t.parentId === task.id)];
  affected.forEach((t) => {
    t.done = done;
    t.completedAt = done ? Date.now() : null;
  });
  // Un-completing a subtask brings its parent back too
  if (!done && task.parentId) {
    const parent = list.tasks.find((t) => t.id === task.parentId);
    if (parent) parent.done = false;
  }
}

// --- Drag to reorder (within a list, or onto another list) ---

let dragState = null; // { taskId, listId }

function findListById(id) {
  for (const s of sections) {
    const l = s.lists.find((x) => x.id === id);
    if (l) return l;
  }
  return null;
}

function clearDropMarks() {
  document
    .querySelectorAll(".drop-before, .drop-after, .drop-card-before, .drop-card-after")
    .forEach((n) => n.classList.remove("drop-before", "drop-after", "drop-wide", "drop-card-before", "drop-card-after"));
}

// --- Drag a list card: reorder within a section or move to the other section ---

let listDrag = null; // { listId }

function findSectionOfList(id) {
  return sections.find((s) => s.lists.some((l) => l.id === id)) || null;
}

// Move a list next to targetId in toSection; no targetId appends to the end
function moveList(fromSection, listId, toSection, targetId, after) {
  const list = fromSection.lists.find((l) => l.id === listId);
  if (!list || targetId === listId) return;
  fromSection.lists = fromSection.lists.filter((l) => l.id !== listId);
  const idx = targetId ? toSection.lists.findIndex((l) => l.id === targetId) : -1;
  if (idx < 0) toSection.lists.push(list);
  else toSection.lists.splice(idx + (after ? 1 : 0), 0, list);
}

function dropList(toSection, targetId, after) {
  const from = listDrag && findSectionOfList(listDrag.listId);
  if (from) moveList(from, listDrag.listId, toSection, targetId, after);
  listDrag = null;
  clearDropMarks();
  saveTasks();
  renderTasks();
}

// Move a task next to targetId in toList. A top-level task takes its subtasks along. Dropping next to a
// subtask makes the moved subtask a sibling of it; next to a top-level task makes it top-level. No targetId
// appends to the end as a top-level task.
function moveTask(fromList, taskId, toList, targetId, after) {
  const task = fromList.tasks.find((t) => t.id === taskId);
  if (!task || targetId === taskId) return;
  const children = fromList.tasks.filter((t) => t.parentId === taskId);
  if (children.some((c) => c.id === targetId)) return;
  const group = [task, ...children];
  fromList.tasks = fromList.tasks.filter((t) => !group.includes(t));
  const target = targetId ? toList.tasks.find((t) => t.id === targetId) : null;
  task.parentId = target ? target.parentId : null;
  let index = toList.tasks.length;
  if (target) index = toList.tasks.indexOf(target) + (after ? 1 : 0);
  toList.tasks.splice(index, 0, ...group);
}

function deleteTask(list, task) {
  list.tasks = list.tasks.filter((t) => t.id !== task.id && t.parentId !== task.id);
}

// --- Rendering ---

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconBtn(label, text, onClick) {
  const b = el("button", "task-icon-btn", text);
  b.type = "button";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

function buildEditor(list, task, parentId) {
  const form = el("form", "task-editor" + (parentId || (task && task.parentId) ? " sub" : ""));
  const title = el("input", "task-input");
  title.placeholder = "Title";
  title.value = task ? task.title : "";
  title.maxLength = 200;
  const notes = el("input", "task-input notes");
  notes.placeholder = "Details";
  notes.value = task ? task.notes || "" : "";
  const actions = el("div", "editor-actions");
  const cancel = el("button", "ghost-btn", "Cancel");
  cancel.type = "button";
  const save = el("button", "primary-btn", "Save");
  save.type = "submit";
  actions.append(cancel, save);
  const toggles = [];
  const statusToggle = (cls, label, icon, key) => {
    const b = el("button", "fire-btn " + cls);
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.appendChild(icon());
    b.dataset.key = key;
    b.addEventListener("click", () => {
      // Only one status can be selected at a time
      status = status === key ? null : key;
      sync();
    });
    toggles.push(b);
    return b;
  };
  let status = task && task.today ? "today" : task && task.soon ? "soon" : task && task.pending ? "pending" : null;
  const sync = () =>
    toggles.forEach((b) => {
      b.classList.toggle("on", status === b.dataset.key);
      b.setAttribute("aria-pressed", String(status === b.dataset.key));
    });
  const fire = statusToggle("today", "Due today", fireIcon, "today");
  const pot = statusToggle("soon", "Cooking", potIcon, "soon");
  const clock = statusToggle("pending", "Pending", clockIcon, "pending");
  sync();
  const statusBox = el("div", "editor-status");
  statusBox.append(fire, pot, clock);
  actions.prepend(statusBox);
  const titleRow = title;
  form.append(titleRow, notes, actions);

  const close = () => {
    editor = null;
    renderTasks();
  };
  cancel.addEventListener("click", close);
  form.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const t = title.value.trim();
    if (!t) {
      close();
      return;
    }
    if (task) {
      task.title = t;
      task.notes = notes.value.trim();
      task.today = status === "today";
      task.pending = status === "pending";
      task.soon = status === "soon";
    } else {
      addTask(list, t, notes.value.trim(), parentId, status === "today", status === "pending", status === "soon");
    }
    saveTasks();
    editor = null;
    renderTasks();
  });
  setTimeout(() => title.focus({ preventScroll: true }), 0);
  return form;
}

function buildTaskRow(list, task) {
  const row = el("li", "task-row" + (task.parentId ? " sub" : "") + (task.done ? " done" : ""));
  const check = el("button", "task-check");
  check.type = "button";
  check.setAttribute("aria-label", task.done ? "Mark as not completed" : "Mark as completed");
  check.textContent = task.done ? "✓" : "";
  check.addEventListener("click", () => {
    setDone(list, task, !task.done);
    saveTasks();
    renderTasks();
  });

  const body = el("div", "task-body");
  const title = el("div", "task-title", task.title);
  body.appendChild(title);
  if (task.notes) body.appendChild(el("div", "task-notes", task.notes));
  body.addEventListener("click", () => {
    editor = { listId: list.id, taskId: task.id, parentId: null };
    renderTasks();
  });

  const actions = el("div", "task-actions");
  const status = el("div", "task-status");
  if (!task.done) {
    [
      ["today", "due today", "Today", fireIcon],
      ["soon", "cooking", "Cooking", potIcon],
      ["pending", "pending", "Pending", clockIcon],
    ].forEach(([key, what, text, icon]) => {
      const btn = el("button", "fire-btn " + key + (task[key] ? " on" : ""));
      btn.type = "button";
      btn.title = task[key] ? "Remove " + what : "Mark as " + what;
      btn.setAttribute("aria-label", btn.title);
      btn.appendChild(icon());
      if (task[key]) btn.appendChild(el("span", "fire-label", text));
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = !task[key];
        task.today = false;
        task.pending = false;
        task.soon = false;
        task[key] = next;
        saveTasks();
        renderTasks();
      });
      status.appendChild(btn);
    });
    if (task.today || task.pending || task.soon) status.classList.add("has-status");
  }
  if (!task.parentId && !task.done) {
    actions.appendChild(
      iconBtn("Add a subtask", "↳", () => {
        editor = { listId: list.id, taskId: null, parentId: task.id };
        renderTasks();
      })
    );
  }
  actions.appendChild(
    iconBtn("Delete task", "✕", () => {
      deleteTask(list, task);
      saveTasks();
      renderTasks();
    })
  );
  if (!task.done) body.appendChild(status);
  row.append(check, body, actions);

  row.dataset.id = task.id;
  if (task.parentId) row.dataset.parent = task.parentId;

  if (!task.done) {
    row.draggable = true;
    const dragged = () => {
      if (!dragState) return null;
      const from = findListById(dragState.listId);
      return from ? { from, task: from.tasks.find((t) => t.id === dragState.taskId) } : null;
    };
    // A task that has subtasks can't become a subtask, so it can only be dropped next to top-level tasks
    const canDropHere = () => {
      const d = dragged();
      if (!d || !d.task || d.task.id === task.id) return false;
      if (task.parentId && d.from.tasks.some((t) => t.parentId === d.task.id)) return false;
      return true;
    };
    row.addEventListener("dragstart", (e) => {
      e.stopPropagation();
      dragState = { taskId: task.id, listId: list.id };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", task.id);
      row.classList.add("dragging");
    });
    row.addEventListener("dragend", () => {
      dragState = null;
      row.classList.remove("dragging");
      clearDropMarks();
    });
    row.addEventListener("dragover", (e) => {
      if (!dragState) return;
      e.stopPropagation();
      if (!canDropHere()) return;
      e.preventDefault();
      const rect = row.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      clearDropMarks();
      let markRow = row;
      let cls = after ? "drop-after" : "drop-before";
      if (after && !task.parentId) {
        // Below a top-level task its subtasks come first, so draw the full-width line under the last one
        const subs = [...row.parentElement.querySelectorAll(`[data-parent="${task.id}"]`)].filter(
          (r) => !r.classList.contains("dragging")
        );
        if (subs.length) {
          markRow = subs[subs.length - 1];
          cls += " drop-wide";
        }
      }
      cls.split(" ").forEach((c) => markRow.classList.add(c));
    });
    row.addEventListener("drop", (e) => {
      if (!dragState) return;
      e.stopPropagation();
      if (!canDropHere()) return;
      e.preventDefault();
      const rect = row.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      const from = findListById(dragState.listId);
      if (from) moveTask(from, dragState.taskId, list, task.id, after);
      dragState = null;
      clearDropMarks();
      saveTasks();
      renderTasks();
    });
  }
  return row;
}

// Double-click a title to rename it in place
function makeRenamable(node, current, save) {
  node.title = "Double-click to rename";
  node.addEventListener("dblclick", () => {
    const input = el("input", "title-input");
    input.value = current;
    input.maxLength = 80;
    let done = false;
    const finish = (commit) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      if (commit && name && name !== current) {
        save(name);
        saveTasks();
      }
      renderTasks();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    const draggableParent = node.closest("[draggable]");
    if (draggableParent) draggableParent.draggable = false;
    node.replaceWith(input);
    input.focus();
    input.select();
  });
  return node;
}

function buildListCard(list, section) {
  const card = el("div", "task-card");
  card.dataset.id = list.id;
  const sideAfter = (e) => {
    const r = card.getBoundingClientRect();
    return e.clientX > r.left + r.width / 2;
  };
  card.addEventListener("dragover", (e) => {
    if (listDrag) {
      e.preventDefault();
      e.stopPropagation();
      clearDropMarks();
      if (listDrag.listId !== list.id) card.classList.add(sideAfter(e) ? "drop-card-after" : "drop-card-before");
      return;
    }
    if (dragState) e.preventDefault();
  });
  card.addEventListener("drop", (e) => {
    if (listDrag) {
      e.preventDefault();
      e.stopPropagation();
      dropList(section, list.id, sideAfter(e));
      return;
    }
    if (!dragState) return;
    e.preventDefault();
    const from = findListById(dragState.listId);
    if (from) moveTask(from, dragState.taskId, list, null, false);
    dragState = null;
    clearDropMarks();
    saveTasks();
    renderTasks();
  });

  const head = el("div", "task-card-head");
  head.draggable = true;
  head.addEventListener("dragstart", (e) => {
    listDrag = { listId: list.id };
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", "list:" + list.id);
    e.dataTransfer.setDragImage(card, 20, 20);
    card.classList.add("dragging-card");
  });
  head.addEventListener("dragend", () => {
    listDrag = null;
    card.classList.remove("dragging-card");
    clearDropMarks();
  });

  const titleBox = el("div", "task-card-titlebox");
  titleBox.append(makeRenamable(el("h3", "task-card-title", list.name), list.name, (n) => (list.name = n)));
  head.appendChild(titleBox);
  const menuWrap = el("div", "menu-wrap");
  menuWrap.appendChild(
    iconBtn("List options", "⋮", () => {
      openMenuId = openMenuId === list.id ? null : list.id;
      renderTasks();
    })
  );
  if (openMenuId === list.id) {
    const menu = el("div", "menu");
    const item = (label, fn, danger) => {
      const b = el("button", "menu-item" + (danger ? " danger" : ""), label);
      b.type = "button";
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        openMenuId = null;
        fn();
        saveTasks();
        renderTasks();
      });
      menu.appendChild(b);
    };
    item("Rename", () => {
      const name = (window.prompt("Rename list:", list.name) || "").trim();
      if (name) list.name = name;
    });
    item("Delete completed", () => {
      if (list.tasks.some((t) => t.done) && confirm("Delete all completed tasks in this list?")) {
        list.tasks = list.tasks.filter((t) => !t.done);
      }
    });
    item(
      "Delete",
      () => {
        if (confirm(`Delete "${list.name}" and all its tasks? This can't be undone.`)) {
          section.lists = section.lists.filter((l) => l.id !== list.id);
        }
      },
      true
    );
    menuWrap.appendChild(menu);
  }
  head.appendChild(menuWrap);
  card.appendChild(head);

  // Add a task
  const adding = editor && editor.listId === list.id && !editor.taskId && !editor.parentId;
  if (adding) {
    card.appendChild(buildEditor(list, null, null));
  } else {
    const add = el("button", "add-task-btn");
    add.type = "button";
    add.innerHTML = '<span class="add-icon">+</span> Add a task';
    add.addEventListener("click", () => {
      editor = { listId: list.id, taskId: null, parentId: null };
      renderTasks();
    });
    card.appendChild(add);
  }

  // Open tasks, each followed by its subtasks
  const open = el("ul", "task-list");
  const topLevel = list.tasks.filter((t) => !t.parentId && !t.done);
  topLevel.forEach((task) => {
    open.appendChild(
      editor && editor.listId === list.id && editor.taskId === task.id
        ? wrapLi(buildEditor(list, task, null))
        : buildTaskRow(list, task)
    );
    list.tasks
      .filter((t) => t.parentId === task.id && !t.done)
      .forEach((sub) => {
        open.appendChild(
          editor && editor.taskId === sub.id ? wrapLi(buildEditor(list, sub, null), true) : buildTaskRow(list, sub)
        );
      });
    if (editor && editor.listId === list.id && !editor.taskId && editor.parentId === task.id) {
      open.appendChild(wrapLi(buildEditor(list, null, task.id), true));
    }
  });
  card.appendChild(open);

  // Completed (collapsible)
  const doneTasks = list.tasks.filter((t) => t.done);
  if (doneTasks.length > 0) {
    const toggle = el("button", "completed-toggle");
    toggle.type = "button";
    toggle.innerHTML = `<span class="caret">${list.showCompleted ? "▾" : "▸"}</span> Completed (${doneTasks.length})`;
    toggle.addEventListener("click", () => {
      list.showCompleted = !list.showCompleted;
      saveTasks();
      renderTasks();
    });
    card.appendChild(toggle);
    if (list.showCompleted) {
      const ul = el("ul", "task-list");
      doneTasks.forEach((t) => ul.appendChild(buildTaskRow(list, t)));
      card.appendChild(ul);
    }
  }
  return card;
}

function wrapLi(node, sub) {
  const li = el("li", "task-editor-li" + (sub ? " sub" : ""));
  li.appendChild(node);
  return li;
}

function addListTo(section) {
  const list = newList("New list");
  section.lists.push(list);
  section.collapsed = false;
  saveTasks();
  renderTasks();
  // Open the new card's title for renaming right away
  const cards = taskBoard.querySelectorAll(".task-card");
  const card = [...cards].find((c) => c.dataset.id === list.id);
  if (card) card.querySelector(".task-card-title").dispatchEvent(new MouseEvent("dblclick"));
}

function buildSection(section) {
  const box = el("div", "board-section" + (section.collapsed ? " collapsed" : ""));
  box.addEventListener("dragover", (e) => {
    if (!listDrag) return;
    e.preventDefault();
    clearDropMarks();
  });
  box.addEventListener("drop", (e) => {
    if (!listDrag) return;
    e.preventDefault();
    dropList(section, null, false);
  });

  const head = el("div", "section-head");
  const toggle = el("button", "section-toggle", section.collapsed ? "▸" : "▾");
  toggle.type = "button";
  toggle.setAttribute("aria-label", section.collapsed ? "Expand section" : "Collapse section");
  toggle.addEventListener("click", () => {
    section.collapsed = !section.collapsed;
    saveTasks();
    renderTasks();
  });
  const openCount = section.lists.reduce((n, l) => n + l.tasks.filter((x) => !x.done).length, 0);
  head.append(toggle, makeRenamable(el("h2", "section-title", section.name), section.name, (n) => (section.name = n)), el("span", "section-count", String(openCount)));

  head.appendChild(el("span", "spacer"));
  box.appendChild(head);

  if (!section.collapsed) {
    const row = el("div", "section-lists");
    row.dataset.sectionId = section.id;
    section.lists.forEach((list) => row.appendChild(buildListCard(list, section)));
    const add = el("button", "new-list-col", "+");
    add.type = "button";
    add.setAttribute("aria-label", "New list");
    add.addEventListener("click", () => addListTo(section));
    row.appendChild(add);
    box.appendChild(row);
  }
  return box;
}

// --- Yearly / Quarterly cards (left column): cards hold only a title and a description ---

const GOALS_KEY = "timerapp.goals";
const goalSide = document.getElementById("goal-side");
let goals = loadJSON(GOALS_KEY, null) || [{ id: uid(), name: "Yearly", cards: [] }];
// Older saves named these "Quarterly" / "Q1 card" etc.; the quarters are now just Q1 to Q4
goals.forEach((g) => {
  if (g.name === "Quarterly") g.name = "Q1";
  g.name = g.name.replace(/^(Q[1-4]) card$/, "$1");
});
["Q1", "Q2", "Q3", "Q4"].forEach((name) => {
  if (!goals.some((g) => g.name === name)) goals.push({ id: uid(), name, cards: [] });
});
// Yearly always stays first; only the quarters can be moved
const yearly = goals.find((g) => g.name === "Yearly");
if (yearly) goals.splice(0, 0, ...goals.splice(goals.indexOf(yearly), 1));
let goalEditor = null; // { groupId, cardId } while a form is open (cardId null = new card)
let goalDrag = null; // { groupId, cardId }
let groupDrag = null; // id of the Yearly/Q section being dragged

function saveGoals() {
  localStorage.setItem(GOALS_KEY, JSON.stringify(goals));
}

function clearGoalMarks() {
  goalSide.querySelectorAll(".goal-before, .goal-after, .goal-drop, .group-before, .group-after").forEach((n) => n.classList.remove("goal-before", "goal-after", "goal-drop", "group-before", "group-after"));
}

function moveGoalCard(toGroup, targetId, after) {
  const from = goals.find((g) => g.id === goalDrag.groupId);
  const card = from && from.cards.find((c) => c.id === goalDrag.cardId);
  if (!card || targetId === card.id) return;
  from.cards.splice(from.cards.indexOf(card), 1);
  let index = toGroup.cards.length;
  if (targetId) {
    index = toGroup.cards.findIndex((c) => c.id === targetId);
    if (index < 0) index = toGroup.cards.length;
    else if (after) index++;
  }
  toGroup.cards.splice(index, 0, card);
  saveGoals();
}

function buildGoalForm(group, card) {
  const form = el("form", "goal-form");
  const title = el("input", "task-input");
  title.placeholder = "Title";
  title.maxLength = 120;
  title.value = card ? card.title : "";
  const notes = el("textarea", "task-input notes goal-notes");
  notes.placeholder = "Description";
  notes.rows = 3;
  notes.value = card ? card.notes : "";
  const actions = el("div", "editor-actions");
  const cancel = el("button", "ghost-btn", "Cancel");
  cancel.type = "button";
  const save = el("button", "primary-btn", "Save");
  save.type = "submit";
  actions.append(cancel, save);
  form.append(title, notes, actions);
  const close = () => {
    goalEditor = null;
    renderGoals();
  };
  cancel.addEventListener("click", close);
  form.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const t = title.value.trim();
    if (!t) return close();
    if (card) {
      card.title = t;
      card.notes = notes.value.trim();
    } else {
      group.cards.unshift({ id: uid(), title: t, notes: notes.value.trim() });
    }
    saveGoals();
    close();
  });
  setTimeout(() => title.focus({ preventScroll: true }), 0);
  return form;
}

function buildGoalGroup(group) {
  const box = el("section", "board-section goal-group");
  const head = el("div", "section-head");
  head.append(el("h2", "section-title", group.name), el("span", "section-count", String(group.cards.length)), el("span", "spacer"));
  // The header is the handle for moving a whole section (Yearly, Q1 to Q4) up or down
  const pinned = group.name === "Yearly";
  head.draggable = !pinned;
  head.classList.add("goal-head");
  if (pinned) head.classList.add("pinned");
  head.addEventListener("dragstart", (e) => {
    groupDrag = group.id;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", group.id);
    setTimeout(() => box.classList.add("dragging-group"), 0);
  });
  head.addEventListener("dragend", () => {
    groupDrag = null;
    box.classList.remove("dragging-group");
    clearGoalMarks();
  });
  const add = el("button", "ghost-btn add-card-btn");
  add.type = "button";
  add.innerHTML =
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="currentColor" viewBox="0 0 256 256" aria-hidden="true"><path d="M228,128a12,12,0,0,1-12,12H140v76a12,12,0,0,1-24,0V140H40a12,12,0,0,1,0-24h76V40a12,12,0,0,1,24,0v76h76A12,12,0,0,1,228,128Z"></path></svg>';
  add.title = "Add card";
  add.setAttribute("aria-label", "Add card");
  add.addEventListener("click", () => {
    goalEditor = { groupId: group.id, cardId: null };
    renderGoals();
  });
  head.appendChild(add);
  box.appendChild(head);

  const list = el("div", "goal-cards");
  if (goalEditor && goalEditor.groupId === group.id && !goalEditor.cardId) list.appendChild(buildGoalForm(group, null));
  group.cards.forEach((card) => {
    if (goalEditor && goalEditor.cardId === card.id) {
      list.appendChild(buildGoalForm(group, card));
      return;
    }
    const node = el("div", "goal-card");
    node.draggable = true;
    node.dataset.id = card.id;
    node.appendChild(el("div", "goal-card-title", card.title));
    if (card.notes) node.appendChild(el("div", "goal-card-notes", card.notes));
    const del = el("button", "task-icon-btn goal-del", "✕");
    del.type = "button";
    del.title = "Delete card";
    del.setAttribute("aria-label", "Delete card");
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      group.cards = group.cards.filter((c) => c.id !== card.id);
      saveGoals();
      renderGoals();
    });
    node.appendChild(del);
    node.addEventListener("click", () => {
      goalEditor = { groupId: group.id, cardId: card.id };
      renderGoals();
    });
    node.addEventListener("dragstart", (e) => {
      goalDrag = { groupId: group.id, cardId: card.id };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", card.id);
      setTimeout(() => node.classList.add("dragging"), 0);
    });
    node.addEventListener("dragend", () => {
      goalDrag = null;
      node.classList.remove("dragging");
      clearGoalMarks();
    });
    node.addEventListener("dragover", (e) => {
      if (!goalDrag || goalDrag.cardId === card.id) return;
      e.preventDefault();
      e.stopPropagation();
      const r = node.getBoundingClientRect();
      const after = e.clientY > r.top + r.height / 2;
      clearGoalMarks();
      box.classList.add("goal-drop");
      node.classList.add(after ? "goal-after" : "goal-before");
    });
    node.addEventListener("drop", (e) => {
      if (!goalDrag) return;
      e.preventDefault();
      e.stopPropagation();
      const r = node.getBoundingClientRect();
      moveGoalCard(group, card.id, e.clientY > r.top + r.height / 2);
      goalDrag = null;
      renderGoals();
    });
    list.appendChild(node);
  });
  if (!group.cards.length && !goalEditor) list.appendChild(el("div", "goal-empty", "No cards yet"));
  // Dropping on the empty space of a group puts the card at the end
  box.addEventListener("dragover", (e) => {
    if (groupDrag) {
      if (groupDrag === group.id) return;
      e.preventDefault();
      const r = box.getBoundingClientRect();
      clearGoalMarks();
      const below = pinned || e.clientY > r.top + r.height / 2;
      box.classList.add(below ? "group-after" : "group-before");
      return;
    }
    if (!goalDrag) return;
    e.preventDefault();
    clearGoalMarks();
    box.classList.add("goal-drop");
  });
  box.addEventListener("drop", (e) => {
    if (groupDrag) {
      if (groupDrag === group.id) return;
      e.preventDefault();
      const r = box.getBoundingClientRect();
      const moved = goals.find((g) => g.id === groupDrag);
      goals.splice(goals.indexOf(moved), 1);
      let index = goals.indexOf(group);
      if (pinned || e.clientY > r.top + r.height / 2) index++;
      goals.splice(index, 0, moved);
      groupDrag = null;
      saveGoals();
      renderGoals();
      return;
    }
    if (!goalDrag) return;
    e.preventDefault();
    moveGoalCard(group, null, true);
    goalDrag = null;
    renderGoals();
  });
  box.appendChild(list);
  return box;
}

function renderGoals() {
  goalSide.innerHTML = "";
  goals.forEach((g) => goalSide.appendChild(buildGoalGroup(g)));
}

// Green label beside the app title: "Today" tasks completed today out of all that count for today
function updateTodaySummary() {
  const label = document.getElementById("today-summary");
  if (!label) return;
  const startOfDay = new Date().setHours(0, 0, 0, 0);
  let total = 0;
  let done = 0;
  sections.forEach((s) =>
    s.lists.forEach((l) =>
      l.tasks.forEach((t) => {
        if (!t.today) return;
        if (!t.done) total++;
        else if (t.completedAt >= startOfDay) {
          total++;
          done++;
        }
      })
    )
  );
  label.hidden = total === 0;
  label.textContent = `${total ? Math.round((done / total) * 100) : 0}% completed`;
  label.title = `${done} of ${total} tasks due today completed`;
}

// Re-rendering rebuilds the board, so remember scroll positions (page and each horizontal list row)
// and put them back, otherwise the view jumps back to the first list
function renderTasks() {
  updateTodaySummary();
  const pageX = window.scrollX;
  const pageY = window.scrollY;
  const rowScroll = {};
  taskBoard.querySelectorAll(".section-lists").forEach((r) => {
    rowScroll[r.dataset.sectionId] = r.scrollLeft;
  });
  taskBoard.innerHTML = "";
  sections.forEach((s) => taskBoard.appendChild(buildSection(s)));
  taskBoard.querySelectorAll(".section-lists").forEach((r) => {
    if (rowScroll[r.dataset.sectionId]) r.scrollLeft = rowScroll[r.dataset.sectionId];
  });
  window.scrollTo(pageX, pageY);
}

document.addEventListener("click", () => {
  if (openMenuId) {
    openMenuId = null;
    renderTasks();
  }
});

renderTasks();
renderGoals();

// Minimize / expand the whole timer column (Timer, Active Timers and History cards)
const appLayout = document.querySelector(".app-layout");
const timerSide = document.querySelector(".timer-side");
const timerCollapse = document.getElementById("timer-collapse");
function setTimerMinimized(min) {
  timerSide.classList.toggle("minimized", min && !appLayout.classList.contains("focus-mode"));
  timerCollapse.setAttribute("aria-expanded", String(!min));
  timerCollapse.setAttribute("aria-label", min ? "Expand timer" : "Minimize timer");
  timerCollapse.title = min ? "Expand" : "Minimize";
  timerIcon.tabIndex = min ? 0 : -1;
  timerIcon.title = min ? "Open timer" : "";
  try {
    localStorage.setItem("timerapp.timerMin", min ? "1" : "0");
  } catch (e) {}
}
timerCollapse.addEventListener("click", () => setTimerMinimized(!timerSide.classList.contains("minimized")));
// In the icon-only sidebar the clock icon opens the timer again
const timerIcon = document.getElementById("timer-icon");
timerIcon.addEventListener("click", () => {
  if (timerSide.classList.contains("minimized")) setTimerMinimized(false);
});
try {
  if (localStorage.getItem("timerapp.timerMin") === "1") setTimerMinimized(true);
} catch (e) {}

// "Active" / "History" tabs under the timer
(function () {
  const tabs = document.querySelectorAll(".side-tab");
  const panes = document.querySelectorAll(".timer-tabs-card [data-pane]:not(.side-tab)");
  function show(name) {
    tabs.forEach((t) => {
      const on = t.dataset.pane === name;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });
    panes.forEach((p) => (p.hidden = p.dataset.pane !== name));
    try {
      localStorage.setItem("timerapp.sideTab", name);
    } catch (e) {}
  }
  tabs.forEach((t) => t.addEventListener("click", () => show(t.dataset.pane)));
  try {
    if (localStorage.getItem("timerapp.sideTab") === "history") show("history");
  } catch (e) {}
})();

// "Tasks" / "Focus" tabs under the page description
(function () {
  const tabs = document.querySelectorAll(".view-tab");
  function showView(name) {
    const focus = name === "focus";
    appLayout.classList.toggle("focus-mode", focus);
    tabs.forEach((t) => {
      const on = t.dataset.view === name;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });
    let min = false;
    try {
      min = localStorage.getItem("timerapp.timerMin") === "1";
      localStorage.setItem("timerapp.view", name);
    } catch (e) {}
    timerSide.classList.toggle("minimized", min && !focus);
  }
  tabs.forEach((t) => t.addEventListener("click", () => showView(t.dataset.view)));
  try {
    if (localStorage.getItem("timerapp.view") === "focus") showView("focus");
  } catch (e) {}
})();
