// Sync between devices through a private GitHub Gist.
// Each device keeps its own GitHub token (classic token, "gist" scope only) in its browser.
// The whole data set is one JSON file; the newest change wins.
(function () {
  const DATA_KEYS = ["timerapp.history", "timerapp.names", "timerapp.board", "timerapp.goals"];
  const CFG_KEY = "timerapp.sync"; // { token, gistId, updatedAt } - stays on this device
  const BACKUP_KEY = "timerapp.backups"; // copies of this device's data taken before it was replaced
  const FILE = "management-tool-data.json";
  const API = "https://api.github.com";

  const rawSet = Storage.prototype.setItem;
  let applying = false;
  let pushTimer = null;
  let busy = false;

  function loadCfg() {
    try {
      return JSON.parse(localStorage.getItem(CFG_KEY)) || {};
    } catch (e) {
      return {};
    }
  }
  function saveCfg(cfg) {
    rawSet.call(localStorage, CFG_KEY, JSON.stringify(cfg));
  }

  // Any save of a synced key counts as a local change
  Storage.prototype.setItem = function (key, value) {
    rawSet.call(this, key, value);
    if (this === localStorage && !applying && DATA_KEYS.includes(key)) {
      const cfg = loadCfg();
      cfg.updatedAt = Date.now();
      saveCfg(cfg);
      if (cfg.token && cfg.gistId) schedulePush();
    }
  };

  async function gh(path, options) {
    const cfg = loadCfg();
    const res = await fetch(API + path, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: "Bearer " + cfg.token,
        "Content-Type": "application/json",
      },
    });
    if (res.status === 401) throw new Error("GitHub rejected the token (401). Check that it is a classic token with the gist scope.");
    if (res.status === 403) throw new Error("GitHub refused the request (403). The token may lack the gist scope, or the rate limit was hit.");
    if (!res.ok) throw new Error("GitHub error " + res.status);
    return res.json();
  }

  function snapshot() {
    const data = {};
    DATA_KEYS.forEach((k) => {
      const v = localStorage.getItem(k);
      if (v !== null) data[k] = v;
    });
    return { updatedAt: loadCfg().updatedAt || Date.now(), data };
  }

  function hasLocalData() {
    return DATA_KEYS.some((k) => localStorage.getItem(k) !== null);
  }

  // Count what a data set holds, to help recognise the right version when restoring
  function summarize(data) {
    const parse = (k) => {
      try {
        return JSON.parse(data[k]);
      } catch (e) {
        return null;
      }
    };
    const board = parse("timerapp.board") || [];
    const goals = parse("timerapp.goals") || [];
    const hist = parse("timerapp.history") || [];
    const tasks = board.reduce((n, s) => n + s.lists.reduce((m, l) => m + l.tasks.length, 0), 0);
    const cards = goals.reduce((n, g) => n + g.cards.length, 0);
    return `${tasks} tasks, ${cards} cards, ${hist.length} timer runs`;
  }

  // Before this device's data is replaced, keep a copy (last 5) so nothing is lost for good
  function backupLocal() {
    if (!hasLocalData()) return;
    const data = {};
    DATA_KEYS.forEach((k) => {
      const v = localStorage.getItem(k);
      if (v !== null) data[k] = v;
    });
    let list = [];
    try {
      list = JSON.parse(localStorage.getItem(BACKUP_KEY)) || [];
    } catch (e) {}
    if (list.length && JSON.stringify(list[0].data) === JSON.stringify(data)) return;
    list.unshift({ savedAt: Date.now(), data });
    rawSet.call(localStorage, BACKUP_KEY, JSON.stringify(list.slice(0, 5)));
  }

  function applySnapshot(snap) {
    backupLocal();
    applying = true;
    try {
      DATA_KEYS.forEach((k) => {
        if (snap.data[k] !== undefined) localStorage.setItem(k, snap.data[k]);
        else localStorage.removeItem(k);
      });
    } finally {
      applying = false;
    }
    const cfg = loadCfg();
    cfg.updatedAt = snap.updatedAt;
    saveCfg(cfg);
  }

  async function readGist(id) {
    const gist = await gh("/gists/" + id);
    const file = gist.files && gist.files[FILE];
    if (!file) return null;
    let text = file.content;
    if (file.truncated && file.raw_url) text = await (await fetch(file.raw_url)).text();
    return JSON.parse(text);
  }

  async function findGist() {
    const list = await gh("/gists?per_page=100");
    const found = list.find((g) => g.files && g.files[FILE]);
    return found ? found.id : null;
  }

  async function push() {
    const cfg = loadCfg();
    if (!cfg.token || !cfg.gistId) return;
    const body = JSON.stringify({ files: { [FILE]: { content: JSON.stringify(snapshot()) } } });
    await gh("/gists/" + cfg.gistId, { method: "PATCH", body });
  }

  function schedulePush() {
    clearTimeout(pushTimer);
    setStatus("Saving…");
    pushTimer = setTimeout(async () => {
      try {
        await push();
        setStatus("Synced " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), "ok");
      } catch (e) {
        setStatus(e.message, "error");
      }
    }, 1500);
  }

  // Pull; if the cloud copy is newer than this device's, take it and reload the page
  async function pull(manual) {
    const cfg = loadCfg();
    if (!cfg.token || !cfg.gistId || busy) return;
    busy = true;
    try {
      const remote = await readGist(cfg.gistId);
      if (remote && remote.updatedAt > (cfg.updatedAt || 0)) {
        applySnapshot(remote);
        location.reload();
        return;
      }
      if (manual && remote && remote.updatedAt < (cfg.updatedAt || 0)) await push();
      setStatus("Synced " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), "ok");
    } catch (e) {
      setStatus(e.message, "error");
    } finally {
      busy = false;
    }
  }

  async function connect(token) {
    saveCfg({ token, gistId: null, updatedAt: loadCfg().updatedAt || 0 });
    const existing = await findGist();
    if (existing) {
      const remote = await readGist(existing);
      if (remote && hasLocalData() && !confirm("Found synced data in your GitHub. Replace the data on this device with it?")) {
        saveCfg({});
        return;
      }
      const cfg = loadCfg();
      cfg.gistId = existing;
      saveCfg(cfg);
      if (remote) {
        applySnapshot(remote);
        location.reload();
        return;
      }
    } else {
      if (!hasLocalData()) {
        saveCfg({});
        throw new Error("This device has no data yet and there is no synced copy. Connect from the device that has your data first.");
      }
      const cfg = loadCfg();
      cfg.updatedAt = Date.now();
      saveCfg(cfg);
      const gist = await gh("/gists", {
        method: "POST",
        body: JSON.stringify({
          description: "Management Tool data (private)",
          public: false,
          files: { [FILE]: { content: JSON.stringify(snapshot()) } },
        }),
      });
      cfg.gistId = gist.id;
      saveCfg(cfg);
    }
    setStatus("Connected", "ok");
  }

  // --- Restore: local backups and earlier versions of the gist ---

  async function listVersions() {
    const cfg = loadCfg();
    const items = [];
    let backups = [];
    try {
      backups = JSON.parse(localStorage.getItem(BACKUP_KEY)) || [];
    } catch (e) {}
    backups.forEach((b) =>
      items.push({ label: "Saved on this device before it was replaced", when: b.savedAt, summary: summarize(b.data), data: b.data })
    );
    if (cfg.token && cfg.gistId) {
      const commits = await gh("/gists/" + cfg.gistId + "/commits?per_page=15");
      for (const c of commits) {
        try {
          const gist = await gh("/gists/" + cfg.gistId + "/" + c.version);
          const file = gist.files && gist.files[FILE];
          if (!file) continue;
          const snap = JSON.parse(file.content);
          items.push({ label: "Earlier synced version", when: Date.parse(c.committed_at), summary: summarize(snap.data), data: snap.data });
        } catch (e) {}
      }
    }
    return items;
  }

  async function restore(item) {
    if (!confirm("Restore this version (" + item.summary + ")? It replaces the data on this device and in your sync.")) return;
    applySnapshot({ updatedAt: Date.now(), data: item.data });
    try {
      await push();
    } catch (e) {}
    location.reload();
  }

  // --- Dialog ---

  let statusEl = null;
  function setStatus(text, kind) {
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.className = "sync-status" + (kind ? " " + kind : "");
    }
    const btn = document.getElementById("sync-btn");
    if (btn) btn.classList.toggle("connected", !!(loadCfg().token && loadCfg().gistId));
  }

  function init() {
    const dialog = document.getElementById("sync-dialog");
    const btn = document.getElementById("sync-btn");
    if (!dialog || !btn) return;
    statusEl = document.getElementById("sync-status");
    const tokenInput = document.getElementById("sync-token");
    const connectBtn = document.getElementById("sync-connect");
    const nowBtn = document.getElementById("sync-now");
    const offBtn = document.getElementById("sync-disconnect");
    const closeBtn = document.getElementById("sync-close");
    const setupBox = document.getElementById("sync-setup");
    const connectedBox = document.getElementById("sync-connected");

    function refresh() {
      const on = !!(loadCfg().token && loadCfg().gistId);
      setupBox.hidden = on;
      connectedBox.hidden = !on;
      btn.classList.toggle("connected", on);
    }

    btn.addEventListener("click", () => {
      refresh();
      dialog.showModal();
    });
    closeBtn.addEventListener("click", () => dialog.close());
    connectBtn.addEventListener("click", async () => {
      const token = tokenInput.value.trim();
      if (!token) return setStatus("Paste a GitHub token first.", "error");
      connectBtn.disabled = true;
      setStatus("Connecting…");
      try {
        await connect(token);
        tokenInput.value = "";
      } catch (e) {
        saveCfg({});
        setStatus(e.message, "error");
      } finally {
        connectBtn.disabled = false;
        refresh();
      }
    });
    nowBtn.addEventListener("click", () => pull(true));
    const restoreBtn = document.getElementById("sync-restore");
    const versionsEl = document.getElementById("sync-versions");
    restoreBtn.addEventListener("click", async () => {
      versionsEl.textContent = "Loading versions…";
      try {
        const items = await listVersions();
        versionsEl.textContent = "";
        if (!items.length) versionsEl.textContent = "No earlier versions found.";
        items.forEach((item) => {
          const row = document.createElement("div");
          row.className = "sync-version";
          const text = document.createElement("div");
          text.innerHTML = "";
          const a = document.createElement("div");
          a.className = "sync-version-title";
          a.textContent = new Date(item.when).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) + " · " + item.summary;
          const b = document.createElement("div");
          b.className = "sync-version-sub";
          b.textContent = item.label;
          text.append(a, b);
          const go = document.createElement("button");
          go.type = "button";
          go.className = "ghost-btn";
          go.textContent = "Restore";
          go.addEventListener("click", () => restore(item));
          row.append(text, go);
          versionsEl.appendChild(row);
        });
      } catch (e) {
        versionsEl.textContent = e.message;
      }
    });
    offBtn.addEventListener("click", () => {
      saveCfg({});
      setStatus("");
      refresh();
    });

    refresh();
    if (loadCfg().token) pull(false);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") pull(false);
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
