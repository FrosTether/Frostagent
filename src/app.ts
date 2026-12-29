import { ICON_192, ICON_512 } from "./icons";

/** The owner's private chat. It installs on a phone's home screen and needs no phone number. */
export function appAsset(path: string, agentName: string): Response | null {
  if (path === "/me") {
    return new Response(appPage(agentName), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Referrer-Policy": "no-referrer" },
    });
  }
  if (path === "/me.webmanifest") {
    const icon = (size: number, purpose: string) => ({
      src: `/icon-${size}.png`,
      sizes: `${size}x${size}`,
      type: "image/png",
      purpose,
    });
    return new Response(
      JSON.stringify({
        id: "/me",
        name: agentName,
        short_name: agentName,
        start_url: "/me",
        scope: "/",
        display: "standalone",
        background_color: "#0e1412",
        theme_color: "#0e1412",
        icons: [icon(192, "any"), icon(512, "any"), icon(512, "maskable")],
      }),
      { headers: { "Content-Type": "application/manifest+json" } },
    );
  }
  const png = path === "/icon-192.png" ? ICON_192 : path === "/icon-512.png" ? ICON_512 : null;
  if (!png) return null;
  return new Response(Uint8Array.from(atob(png), (char) => char.charCodeAt(0)), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
}

function appPage(agentName: string): string {
  const name = agentName.replace(/[<>&"']/g, "");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content" />
<meta name="theme-color" content="#0e1412" />
<title>${name}</title>
<link rel="manifest" href="/me.webmanifest" />
<link rel="icon" href="/icon-192.png" />
<link rel="apple-touch-icon" href="/icon-192.png" />
<style>
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  html, body { margin: 0; height: 100%; background: #0e1412; color: #e8f0eb; font: 16px/1.5 system-ui, sans-serif; }
  body { display: flex; flex-direction: column; height: 100dvh; }
  button, input, textarea { font: inherit; }
  header { display: flex; align-items: center; gap: 4px; padding: 8px 8px 8px 16px; border-bottom: 1px solid #2a3b34; }
  h1 { font-size: 18px; margin: 0; flex: 1; }
  .plain { background: none; border: 0; color: #7dcea0; min-height: 44px; padding: 0 12px; text-decoration: none; display: inline-flex; align-items: center; }
  #log { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
  .msg { max-width: 86%; padding: 10px 14px; border-radius: 16px; white-space: pre-wrap; overflow-wrap: anywhere; background: #24352e; align-self: flex-start; }
  .msg.in { background: #1d4a38; align-self: flex-end; }
  .msg.wait { color: #93a59c; }
  .empty { margin: auto; text-align: center; color: #93a59c; max-width: 280px; }
  #error { color: #f0a0a0; padding: 0 16px 8px; }
  form { display: flex; gap: 8px; padding: 10px 12px; border-top: 1px solid #2a3b34; }
  textarea, input { flex: 1; min-width: 0; background: #16201c; color: inherit; border: 1px solid #2a3b34; border-radius: 14px; padding: 11px 14px; resize: none; }
  .send { background: #7dcea0; color: #0b1511; border: 0; border-radius: 14px; min-height: 48px; padding: 0 18px; font-weight: 650; }
  .send:disabled { opacity: 0.5; }
  #login { flex: 1; flex-direction: column; justify-content: center; border: 0; padding: 24px; gap: 12px; }
  #login input { flex: none; }
  #login p { margin: 0; color: #93a59c; }
</style>
</head>
<body>
<header>
  <h1>${name}</h1>
  <button class="plain" id="install" hidden>Install</button>
  <a class="plain" href="/">Admin</a>
  <button class="plain" id="lock" hidden>Lock</button>
</header>
<form id="login" hidden>
  <p>Enter your console token. This phone stays signed in until you tap Lock.</p>
  <input id="token" type="password" autocomplete="current-password" aria-label="Console token" required />
  <button class="send">Unlock</button>
</form>
<div id="log" role="log" hidden></div>
<div id="error" role="alert"></div>
<form id="chat" hidden>
  <textarea id="body" rows="1" aria-label="Message" placeholder="Message" enterkeyhint="send" required></textarea>
  <button class="send" id="send">Send</button>
</form>
<script>
  const $ = (id) => document.getElementById(id);
  let token = localStorage.getItem("assistantToken") || "";

  function show(unlocked) {
    $("login").hidden = unlocked;
    for (const id of ["log", "chat", "lock"]) $(id).hidden = !unlocked;
  }

  async function api(options) {
    const response = await fetch("/api/assistant", {
      ...options,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      lock();
      throw new Error("That token isn't right.");
    }
    if (!response.ok) throw new Error(data.error || "Something went wrong. Try again.");
    return data;
  }

  function lock() {
    token = "";
    localStorage.removeItem("assistantToken");
    $("log").replaceChildren();
    show(false);
  }

  function add(text, kind) {
    const bubble = document.createElement("div");
    bubble.className = kind;
    bubble.textContent = text;
    $("log").append(bubble);
    $("log").scrollTop = $("log").scrollHeight;
    return bubble;
  }

  async function load() {
    const { messages } = await api();
    localStorage.setItem("assistantToken", token);
    show(true);
    $("log").replaceChildren();
    if (!messages.length) add("Ask me anything. Only you can see this chat.", "empty");
    for (const message of messages) add(message.body, "msg " + message.direction);
  }

  $("login").addEventListener("submit", (event) => {
    event.preventDefault();
    token = $("token").value.trim();
    $("token").value = "";
    $("error").textContent = "";
    load().catch((error) => { $("error").textContent = error.message; });
  });
  $("lock").addEventListener("click", lock);

  $("chat").addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = $("body").value.trim();
    if (!body || $("send").disabled) return;
    $("error").textContent = "";
    $("send").disabled = true;
    $("body").value = "";
    $("log").querySelector(".empty")?.remove();
    const mine = add(body, "msg in");
    const waiting = add("Thinking…", "msg wait");
    try {
      const { reply } = await api({ method: "POST", body: JSON.stringify({ body }) });
      waiting.remove();
      add(reply, "msg out");
    } catch (error) {
      waiting.remove();
      mine.remove();
      $("body").value = body;
      $("error").textContent = error.message;
    }
    $("send").disabled = false;
  });
  $("body").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $("chat").requestSubmit();
    }
  });

  let installer = null;
  addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installer = event;
    $("install").hidden = false;
  });
  $("install").addEventListener("click", () => {
    installer?.prompt();
    $("install").hidden = true;
  });

  if (token) load().catch((error) => { if (token) show(true); $("error").textContent = error.message; });
  else show(false);
</script>
</body>
</html>`;
}
