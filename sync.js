// Account sync through Supabase (email + password).
// The whole data set is one row per user; the newest change wins.
(function () {
  const DATA_KEYS = ["timerapp.active", "timerapp.history", "timerapp.names", "timerapp.board", "timerapp.goals"];
  const CFG_KEY = "timerapp.sync"; // { session, updatedAt } - stays on this device
  const BACKUP_KEY = "timerapp.backups"; // copies of this device's data taken before it was replaced
  const SB_URL = "https://uliggjhfzgyoyayvzpaw.supabase.co";
  const SB_KEY = "sb_publishable_Kw_SS2CfrpV-_xJSywqqSg_6QXm1wB9"; // public by design; row-level security protects the data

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
      if (cfg.session) schedulePush();
    }
  };

  async function authCall(path, body) {
    const res = await fetch(SB_URL + "/auth/v1" + path, {
      method: "POST",
      headers: { apikey: SB_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.msg || json.error_description || json.message || "Login failed (" + res.status + ")");
    return json;
  }

  function storeSession(json) {
    const cfg = loadCfg();
    cfg.session = {
      access_token: json.access_token,
      refresh_token: json.refresh_token,
      expires_at: Date.now() + (json.expires_in || 3600) * 1000 - 60000,
      user: { id: json.user.id, email: json.user.email },
    };
    saveCfg(cfg);
  }

  async function validToken() {
    const s = loadCfg().session;
    if (!s) throw new Error("Not logged in.");
    if (Date.now() < s.expires_at) return s.access_token;
    try {
      storeSession(await authCall("/token?grant_type=refresh_token", { refresh_token: s.refresh_token }));
    } catch (e) {
      const cfg = loadCfg();
      delete cfg.session;
      saveCfg(cfg);
      throw new Error("Session expired. Please log in again.");
    }
    return loadCfg().session.access_token;
  }

  async function db(path, options) {
    const token = await validToken();
    const res = await fetch(SB_URL + "/rest/v1/" + path, {
      ...options,
      headers: { apikey: SB_KEY, Authorization: "Bearer " + token, "Content-Type": "application/json", ...((options && options.headers) || {}) },
    });
    if (!res.ok) throw new Error("Server error " + res.status);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  function loggedIn() {
    return !!loadCfg().session;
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
        else if (k !== "timerapp.active") localStorage.removeItem(k); // older cloud copies had no timers: keep local ones
      });
    } finally {
      applying = false;
    }
    const cfg = loadCfg();
    cfg.updatedAt = snap.updatedAt;
    saveCfg(cfg);
  }

  async function readRemote() {
    const uid = loadCfg().session.user.id;
    const rows = await db("user_data?select=data,updated_at&user_id=eq." + uid);
    return rows && rows[0] ? { updatedAt: Number(rows[0].updated_at), data: rows[0].data } : null;
  }

  async function push() {
    const cfg = loadCfg();
    if (!cfg.session) return;
    const snap = snapshot();
    await db("user_data?on_conflict=user_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ user_id: cfg.session.user.id, data: snap.data, updated_at: snap.updatedAt }),
    });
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
    if (!cfg.session || busy) return;
    busy = true;
    try {
      const remote = await readRemote();
      if (remote && remote.updatedAt > (cfg.updatedAt || 0)) {
        applySnapshot(remote);
        location.reload();
        return;
      }
      if (!remote || remote.updatedAt < (cfg.updatedAt || 0)) {
        if (manual || !remote) await push();
      }
      setStatus("Synced " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), "ok");
    } catch (e) {
      setStatus(e.message, "error");
    } finally {
      busy = false;
    }
  }

  // After logging in: take the account's data, or upload this device's data if the account is empty
  async function afterLogin() {
    const remote = await readRemote();
    if (remote) {
      if (hasLocalData() && !confirm("Your account already has saved data. Replace the data on this device with it? (A backup of this device's data is kept.)")) {
        await logout();
        return false;
      }
      applySnapshot(remote);
      location.reload();
      return true;
    }
    const cfg = loadCfg();
    cfg.updatedAt = Date.now();
    saveCfg(cfg);
    if (hasLocalData()) await push();
    setStatus("Logged in", "ok");
    return true;
  }

  async function logout() {
    const cfg = loadCfg();
    delete cfg.session;
    saveCfg(cfg);
  }

  // --- Restore: backups kept on this device ---

  async function listVersions() {
    const items = [];
    let backups = [];
    try {
      backups = JSON.parse(localStorage.getItem(BACKUP_KEY)) || [];
    } catch (e) {}
    backups.forEach((b) =>
      items.push({ label: "Saved on this device before it was replaced", when: b.savedAt, summary: summarize(b.data), data: b.data })
    );
    return items;
  }

  async function restore(item) {
    if (!confirm("Restore this version (" + item.summary + ")? It replaces the data on this device and in your account.")) return;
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
    if (btn) btn.classList.toggle("connected", loggedIn());
  }

  function init() {
    const dialog = document.getElementById("sync-dialog");
    const btn = document.getElementById("sync-btn");
    if (!dialog || !btn) return;
    statusEl = document.getElementById("sync-status");
    const emailInput = document.getElementById("sync-email");
    const passInput = document.getElementById("sync-password");
    const loginBtn = document.getElementById("sync-login");
    const signupBtn = document.getElementById("sync-signup");
    const userEl = document.getElementById("sync-user");
    const nowBtn = document.getElementById("sync-now");
    const offBtn = document.getElementById("sync-disconnect");
    const closeBtn = document.getElementById("sync-close");
    const setupBox = document.getElementById("sync-setup");
    const connectedBox = document.getElementById("sync-connected");

    function refresh() {
      const on = loggedIn();
      if (on) userEl.textContent = loadCfg().session.user.email;
      setupBox.hidden = on;
      connectedBox.hidden = !on;
      btn.classList.toggle("connected", on);
      btn.title = on ? "Account: " + loadCfg().session.user.email : "Account (log in)";
    }

    btn.addEventListener("click", () => {
      refresh();
      dialog.showModal();
    });
    closeBtn.addEventListener("click", () => dialog.close());
    async function authenticate(mode) {
      const email = emailInput.value.trim();
      const password = passInput.value;
      if (!email || !password) return setStatus("Enter your email and password.", "error");
      if (mode === "signup" && password.length < 6) return setStatus("Use a password of at least 6 characters.", "error");
      loginBtn.disabled = signupBtn.disabled = true;
      setStatus(mode === "signup" ? "Creating account…" : "Logging in…");
      try {
        const json = await authCall(mode === "signup" ? "/signup" : "/token?grant_type=password", { email, password });
        if (!json.access_token) throw new Error("Account created. Confirm the email we sent you, then log in.");
        storeSession(json);
        passInput.value = "";
        await afterLogin();
      } catch (e) {
        setStatus(e.message, "error");
      } finally {
        loginBtn.disabled = signupBtn.disabled = false;
        refresh();
      }
    }
    loginBtn.addEventListener("click", () => authenticate("login"));
    signupBtn.addEventListener("click", () => authenticate("signup"));
    passInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") authenticate("login");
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
    offBtn.addEventListener("click", async () => {
      await logout();
      setStatus("");
      refresh();
    });

    refresh();
    if (loggedIn()) pull(false);
    // Pick up changes made on another device (a started, paused or finished timer) while this page stays open
    setInterval(() => {
      if (document.visibilityState === "visible" && loggedIn()) pull(false);
    }, 15000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") pull(false);
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
