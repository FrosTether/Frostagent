export function consolePage(agentName: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(agentName)} · SMS AI agent</title>
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='%2316201c'/><path d='M8 10h16v10H14l-6 5V10z' fill='%237dcea0'/></svg>" />
  <style>
    :root {
      --bg: #0e1412;
      --panel: #16201c;
      --line: #2a3b34;
      --text: #e8f0eb;
      --muted: #93a59c;
      --accent: #7dcea0;
      --in: #24352e;
      --out: #1d4a38;
      --warn: #e0b15a;
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; overflow: hidden; background: var(--bg); color: var(--text); font: 15px/1.45 "IBM Plex Sans", "Segoe UI", sans-serif; }
    button, input, textarea { font: inherit; }
    .app { display: grid; grid-template-columns: 280px 1fr; height: 100%; min-height: 0; }
    aside { border-right: 1px solid var(--line); background: var(--panel); display: flex; flex-direction: column; min-width: 0; min-height: 0; }
    header { padding: 18px 18px 12px; border-bottom: 1px solid var(--line); }
    h1 { margin: 0; font-size: 18px; letter-spacing: 0.02em; }
    .sub { color: var(--muted); font-size: 12px; margin-top: 4px; }
    .status { display: flex; gap: 8px; flex-wrap: wrap; padding: 12px 18px; border-bottom: 1px solid var(--line); }
    .chip { border: 1px solid var(--line); border-radius: 999px; padding: 3px 9px; font-size: 12px; color: var(--muted); }
    .chip.on { color: var(--accent); border-color: #3d6b54; }
    .chip.off { color: var(--warn); }
    #threads { overflow: auto; flex: 1; }
    .thread { width: 100%; text-align: left; background: transparent; color: inherit; border: 0; border-bottom: 1px solid var(--line); padding: 12px 18px; cursor: pointer; }
    .thread:hover, .thread.active { background: #1c2a24; }
    .thread strong { display: block; font-size: 13px; }
    .thread span { display: block; color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    main { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
    .top { padding: 16px 20px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; gap: 12px; align-items: center; }
    .top h2 { margin: 0; font-size: 16px; }
    #log { flex: 1; min-height: 0; overflow: auto; padding: 20px; display: flex; flex-direction: column; gap: 10px; }
    .bubble { max-width: min(560px, 86%); padding: 10px 12px; border-radius: 14px; white-space: pre-wrap; }
    .bubble.in { background: var(--in); align-self: flex-start; }
    .bubble.out { background: var(--out); align-self: flex-end; }
    .meta { display: block; color: var(--muted); font-size: 11px; margin-bottom: 4px; }
    form { display: grid; grid-template-columns: 160px 1fr auto; gap: 8px; padding: 14px 16px; border-top: 1px solid var(--line); }
    input, textarea { background: #101814; color: var(--text); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
    textarea { resize: none; min-height: 46px; }
    button.send { background: var(--accent); color: #0b1511; border: 0; border-radius: 10px; padding: 0 16px; cursor: pointer; font-weight: 650; }
    .panel { padding: 12px 18px; border-bottom: 1px solid var(--line); display: grid; gap: 8px; }
    .panel .row { display: flex; gap: 6px; flex-wrap: wrap; }
    .panel button { background: transparent; color: var(--text); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; cursor: pointer; font-size: 13px; }
    .panel button.on { border-color: var(--accent); color: var(--accent); }
    .panel button:disabled { opacity: 0.45; cursor: default; }
    .panel input, .panel textarea { width: 100%; padding: 8px 10px; font-size: 13px; }
    .panel output { font-size: 12px; color: var(--muted); }
    dialog { background: var(--panel); color: var(--text); border: 1px solid var(--line); border-radius: 14px; padding: 20px; max-width: 340px; }
    dialog form { display: grid; grid-template-columns: 1fr; border: 0; padding: 0; }
    dialog button.send { min-height: 44px; }
    dialog::backdrop { background: rgba(0, 0, 0, 0.7); }
    .empty { color: var(--muted); margin: auto; text-align: center; padding: 24px; }
    .error { color: #f0a0a0; padding: 0 20px 12px; }
    @media (max-width: 760px) {
      html, body { height: auto; overflow: visible; }
      .app { grid-template-columns: 1fr; height: auto; }
      aside { max-height: none; }
      #threads { max-height: 24vh; }
      main { overflow: visible; }
      #log { flex: none; height: 50vh; }
      form { grid-template-columns: 1fr; }
      button.send { min-height: 46px; }
    }
  </style>
</head>
<body>
  <div class="app">
    <aside>
      <header>
        <h1>${escapeHtml(agentName)}</h1>
        <div class="sub">Admin panel</div>
      </header>
      <div class="status" id="status"></div>
      <section class="panel" id="panel" aria-label="Admin controls" hidden>
        <div class="row" id="brains"></div>
        <div class="row">
          <button type="button" id="sales"></button>
          <button type="button" data-command="/apps">Check my apps</button>
        </div>
        <textarea id="salesInfo" rows="3" aria-label="What you sell" placeholder="What you sell, with real prices and links"></textarea>
        <button type="button" id="saveSales">Save sales info</button>
        <input id="blockPhone" aria-label="Phone number to block" placeholder="Phone or fb: id to block" />
        <div class="row">
          <button type="button" id="block">Block</button>
          <button type="button" id="unblock">Unblock</button>
        </div>
        <output id="blocked"></output>
        <output id="commandReply" aria-live="polite"></output>
      </section>
      <div id="threads"></div>
    </aside>
    <main>
      <div class="top">
        <h2 id="title">New text</h2>
        <div class="sub" id="hint">Send a message as a phone would.</div>
      </div>
      <div id="log"><div class="empty">Text the agent to start a thread.</div></div>
      <div class="error" id="error" hidden></div>
      <form id="composer">
        <input id="phone" name="phone" value="+15555550100" aria-label="From phone number" />
        <textarea id="body" name="body" placeholder="Ask anything…" required></textarea>
        <button class="send" type="submit">Send</button>
      </form>
    </main>
  </div>
  <dialog id="login">
    <form method="dialog" id="loginForm">
      <h1>Unlock the console</h1>
      <input id="token" type="password" autocomplete="current-password" aria-label="Console token" placeholder="Console token" required />
      <div class="error" id="loginError" role="alert"></div>
      <button class="send" type="submit">Unlock</button>
    </form>
  </dialog>
  <script>
    const state = { phone: "+15555550100", threads: [] };
    const threadsEl = document.getElementById("threads");
    const logEl = document.getElementById("log");
    const statusEl = document.getElementById("status");
    const titleEl = document.getElementById("title");
    const errorEl = document.getElementById("error");
    const phoneEl = document.getElementById("phone");
    const bodyEl = document.getElementById("body");

    function showError(message) {
      errorEl.hidden = !message;
      errorEl.textContent = message || "";
    }

    const loginEl = document.getElementById("login");
    const loginErrorEl = document.getElementById("loginError");
    const salesInfoEl = document.getElementById("salesInfo");
    // Kept for this tab only, so closing the tab locks the console.
    let token = sessionStorage.getItem("consoleToken") || "";

    async function api(path, options) {
      const response = await fetch(path, {
        ...options,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 503) {
        loginErrorEl.textContent = token || response.status === 503 ? data.error || "" : "";
        if (!loginEl.open) loginEl.showModal();
      }
      if (!response.ok) throw new Error(data.error || ("Request failed: " + response.status));
      return data;
    }

    function renderStatus(status) {
      statusEl.innerHTML = [
        chip(labels[status.brain], status.ready[status.brain]),
        chip("Twilio", status.twilio),
        '<span class="chip">' + status.aiToday + " of " + status.aiLimit + " AI replies today</span>",
      ].join("");
      document.getElementById("panel").hidden = false;
      document.getElementById("brains").innerHTML = Object.keys(labels).map((brain) =>
        '<button type="button" data-command="/brain ' + brain + '"' +
        (brain === status.brain ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') +
        (status.ready[brain] ? "" : ' disabled title="Not connected yet"') + ">" + labels[brain] + "</button>"
      ).join("");
      const sales = document.getElementById("sales");
      sales.textContent = status.sales ? "Sales: on" : "Sales: off";
      sales.className = status.sales ? "on" : "";
      sales.dataset.command = status.sales ? "/sales off" : "/sales on";
      // Don't overwrite text the owner is editing.
      if (salesInfoEl.value === savedSalesInfo) salesInfoEl.value = status.salesInfo;
      savedSalesInfo = status.salesInfo;
      document.getElementById("blocked").textContent =
        status.blocked.length ? "Blocked: " + status.blocked.join(", ") : "Nobody is blocked.";
    }

    const labels = { auto: "Auto", grok: "Grok", claude: "Claude", haiku: "Haiku", openai: "GPT", gemini: "Gemini", deepseek: "DeepSeek", muse: "Muse", frozen: "Frozen AI" };
    let savedSalesInfo = "";

    async function command(text) {
      const replyEl = document.getElementById("commandReply");
      replyEl.textContent = "Working…";
      try {
        const data = await api("/api/admin", { method: "POST", body: JSON.stringify({ command: text }) });
        replyEl.textContent = data.reply;
        await refresh();
      } catch (error) {
        replyEl.textContent = error.message;
      }
    }

    document.getElementById("panel").addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      const phone = document.getElementById("blockPhone").value.trim();
      if (button.id === "saveSales") command("/sales info " + salesInfoEl.value);
      else if (button.id === "block" || button.id === "unblock") command("/" + button.id + " " + phone);
      else if (button.dataset.command) command(button.dataset.command);
    });

    document.getElementById("loginForm").addEventListener("submit", () => {
      token = document.getElementById("token").value.trim();
      sessionStorage.setItem("consoleToken", token);
      document.getElementById("token").value = "";
      showError("");
      refresh().catch((error) => showError(error.message));
    });

    function chip(label, on) {
      return '<span class="chip ' + (on ? "on" : "off") + '">' + label + (on ? " ready" : " needed") + "</span>";
    }

    function renderThreads() {
      if (!state.threads.length) {
        threadsEl.innerHTML = '<div class="empty">No texts yet.</div>';
        return;
      }
      threadsEl.innerHTML = state.threads.map((thread) => {
        const active = thread.phone === state.phone ? " active" : "";
        return '<button class="thread' + active + '" data-phone="' + thread.phone + '"><strong>' +
          thread.phone + (thread.optedOut ? " · opted out" : "") +
          "</strong><span>" + escapeHtml(thread.lastBody || "") + "</span></button>";
      }).join("");
    }

    function renderMessages(messages) {
      if (!messages.length) {
        logEl.innerHTML = '<div class="empty">Text the agent to start a thread.</div>';
        return;
      }
      logEl.innerHTML = messages.map((message) => {
        const who = message.direction === "in" ? message.phone : "${escapeHtml(agentName)}";
        return '<div class="bubble ' + message.direction + '"><span class="meta">' + who +
          "</span>" + escapeHtml(message.body) + "</div>";
      }).join("");
      logEl.scrollTop = logEl.scrollHeight;
    }

    function escapeHtml(value) {
      return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
    }

    async function refresh() {
      const [status, inbox] = await Promise.all([
        api("/api/status"),
        api("/api/threads"),
      ]);
      renderStatus(status);
      state.threads = inbox.threads || [];
      renderThreads();
      const thread = await api("/api/threads/" + encodeURIComponent(state.phone));
      titleEl.textContent = state.phone;
      renderMessages(thread.messages || []);
    }

    threadsEl.addEventListener("click", (event) => {
      const button = event.target.closest("[data-phone]");
      if (!button) return;
      state.phone = button.getAttribute("data-phone");
      phoneEl.value = state.phone;
      refresh().catch((error) => showError(error.message));
    });

    document.getElementById("composer").addEventListener("submit", async (event) => {
      event.preventDefault();
      showError("");
      const phone = phoneEl.value.trim();
      const body = bodyEl.value.trim();
      if (!phone || !body) return;
      state.phone = phone;
      try {
        await api("/api/inbound", {
          method: "POST",
          body: JSON.stringify({ phone, body }),
        });
        bodyEl.value = "";
        await refresh();
      } catch (error) {
        showError(error.message);
      }
    });

    refresh().catch((error) => showError(error.message));
    setInterval(() => { if (!loginEl.open) refresh().catch(() => {}); }, 4000);
  </script>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
