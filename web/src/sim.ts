import { NOBODY, Phase, type Api, type Msg, type Say, type Table, type TxLog } from "./types";

/**
 * Offline stand-in for the contract, used only with ?sim=1 so the interface can be
 * previewed and tested without a wallet. It mirrors the rules of Krings.sol for a
 * single human in seat 0 with three bots. Nothing here touches a chain.
 */
interface Game {
  t: Table;
  traitor: number;
  sunkNow: boolean;
  tally: number[];
  msgs: Msg[];
  fake: string[];
}

const hex = () => "0x" + Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
const sleep = (ms = 450) => new Promise((r) => setTimeout(r, ms));
const ZERO = "0x0000000000000000000000000000000000000000";

export class SimClient implements Api {
  mode = "sim" as const;
  address = "0x1111111111111111111111111111111111111111";
  txs: TxLog[] = [];
  private games: Game[] = [];

  async connect() {}

  private g(id: number) {
    return this.games[id];
  }

  private log(label: string) {
    this.txs.unshift({ label, hash: hex() });
  }

  async table(id: number) {
    return JSON.parse(JSON.stringify(this.g(id).t)) as Table;
  }

  async handles(id: number) {
    const g = this.g(id);
    return { roles: g.fake.slice(0, 4), job: g.fake[4] };
  }

  async role(id: number, seat: number, say: Say) {
    say("Decrypting for you only…");
    await sleep(700);
    return this.g(id).traitor === seat;
  }

  async createGame(solo: boolean, say: Say) {
    say("Creating table…");
    await sleep();
    const t: Table = {
      players: [this.address, ZERO, ZERO, ZERO],
      joined: 1,
      phase: Phase.Lobby,
      job: 0,
      failedJobs: 0,
      acted: 0,
      teams: [0, 0, 0],
      sunk: 0,
      suspicion: [0, 0, 0, 0],
      deadline: 0,
      traitor: 0,
      accused: NOBODY,
      crewWon: false,
    };
    this.games.push({ t, traitor: -1, sunkNow: false, tally: [0, 0, 0, 0], msgs: [], fake: Array.from({ length: 5 }, hex) });
    const id = this.games.length - 1;
    this.log("createGame");
    if (solo) await this.start(id, say);
    return id;
  }

  async join() {}

  async start(id: number, say: Say) {
    say("Dealing the traitor…");
    await sleep();
    const g = this.g(id);
    g.traitor = Math.floor(Math.random() * 4);
    this.log("startGame");
    this.beginTeam(g);
  }

  private leader(g: Game) {
    return g.t.job % 4;
  }

  private beginTeam(g: Game) {
    g.t.phase = Phase.Team;
    g.t.acted = 0;
    g.t.deadline = Math.floor(Date.now() / 1000) + 600;
    if (g.t.players[this.leader(g)] === ZERO) this.setTeam(g, this.botTeam(g));
  }

  private botTeam(g: Game) {
    const leader = this.leader(g);
    let best = (leader + 1) % 4;
    for (let i = 2; i < 4; i++) {
      const s = (leader + i) % 4;
      if (g.t.suspicion[s] < g.t.suspicion[best]) best = s;
    }
    return (1 << leader) | (1 << best);
  }

  private setTeam(g: Game, team: number) {
    g.t.teams[g.t.job] = team;
    g.t.phase = Phase.Job;
    g.t.acted = 0;
    g.sunkNow = false;
    g.t.deadline = Math.floor(Date.now() / 1000) + 600;
    for (let s = 0; s < 4; s++) {
      const bit = 1 << s;
      if (team & bit && g.t.players[s] === ZERO) {
        if (Math.random() < 0.5 && g.traitor === s) g.sunkNow = true;
        g.t.acted |= bit;
      }
    }
    if (g.t.acted === team) this.closeJob(g);
  }

  private closeJob(g: Game) {
    g.t.phase = Phase.JobReveal;
  }

  async team(id: number, a: number, b: number, say: Say) {
    say("Sending the team…");
    await sleep();
    this.log("proposeTeam");
    this.setTeam(this.g(id), (1 << a) | (1 << b));
  }

  async play(id: number, sabotage: boolean, say: Say) {
    say("Encrypting your move in this browser…");
    await sleep();
    const g = this.g(id);
    if (sabotage && g.traitor === 0) g.sunkNow = true;
    g.t.acted |= 1;
    this.log("play");
    if (g.t.acted === g.t.teams[g.t.job]) this.closeJob(g);
  }

  async resolveJob(id: number, say: Say) {
    say("Asking the decryption network…");
    await sleep(900);
    const g = this.g(id);
    const t = g.t;
    this.log("resolveJob");
    if (g.sunkNow) {
      t.sunk |= 1 << t.job;
      t.failedJobs++;
      for (let s = 0; s < 4; s++) if (t.teams[t.job] & (1 << s)) t.suspicion[s]++;
    }
    if (t.failedJobs === 2) {
      t.accused = NOBODY;
      this.finish(g);
    } else if (t.job === 2) {
      this.beginVote(g);
    } else {
      t.job++;
      this.beginTeam(g);
    }
  }

  private beginVote(g: Game) {
    const t = g.t;
    t.phase = Phase.Vote;
    t.acted = 0;
    t.deadline = Math.floor(Date.now() / 1000) + 600;
    g.tally = [0, 0, 0, 0];
    for (let s = 1; s < 4; s++) {
      let pick = (s + 1) % 4;
      for (let i = 2; i < 4; i++) {
        const o = (s + i) % 4;
        if (t.suspicion[o] > t.suspicion[pick]) pick = o;
      }
      g.tally[pick]++;
      t.acted |= 1 << s;
    }
  }

  async vote(id: number, target: number, say: Say) {
    say("Sealing your vote in this browser…");
    await sleep();
    const g = this.g(id);
    if (target !== 0) g.tally[target]++;
    g.t.acted |= 1;
    this.log("vote");
    let acc = NOBODY;
    for (let s = 0; s < 4; s++) if (g.tally.every((v, i) => i === s || g.tally[s] > v)) acc = s;
    g.t.accused = acc;
    this.finish(g);
  }

  private finish(g: Game) {
    g.t.phase = Phase.FinalReveal;
  }

  async resolveGame(id: number, say: Say) {
    say("Asking the decryption network…");
    await sleep(900);
    const g = this.g(id);
    g.t.traitor = g.traitor;
    g.t.crewWon = g.t.failedJobs < 2 && g.t.accused === g.traitor;
    g.t.phase = Phase.Done;
    this.log("resolveGame");
  }

  async nudge() {}

  async say(id: number, text: string) {
    this.g(id).msgs.push({ seat: 0, text });
  }

  async messages(id: number) {
    return this.g(id).msgs;
  }
}
