export const Phase = { Lobby: 0, Team: 1, Job: 2, JobReveal: 3, Vote: 4, FinalReveal: 5, Done: 6 } as const;
export const NOBODY = 4;

export interface Table {
  players: string[];
  joined: number;
  phase: number;
  job: number;
  failedJobs: number;
  acted: number;
  teams: number[];
  sunk: number;
  suspicion: number[];
  deadline: number;
  traitor: number;
  accused: number;
  crewWon: boolean;
}

export interface Msg {
  seat: number;
  text: string;
}
export interface TxLog {
  label: string;
  hash: string;
}
export type Say = (status: string) => void;

export interface Api {
  mode: "chain" | "sim";
  address: string;
  txs: TxLog[];
  connect(): Promise<void>;
  table(id: number): Promise<Table>;
  handles(id: number): Promise<{ roles: string[]; job: string }>;
  role(id: number, seat: number, say: Say): Promise<boolean>;
  createGame(solo: boolean, say: Say): Promise<number>;
  join(id: number, say: Say): Promise<void>;
  start(id: number, say: Say): Promise<void>;
  team(id: number, a: number, b: number, say: Say): Promise<void>;
  play(id: number, sabotage: boolean, say: Say): Promise<void>;
  vote(id: number, target: number, say: Say): Promise<void>;
  resolveJob(id: number, say: Say): Promise<void>;
  resolveGame(id: number, say: Say): Promise<void>;
  nudge(id: number, say: Say): Promise<void>;
  say(id: number, text: string, say: Say): Promise<void>;
  messages(id: number): Promise<Msg[]>;
}
