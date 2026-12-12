import { CONTRACT, EXPLORER } from "./config";
import { NOBODY, Phase, type Api, type Msg, type Table } from "./types";

const BOT_NAMES = ["", "Moth", "Cinder", "Vesper"];
const ZERO = "0x0000000000000000000000000000000000000000";
const PHASE_LABEL = ["Gathering the crew", "Choosing a team", "Job in progress", "Opening the vault", "The vote", "Counting ballots", "Case closed"];
const ROMAN = ["I", "II", "III"];

export const S = {
  api: null as Api | null,
  sim: false,
  wallet: "",
  screen: "home" as "home" | "game",
  id: -1,
  t: null as Table | null,
  me: -1,
  role: null as boolean | null,
  busy: "",
  status: "",
  error: "",
  picks: [] as number[],
  target: -1,
  msgs: [] as Msg[],
  chain: false,
  handles: null as null | { roles: string[]; job: string },
  tried: new Set<string>(),
  joinId: "",
  now: 0,
  recent: [] as number[],
  deepLink: -1,
  rulesSeen: false,
};

/* ------------------------------------------------------------------ helpers */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
const isBot = (t: Table, s: number) => t.players[s] === ZERO || !t.players[s];
const seatName = (t: Table, s: number) => (s === S.me ? "You" : isBot(t, s) ? BOT_NAMES[s] || `Bot ${s + 1}` : short(t.players[s]));
const tag = (t: Table, s: number) => (t.phase === Phase.Lobby && isBot(t, s) ? "Open seat" : seatName(t, s));
const has = (mask: number, s: number) => (mask & (1 << s)) !== 0;
const teamSeats = (mask: number) => [0, 1, 2, 3].filter((s) => has(mask, s));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function friendly(e: any): string {
  const m = String(e?.shortMessage || e?.reason || e?.message || e);
  if (e?.code === "ACTION_REJECTED" || /user rejected|denied transaction|user denied/i.test(m)) return "You cancelled that in your wallet.";
  if (/insufficient funds/i.test(m)) return "This wallet has no Sepolia ETH left. Top it up from a faucet.";
  return m.length > 220 ? m.slice(0, 220) + "…" : m;
}

const say = (s: string) => {
  S.status = s;
  paint();
};

/* ---------------------------------------------------------------- app logic */

let sig = "";
export function paint(force = false) {
  const next = JSON.stringify([S.screen, S.id, S.t, S.me, S.role, S.busy, S.status, S.error, S.picks, S.target, S.msgs.length, S.rulesSeen, S.chain, S.handles, S.api?.txs.length, S.wallet, S.now, S.recent]);
  if (!force && next === sig) return;
  sig = next;
  const app = document.getElementById("app")!;
  const f = document.activeElement as HTMLInputElement | null;
  const keep = f && f.id ? { id: f.id, v: f.value, s: f.selectionStart } : null;
  app.innerHTML = S.screen === "home" ? home() : game();
  if (keep) {
    const el = document.getElementById(keep.id) as HTMLInputElement | null;
    if (el) {
      el.value = keep.v;
      el.focus();
      try {
        el.setSelectionRange(keep.s!, keep.s!);
      } catch {}
    }
  }
}

async function run(label: string, fn: () => Promise<void>) {
  if (S.busy) return;
  S.busy = label;
  S.error = "";
  S.status = label;
  paint();
  const before = S.t ? `${S.t.phase}:${S.t.job}` : "";
  try {
    await fn();
  } catch (e) {
    S.error = friendly(e);
    console.error(e);
  } finally {
    S.busy = "";
    S.status = "";
    await refresh();
    if (S.t && before && before !== `${S.t.phase}:${S.t.job}`) S.error = "";
    paint();
  }
}

export async function ensureApi(connect: () => Promise<Api>) {
  if (S.api) return S.api;
  S.api = await connect();
  S.wallet = S.api.address;
  return S.api;
}

export async function refresh() {
  const api = S.api;
  if (!api || S.screen !== "game" || S.id < 0) return paint();
  try {
    S.t = await api.table(S.id);
    S.me = S.t.players.findIndex((p) => p.toLowerCase() === api.address.toLowerCase());
    if (S.t.phase > Phase.Lobby) S.msgs = await api.messages(S.id);
    if (S.chain && S.t.phase > Phase.Lobby) S.handles = await api.handles(S.id);
  } catch (e) {
    S.error = "Could not read table #" + S.id + ". " + friendly(e);
  }
  S.now = Math.floor(Date.now() / 60000);
  paint();
  autoResolve();
}

/** Anyone can post the decryption proof, so the first client that notices does it. */
function autoResolve() {
  const t = S.t;
  const api = S.api;
  if (!t || !api || S.busy || S.me < 0) return;
  if (t.phase === Phase.JobReveal) {
    const key = `rj:${S.id}:${t.job}`;
    if (!S.tried.has(key)) {
      S.tried.add(key);
      run("Opening the vault…", () => api.resolveJob(S.id, say));
    }
  } else if (t.phase === Phase.FinalReveal) {
    const key = `rg:${S.id}`;
    if (!S.tried.has(key)) {
      S.tried.add(key);
      run("Counting the sealed ballots…", () => api.resolveGame(S.id, say));
    }
  }
}

function openTable(id: number) {
  S.screen = "game";
  S.id = id;
  S.t = null;
  S.me = -1;
  S.role = null;
  S.picks = [];
  S.target = -1;
  S.msgs = [];
  S.handles = null;
  S.error = "";
  if (!S.recent.includes(id)) S.recent = [id, ...S.recent].slice(0, 5);
  try {
    localStorage.setItem("krings:recent", JSON.stringify(S.recent));
    if (!S.sim) history.replaceState(null, "", `?game=${id}`);
  } catch {}
  paint(true);
  refresh();
}

let connector: () => Promise<Api> = async () => {
  throw new Error("No connector");
};
export function setConnector(c: () => Promise<Api>) {
  connector = c;
}

async function withWallet(fn: () => Promise<void>) {
  if (S.busy) return;
  try {
    if (!S.api) {
      S.busy = "Connecting wallet…";
      S.status = "Connecting wallet…";
      paint();
      await ensureApi(connector);
      S.busy = "";
      S.status = "";
    }
  } catch (e) {
    S.busy = "";
    S.status = "";
    S.error = friendly(e);
    paint();
    return;
  }
  await fn();
}

export async function onClick(el: HTMLElement) {
  const act = el.dataset.act!;
  const seat = Number(el.dataset.seat ?? -1);
  const api = S.api;
  switch (act) {
    case "connect":
      return withWallet(async () => paint(true));
    case "solo":
      return withWallet(async () => {
        await run("Creating your table…", async () => {
          const id = await S.api!.createGame(true, say);
          S.busy = "";
          openTable(id);
        });
      });
    case "host":
      return withWallet(async () => {
        await run("Creating a table…", async () => {
          const id = await S.api!.createGame(false, say);
          S.busy = "";
          openTable(id);
        });
      });
    case "join-id": {
      const id = Number(S.joinId);
      if (!Number.isInteger(id) || id < 0) {
        S.error = "Type the table number you were given.";
        return paint();
      }
      return withWallet(async () => openTable(id));
    }
    case "open-table":
      return withWallet(async () => openTable(Number(el.dataset.id)));
    case "home":
      S.screen = "home";
      S.error = "";
      try {
        if (!S.sim) history.replaceState(null, "", location.pathname);
      } catch {}
      return paint(true);
    case "sit":
      return run("Taking a seat…", () => api!.join(S.id, say));
    case "start":
      return run("Dealing the traitor…", () => api!.start(S.id, say));
    case "open-envelope":
      return run("Opening your envelope…", async () => {
        S.role = await api!.role(S.id, S.me, say);
      });
    case "pick": {
      const t = S.t!;
      if (t.phase === Phase.Team) {
        S.picks = S.picks.includes(seat) ? S.picks.filter((s) => s !== seat) : [...S.picks, seat].slice(-2);
      } else if (t.phase === Phase.Vote) {
        S.target = seat;
      }
      return paint();
    }
    case "send-team":
      return run("Sending the team…", () => api!.team(S.id, S.picks[0], S.picks[1], say));
    case "help":
      return run("Sealing your move…", () => api!.play(S.id, false, say));
    case "sabotage":
      return run("Sealing your move…", () => api!.play(S.id, true, say));
    case "vote":
      return run("Sealing your vote…", () => api!.vote(S.id, S.target, say));
    case "retry-resolve":
      S.tried.clear();
      S.error = "";
      return autoResolve();
    case "nudge":
      return run("Nudging the table…", () => api!.nudge(S.id, say));
    case "chain":
      S.chain = !S.chain;
      if (S.chain && api) S.handles = await api.handles(S.id).catch(() => null);
      return paint();
    case "send-chat": {
      const input = document.getElementById("chat-input") as HTMLInputElement;
      const text = input.value.trim();
      if (!text) return;
      input.value = "";
      return run("Sending…", () => api!.say(S.id, text, say));
    }
    case "dismiss-rules":
      S.rulesSeen = true;
      try {
        localStorage.setItem("krings:rules", "1");
      } catch {}
      return paint();
    case "copy": {
      const link = `${location.origin}${location.pathname}?game=${S.id}`;
      try {
        await navigator.clipboard.writeText(link);
        S.error = "";
        S.status = "Link copied";
      } catch {
        S.status = link;
      }
      return paint();
    }
  }
}

/* -------------------------------------------------------------------- views */

const Brand = () => `<button class="brand" data-act="home" aria-label="Krings home"><span class="brand-mark"></span><span>KR<i>I</i>NGS</span></button>`;

function topbar() {
  const w = S.wallet
    ? `<span class="wallet"><span class="dot live"></span>${S.sim ? "Simulation" : short(S.wallet)}</span>`
    : `<button class="btn ghost small" data-act="connect">Connect wallet</button>`;
  return `<header class="top">${Brand()}${w}</header>`;
}

const banner = () => (S.sim ? `<div class="simbar">Simulation preview. No wallet, no chain. The real game runs on Sepolia.</div>` : "");
const errorBox = () => (S.error ? `<div class="alert" role="alert">${esc(S.error)}</div>` : "");
const busyBox = () => (S.busy ? `<div class="busy"><span class="spin"></span>${esc(S.status || S.busy)}</div>` : S.status ? `<div class="note">${esc(S.status)}</div>` : "");

/** The hero picture: four seats around a sealed vault, with the "traitor" ring hopping between them. */
function tableArt() {
  const seats = [
    [180, 56],
    [316, 160],
    [180, 264],
    [44, 160],
  ];
  const guy = (x: number, y: number, n: number) => `<g transform="translate(${x} ${y})">
      <circle r="34" class="art-seat"/><circle r="38" class="art-ring" style="animation-delay:${n * 1.8}s"/>
      <circle cy="-7" r="9" class="art-head"/><path d="M-17 20c0-13 8-19 17-19s17 6 17 19z" class="art-head"/>
      <text y="54" class="art-label">SEAT ${n + 1}</text></g>`;
  return `<figure class="table-art"><svg viewBox="0 0 360 332" role="img" aria-label="Four seats around a sealed vault. One seat is secretly the traitor.">
      ${seats.map(([x, y]) => `<line x1="180" y1="160" x2="${x}" y2="${y}" class="art-line"/>`).join("")}
      <circle cx="180" cy="160" r="46" class="art-vault"/><circle cx="180" cy="160" r="30" class="art-vault2"/>
      <text x="180" y="156" class="art-sealed">SEALED</text><text x="180" y="172" class="art-hex">0x9f3a…c41e</text>
      ${seats.map(([x, y], n) => guy(x, y, n)).join("")}
    </svg>
    <figcaption>One of these four is the traitor. The contract knows. <b>You don't, and neither does the chain.</b></figcaption></figure>`;
}

function home() {
  const link = S.deepLink >= 0 ? `<div class="invite"><span>Table <b>#${S.deepLink}</b> is waiting for you.</span><button class="btn small" data-act="open-table" data-id="${S.deepLink}">Take me there</button></div>` : "";
  const recent = S.recent.length ? `<div class="recent"><span>Your tables</span>${S.recent.map((id) => `<button class="chip" data-act="open-table" data-id="${id}">#${id}</button>`).join("")}</div>` : "";
  return `${banner()}${topbar()}
  <main class="home">
    <section class="hero">
      <div class="tab"><span>Case file 0001</span><span class="stamp">Encrypted</span></div>
      <div class="hero-grid">
        <div class="hero-copy">
          <h1>One of you<br>is <span class="redact">lying.</span></h1>
          <p class="lede">A four-seat heist game in the style of Mafia or Among Us, where <strong>the traitor is encrypted</strong>. Not the other players, not the chain, and not even the developer can look it up.</p>
          ${link}
          <div class="cta">
            <button class="btn primary big" data-act="solo" ${S.busy ? "disabled" : ""}>Play solo vs 3 bots</button>
            <button class="btn big" data-act="host" ${S.busy ? "disabled" : ""}>Host a table</button>
          </div>
          <div class="join"><input id="join-id" inputmode="numeric" placeholder="Have a table number?" value="${esc(S.joinId)}" aria-label="Table number"><button class="btn ghost" data-act="join-id">Join</button></div>
          ${busyBox()}${errorBox()}${recent}
        </div>
        ${tableArt()}
      </div>
    </section>

    <section class="flow" aria-label="How a game runs">
      <h2><i>01</i>How a game runs</h2>
      <ol>
        <li><i>1</i><b>Envelope</b><span>You open a sealed envelope that says <em>crew</em> or <em>traitor</em>. Only your wallet can read it.</span></li>
        <li><i>2</i><b>Team</b><span>Each job, one seat picks two people to send in. Tap them.</span></li>
        <li><i>3</i><b>Job</b><span>The two secretly help or sabotage. Only the traitor's sabotage works. Everyone sees just: held or sabotaged.</span></li>
        <li><i>4</i><b>Vote</b><span>After three jobs, everyone secretly votes for the traitor. Catch them and the crew wins.</span></li>
      </ol>
    </section>

    <section class="plain" aria-label="In plain words">
      <h2><i>02</i>In plain words</h2>
      <dl>
        <div><dt>What do I actually do?</dt><dd>Open your envelope, then follow the big "Your move" box. It always tells you the one thing to do next.</dd></div>
        <div><dt>Who plays the other seats?</dt><dd>Friends, or bots. Bots live inside the contract and move on their own the moment it is their turn, so a game never waits on them.</dd></div>
        <div><dt>Why does it need a blockchain?</dt><dd>So nobody can cheat. The contract runs every rule, and with FHE it does that on data it can never read, like the traitor and the votes.</dd></div>
      </dl>
    </section>

    <section class="ledger" aria-label="What stays private">
      <h2><i>03</i>What the chain can and can't see</h2>
      <div class="two">
        <div><h4>Sealed</h4><ul><li>Your role <em>only you</em></li><li>Job moves <em>nobody</em></li><li>Votes <em>nobody</em></li></ul></div>
        <div><h4>Public</h4><ul><li>Job result <em>held or sabotaged</em></li><li>Who was accused <em>after voting</em></li><li>The traitor <em>after the game</em></li></ul></div>
      </div>
      <p class="fine">On a normal blockchain every item above would be public and this game could not exist. <a href="${EXPLORER}/address/${CONTRACT}" target="_blank" rel="noreferrer">Read the contract</a>.</p>
    </section>
  </main>`;
}

function vaultState(t: Table, i: number) {
  const resolved = i < t.job || (i === t.job && t.phase >= Phase.Vote);
  if (resolved) return has(t.sunk, i) ? "sunk" : "clean";
  if (t.phase >= Phase.Vote) return "skipped";
  if (i === t.job && t.phase >= Phase.Team) return "live";
  return "wait";
}

function vault(t: Table, i: number) {
  const st = vaultState(t, i);
  const label = { wait: "Waiting", live: "In play", clean: "Held", sunk: "Sabotaged", skipped: "Not needed" }[st];
  const crew = t.teams[i] && (i < t.job || (i === t.job && t.phase >= Phase.Job)) ? teamSeats(t.teams[i]).map((s) => seatName(t, s)).join(" + ") : "";
  const mark =
    st === "clean"
      ? `<path class="tick" d="M34 52l12 12 22-26"/>`
      : st === "sunk"
        ? `<path class="crack" d="M50 8l-6 18 10 8-12 16 8 8-4 24"/><path class="tick" d="M36 36l28 28M64 36L36 64"/>`
        : `<g class="spokes"><path d="M50 22v14M50 64v14M22 50h14M64 50h14"/></g>`;
  return `<div class="vault ${st}"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ring" cx="50" cy="50" r="44"/><circle class="ring2" cx="50" cy="50" r="30"/>${mark}</svg><b>Job ${ROMAN[i]}</b><span>${label}</span><small>${esc(crew)}</small></div>`;
}

const Sil = `<svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="21" r="10"/><path d="M8 58c0-14 9-22 22-22s22 8 22 22z"/></svg>`;

function seatCard(t: Table, s: number) {
  const leader = t.phase >= Phase.Team && t.phase <= Phase.JobReveal && t.job % 4 === s;
  const onJob = t.phase >= Phase.Job && t.phase <= Phase.JobReveal && has(t.teams[t.job], s);
  const canPickTeam = t.phase === Phase.Team && t.job % 4 === S.me;
  const canVote = t.phase === Phase.Vote && S.me >= 0 && s !== S.me && !has(t.acted, S.me);
  const selectable = canPickTeam || canVote;
  const selected = (canPickTeam && S.picks.includes(s)) || (canVote && S.target === s);
  const done = t.phase === Phase.Done;
  const isTraitor = done && t.traitor === s;
  const acted = (t.phase === Phase.Job || t.phase === Phase.Vote) && has(t.acted, s);
  let line = "";
  if (isTraitor) line = "The traitor";
  else if (done && t.accused === s) line = "Accused, but innocent";
  else if (acted && t.phase === Phase.Vote) line = "Ballot sealed";
  else if (acted) line = "Move sealed";
  else if (onJob) line = "On the job";
  else if (leader) line = "Leading";
  else if (t.phase === Phase.Lobby) line = isBot(t, s) ? "Bot fills in" : "Seated";
  const mine = s === S.me && S.role !== null ? `<span class="role ${S.role ? "bad" : "good"}">${S.role ? "Traitor" : "Crew"}</span>` : "";
  const pips = Array.from({ length: t.suspicion[s] }, () => `<i></i>`).join("");
  const hint = selected ? `<span class="pickno">${canPickTeam ? S.picks.indexOf(s) + 1 : "✓"}</span>` : selectable ? `<span class="tap">Tap</span>` : "";
  const el = selectable ? "button" : "div";
  return `<${el} class="seat ${s === S.me ? "me" : ""} ${onJob ? "onjob" : ""} ${selected ? "selected" : ""} ${selectable ? "pickable" : ""} ${isTraitor ? "traitor" : ""}" ${selectable ? `data-act="pick" data-seat="${s}"` : ""}>
    <div class="seat-top"><small>Seat ${s + 1}</small>${leader ? `<span class="crown">Leader</span>` : isBot(t, s) && t.phase > Phase.Lobby ? `<span class="botchip">Bot</span>` : ""}</div>
    <div class="sil">${Sil}</div>
    <b>${esc(tag(t, s))}</b>
    <span class="line">${esc(line)}</span>
    <div class="pips" title="Sunk jobs this seat was on">${pips}</div>${mine}${hint}${isTraitor ? `<span class="stampred">Traitor</span>` : ""}
  </${el}>`;
}

function envelope(t: Table) {
  if (S.me < 0 || t.phase === Phase.Lobby) return "";
  if (S.role === null) {
    return `<div class="envelope sealed"><div><span class="eyebrow now">Step 1 · Your move</span><b>Open your sealed envelope</b><p>It says whether you are crew or the traitor. Only this wallet can read it. Opening asks for a signature, not a payment.</p></div><button class="btn primary big" data-act="open-envelope" ${S.busy ? "disabled" : ""}>Open envelope</button></div>`;
  }
  return S.role
    ? `<div class="envelope bad compact"><b>You are the traitor.</b><p>Sink two jobs or survive the vote. Only your sabotage works.</p></div>`
    : `<div class="envelope good compact"><b>You are crew.</b><p>Find the traitor. If a job is sabotaged, someone on it lied.</p></div>`;
}

function dispatch(t: Table) {
  const me = S.me;
  const seated = me >= 0;
  const stalled = t.deadline > 0 && Date.now() / 1000 > t.deadline && [Phase.Team, Phase.Job, Phase.Vote].includes(t.phase as any);
  const nudge = stalled && seated ? `<button class="btn ghost small" data-act="nudge">Table stalled. Nudge it along</button>` : "";
  let mine = false;
  const body = (() => {
    switch (t.phase) {
      case Phase.Lobby: {
        const host = me === 0;
        mine = host || (!seated && t.joined < 4);
        const open = t.joined < 4;
        return `<h3>Gathering the crew</h3><p>${t.joined} of 4 seats taken. Any empty seat is played by a bot.</p>
          ${!seated && open ? `<button class="btn primary" data-act="sit" ${S.busy ? "disabled" : ""}>Take a seat</button>` : ""}
          ${host ? `<button class="btn primary" data-act="start" ${S.busy ? "disabled" : ""}>Start the heist</button><button class="btn ghost" data-act="copy">Copy invite link</button>` : seated ? `<p class="dim">Waiting for the host to start.</p>` : ""}`;
      }
      case Phase.Team: {
        const leader = t.job % 4;
        if (leader === me) {
          mine = S.role !== null;
          const ready = S.picks.length === 2;
          return `<h3>Pick two seats for Job ${ROMAN[t.job]}</h3><p>Tap two seats above (you can pick yourself), then press send. If the vault is sabotaged later, the traitor is among the people you sent.</p>
            <p class="count">${S.picks.length} of 2 chosen</p>
            <button class="btn primary" data-act="send-team" ${ready && !S.busy ? "" : "disabled"}>${ready ? `Send ${S.picks.map((s) => seatName(t, s)).join(" + ")}` : "Send team"}</button>`;
        }
        return `<h3>${esc(seatName(t, leader))} is choosing the team for Job ${ROMAN[t.job]}</h3><p class="dim">${seated ? "Nothing for you to do yet." : "Spectating."}</p>`;
      }
      case Phase.Job: {
        const mask = t.teams[t.job];
        const names = teamSeats(mask).map((s) => seatName(t, s)).join(" and ");
        if (seated && has(mask, me)) {
          if (has(t.acted, me)) return `<h3>Your move is sealed</h3><p class="dim">Waiting for the others on the job. Nobody, including this page, can see what you chose.</p>`;
          if (S.role === null) return `<h3>You're on Job ${ROMAN[t.job]}</h3><p>Open your envelope first (the box above), so the right buttons show.</p>`;
          mine = true;
          return S.role
            ? `<h3>You're on Job ${ROMAN[t.job]}. Choose.</h3><p>Your sabotage is real. If the vault fails, your partner will know it was you.</p><div class="row"><button class="btn" data-act="help" ${S.busy ? "disabled" : ""}>Help</button><button class="btn danger" data-act="sabotage" ${S.busy ? "disabled" : ""}>Sabotage</button></div>`
            : `<h3>You're on Job ${ROMAN[t.job]}</h3><p>Do the job honestly. If the vault is sabotaged, the other person on it is the traitor, and only you will know for sure.</p><button class="btn primary" data-act="help" ${S.busy ? "disabled" : ""}>Do the job</button>`;
        }
        return `<h3>${esc(names)} are on Job ${ROMAN[t.job]}</h3><p class="dim">Their moves are encrypted. You'll only learn whether the vault held.</p>`;
      }
      case Phase.JobReveal:
        return `<h3>Opening the vault</h3><p class="dim">The decryption network is revealing only the result of this job, nothing else. This takes a few seconds.</p>${S.tried.size && !S.busy ? `<button class="btn ghost small" data-act="retry-resolve">Try again</button>` : ""}`;
      case Phase.Vote: {
        if (!seated) return `<h3>The vote</h3><p class="dim">Seated players are casting sealed ballots.</p>`;
        if (has(t.acted, me)) return `<h3>Ballot sealed</h3><p class="dim">Waiting for the others. Votes are never revealed, only who ends up accused.</p>`;
        mine = true;
        return `<h3>Who is the traitor?</h3><p>Tap a seat above. Red squares show who was on a sabotaged job. Your ballot is encrypted before it leaves this browser.</p>
          <button class="btn primary" data-act="vote" ${S.target >= 0 && !S.busy ? "" : "disabled"}>${S.target >= 0 ? `Seal my vote for ${esc(seatName(t, S.target))}` : "Pick a suspect"}</button>`;
      }
      case Phase.FinalReveal:
        return `<h3>Counting the sealed ballots</h3><p class="dim">Revealing the accused seat and the traitor. Individual votes stay sealed forever.</p>${S.tried.size && !S.busy ? `<button class="btn ghost small" data-act="retry-resolve">Try again</button>` : ""}`;
      default:
        return verdict(t);
    }
  })();
  const eyebrow = t.phase === Phase.Done ? "" : `<span class="eyebrow ${mine ? "now" : ""}">${mine ? "Your move" : "Waiting"}</span>`;
  return `<section class="dispatch ${mine ? "mine" : ""}">${eyebrow}${body}${nudge}${busyBox()}${errorBox()}</section>`;
}

function verdict(t: Table) {
  const quick = t.failedJobs >= 2;
  const headline = t.crewWon ? "The crew held." : "The traitor walked.";
  const why = t.crewWon
    ? `${seatName(t, t.traitor)} was the traitor, and the vote found them.`
    : quick
      ? `${seatName(t, t.traitor)} sank two jobs before anyone could vote.`
      : t.accused === NOBODY
        ? `The vote tied, so nobody was accused. ${seatName(t, t.traitor)} was the traitor.`
        : `${seatName(t, t.accused)} was accused, but ${seatName(t, t.traitor)} was the traitor.`;
  return `<div class="verdict ${t.crewWon ? "good" : "bad"}"><h3>${headline}</h3><p>${esc(cap(why))}</p>
    <p class="dim">Both results were decrypted publicly with a signed proof the contract checked. No votes or moves were ever shown.</p>
    <div class="row"><button class="btn primary" data-act="solo" ${S.busy ? "disabled" : ""}>Play again</button><button class="btn ghost" data-act="home">Home</button></div></div>`;
}

/** What has happened so far, in plain words. This is how you see the bots play. */
function caseLog(t: Table) {
  if (t.phase === Phase.Lobby) return "";
  const lines: string[] = [];
  for (let i = 0; i < 3; i++) {
    const started = t.teams[i] !== 0 && (i < t.job || (i === t.job && t.phase >= Phase.Job));
    if (!started) continue;
    const leaderSeat = i % 4;
    const nm = (x: number) => (x === S.me ? (leaderSeat === S.me ? "yourself" : "you") : seatName(t, x));
    const names = teamSeats(t.teams[i]).map(nm).join(" and ");
    const who = leaderSeat === S.me ? "You sent" : `${seatName(t, leaderSeat)}${isBot(t, leaderSeat) ? " (bot)" : ""} sent`;
    const resolved = i < t.job || (i === t.job && t.phase >= Phase.Vote);
    const result = resolved ? (has(t.sunk, i) ? `<b class="bad">The vault was sabotaged.</b>` : `<b class="good">The vault held.</b>`) : `Moves are sealed.`;
    lines.push(`<li><span>Job ${ROMAN[i]}</span><div>${esc(who)} ${esc(names)}. ${result}</div></li>`);
  }
  if (t.phase === Phase.Vote) lines.push(`<li><span>Vote</span><div>Everyone is voting in secret. Bots vote from what they saw.</div></li>`);
  if (t.phase === Phase.FinalReveal || t.phase === Phase.Done) lines.push(`<li><span>Vote</span><div>Ballots are in.${t.phase === Phase.Done ? ` ${t.accused === NOBODY ? "Nobody was accused." : `${esc(seatName(t, t.accused))} was accused.`}` : ""}</div></li>`);
  if (!lines.length) return "";
  return `<section class="log"><h2>Case log</h2><ul>${lines.join("")}</ul><p class="fine">Bots live inside the contract and play instantly, so you only see their results here.</p></section>`;
}

function rules(t: Table) {
  if (S.rulesSeen || S.role !== null || S.me < 0 || t.phase === Phase.Lobby || t.phase === Phase.Done) return "";
  return `<section class="rules"><b>Your first game, in 20 seconds</b>
    <ol><li>You are <b>Seat 1</b>. Other seats are bots, and they play by themselves.</li>
    <li>One of the four of you is the secret traitor. <b>Open your envelope</b> to see if it is you.</li>
    <li>Then just follow the <b>Your move</b> box. It always says what to do next.</li></ol>
    <button class="btn small" data-act="dismiss-rules">Got it</button></section>`;
}

function talk(t: Table) {
  if (t.phase === Phase.Lobby || t.joined < 2) return "";
  const rows = S.msgs.length ? S.msgs.map((m) => `<li><b class="s${m.seat}">${esc(seatName(t, m.seat))}</b> ${esc(m.text)}</li>`).join("") : `<li class="dim">Nothing said yet.</li>`;
  const form = S.me >= 0 ? `<p class="fine">Each message is a small transaction.</p><div class="chatform"><input id="chat-input" maxlength="140" placeholder="Say something…" aria-label="Table chat"><button class="btn small" data-act="send-chat" ${S.busy ? "disabled" : ""}>Say</button></div>` : "";
  return `<section class="talk"><h2>Table chat <small>optional</small></h2><ul>${rows}</ul>${form}</section>`;
}

function chainView(t: Table) {
  const h = S.handles;
  const lock = `<span class="lock">sealed</span>`;
  const rows = h
    ? h.roles.map((r, s) => `<tr><td>Seat ${s + 1} role</td><td class="mono">${r.slice(0, 10)}…${r.slice(-6)}</td><td>${s === S.me ? `<span class="open">yours to read</span>` : lock}</td></tr>`).join("") +
      `<tr><td>Job result</td><td class="mono">${h.job.slice(0, 10)}…${h.job.slice(-6)}</td><td>${t.phase >= Phase.JobReveal ? `<span class="open">public</span>` : lock}</td></tr>`
    : `<tr><td colspan="3" class="dim">Loading…</td></tr>`;
  const txs = (S.api?.txs ?? []).slice(0, 6).map((x) => `<li><a href="${S.sim ? "#" : `${EXPLORER}/tx/${x.hash}`}" target="_blank" rel="noreferrer">${esc(x.label)}</a><span class="mono">${x.hash.slice(0, 10)}…</span></li>`).join("");
  return `<section class="chainview"><button class="btn ghost small" data-act="chain">${S.chain ? "Hide" : "Show"} what the chain sees</button>
    ${S.chain ? `<p class="fine">This is everything an observer can read for this table. The values are encrypted handles, not data.</p><table class="handles">${rows}</table>${txs ? `<h4>Your transactions</h4><ul class="txs">${txs}</ul>` : ""}<p class="fine"><a href="${EXPLORER}/address/${CONTRACT}" target="_blank" rel="noreferrer">Contract on Etherscan</a></p>` : ""}</section>`;
}

function game() {
  const t = S.t;
  if (!t) return `${banner()}${topbar()}<main class="game"><div class="busy"><span class="spin"></span>Reading table #${S.id}…</div>${errorBox()}</main>`;
  const side = `${talk(t)}${t.phase > Phase.Lobby ? chainView(t) : ""}`;
  return `${banner()}${topbar()}
  <main class="game">
    <div class="gh"><button class="btn ghost small" data-act="home">← Home</button><div class="gt"><b>Table #${S.id}</b><span class="pill p${t.phase}">${PHASE_LABEL[t.phase]}</span></div></div>
    <div class="cols">
      <div class="main">
        ${rules(t)}
        ${envelope(t)}
        ${dispatch(t)}
        <div class="seats">${[0, 1, 2, 3].map((s) => seatCard(t, s)).join("")}</div>
        <div class="vaults">${[0, 1, 2].map((i) => vault(t, i)).join("")}</div>
        ${caseLog(t)}
      </div>
      <aside class="side">${side}</aside>
    </div>
  </main>`;
}
