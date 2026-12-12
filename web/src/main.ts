import "./style.css";
import { ensureApi, onClick, paint, refresh, S, setConnector } from "./ui";
import type { Api } from "./types";

const params = new URLSearchParams(location.search);
S.sim = params.has("sim");
const deep = params.get("game");
if (deep && /^\d+$/.test(deep)) S.deepLink = Number(deep);
try {
  S.recent = JSON.parse(localStorage.getItem("krings:recent") || "[]");
  S.rulesSeen = localStorage.getItem("krings:rules") === "1";
} catch {}

setConnector(async (): Promise<Api> => {
  // Loaded on demand so the encryption engine is only fetched when it is needed.
  if (S.sim) {
    const { SimClient } = await import("./sim");
    const c = new SimClient();
    await c.connect();
    return c;
  }
  const { ChainClient } = await import("./chain");
  const c = new ChainClient();
  await c.connect();
  return c;
});

document.addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest("[data-act]") as HTMLButtonElement | null;
  if (el && !el.disabled) void onClick(el);
});
document.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "join-id") S.joinId = t.value.trim();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const id = (e.target as HTMLElement).id;
  if (id !== "chat-input" && id !== "join-id") return;
  const b = document.createElement("button");
  b.dataset.act = id === "chat-input" ? "send-chat" : "join-id";
  void onClick(b);
});

setInterval(() => {
  if (S.screen === "game" && !S.busy) void refresh();
}, 3500);

paint(true);

// Reconnect quietly if this site was already approved in the wallet.
(async () => {
  try {
    if (S.sim) {
      await ensureApi(async () => {
        const { SimClient } = await import("./sim");
        return new SimClient();
      });
      return paint(true);
    }
    const eth = (window as any).ethereum;
    const accounts: string[] = eth ? await eth.request({ method: "eth_accounts" }) : [];
    if (accounts.length) {
      await ensureApi(async () => {
        const { ChainClient } = await import("./chain");
        const c = new ChainClient();
        await c.connect();
        return c;
      });
      paint(true);
    }
  } catch {}
})();
