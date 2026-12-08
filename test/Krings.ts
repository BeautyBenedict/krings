import { expect } from "chai";
import { ethers, fhevm, network } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { Krings } from "../types";

const Phase = { Lobby: 0, Team: 1, Job: 2, JobReveal: 3, Vote: 4, FinalReveal: 5, Done: 6 };
const NOBODY = 4;

describe("Krings", () => {
  let game: Krings;
  let address: string;
  let players: HardhatEthersSigner[];
  let outsider: HardhatEthersSigner;

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    const signers = await ethers.getSigners();
    players = signers.slice(0, 4);
    outsider = signers[5];
    game = (await (await ethers.getContractFactory("Krings")).deploy()) as unknown as Krings;
    address = await game.getAddress();
  });

  async function startFull() {
    await game.connect(players[0]).createGame();
    for (const p of players.slice(1)) await game.connect(p).joinGame(0);
    await game.connect(players[0]).startGame(0);
  }

  async function isTraitor(seat: number) {
    return fhevm.userDecryptEbool(await game.getRole(0, seat), address, players[seat]);
  }

  async function findTraitor() {
    const roles = [];
    for (let s = 0; s < 4; s++) roles.push(await isTraitor(s));
    expect(roles.filter(Boolean)).to.have.length(1);
    return roles.indexOf(true);
  }

  async function play(seat: number, sabotage: boolean) {
    const input = await fhevm.createEncryptedInput(address, players[seat].address).addBool(sabotage).encrypt();
    return game.connect(players[seat]).play(0, input.handles[0], input.inputProof);
  }

  async function vote(seat: number, target: number) {
    const input = await fhevm.createEncryptedInput(address, players[seat].address).add8(target).encrypt();
    return game.connect(players[seat]).vote(0, input.handles[0], input.inputProof);
  }

  async function resolveJob() {
    const res = await fhevm.publicDecrypt([await game.getJobHandle(0)]);
    const sunk = Object.values(res.clearValues)[0] as boolean;
    await game.resolveJob(0, sunk, res.decryptionProof);
    return sunk;
  }

  async function resolveGame() {
    const handles = [...(await game.getFinalHandles(0))];
    const res = await fhevm.publicDecrypt(handles);
    const [traitor, accused] = handles.map((h) => Number(res.clearValues[h as `0x${string}`]));
    await game.resolveGame(0, traitor, accused, res.decryptionProof);
    return game.getTable(0);
  }

  async function job(a: number, b: number, sabotage = false) {
    const leader = Number(await game.leaderOf(0));
    await game.connect(players[leader]).proposeTeam(0, a, b);
    await play(a, sabotage);
    await play(b, sabotage);
    return resolveJob();
  }

  it("deals exactly one traitor and keeps roles private", async () => {
    await startFull();
    await findTraitor();
    const handle = await game.getRole(0, 0);
    await expect(fhevm.userDecryptEbool(handle, address, players[1])).to.be.rejected;
    await expect(fhevm.userDecrypt(FhevmType.ebool, handle, address, outsider)).to.be.rejected;
    await expect(fhevm.publicDecrypt([handle])).to.be.rejected;
  });

  it("ignores sabotage from crew members", async () => {
    await startFull();
    const t = await findTraitor();
    const crew = [0, 1, 2, 3].filter((s) => s !== t);
    expect(await job(crew[0], crew[1], true)).to.equal(false);
  });

  it("lets the traitor win by sinking two jobs", async () => {
    await startFull();
    const t = await findTraitor();
    expect(await job(t, (t + 1) % 4, true)).to.equal(true);
    expect(await job(t, (t + 2) % 4, true)).to.equal(true);
    const table = await resolveGame();
    expect(table.crewWon).to.equal(false);
    expect(Number(table.traitor)).to.equal(t);
    expect(Number(table.accused)).to.equal(NOBODY);
  });

  async function reachVote() {
    await startFull();
    const t = await findTraitor();
    for (let i = 0; i < 3; i++) await job(t, (t + 1) % 4, false);
    expect((await game.getTable(0)).phase).to.equal(Phase.Vote);
    return t;
  }

  it("lets the crew win by voting out the traitor", async () => {
    const t = await reachVote();
    for (let s = 0; s < 4; s++) await vote(s, s === t ? (t + 1) % 4 : t);
    const table = await resolveGame();
    expect(table.crewWon).to.equal(true);
    expect(Number(table.accused)).to.equal(t);
  });

  it("ignores self-votes", async () => {
    const t = await reachVote();
    // if the self-vote counted, seat t would have 2 votes and be accused
    await vote(t, t);
    await vote((t + 1) % 4, t);
    await vote((t + 2) % 4, (t + 3) % 4);
    await vote((t + 3) % 4, (t + 2) % 4);
    expect(Number((await resolveGame()).accused)).to.equal(NOBODY);
  });

  it("accuses nobody on a real tie", async () => {
    await reachVote();
    await vote(0, 1);
    await vote(1, 0);
    await vote(2, 1);
    await vote(3, 0);
    const table = await resolveGame();
    expect(Number(table.accused)).to.equal(NOBODY);
    expect(table.crewWon).to.equal(false);
  });

  it("rejects cheating", async () => {
    await startFull();
    await expect(game.connect(players[1]).proposeTeam(0, 0, 1)).to.be.revertedWithCustomError(game, "NotAllowed");
    await expect(game.connect(players[0]).proposeTeam(0, 1, 1)).to.be.revertedWithCustomError(game, "BadTeam");
    await game.connect(players[0]).proposeTeam(0, 0, 1);
    await expect(play(2, true)).to.be.revertedWithCustomError(game, "NotAllowed");
    await play(0, false);
    await expect(play(0, true)).to.be.revertedWithCustomError(game, "AlreadyActed");
    await play(1, false);
    const res = await fhevm.publicDecrypt([await game.getJobHandle(0)]);
    await expect(game.resolveJob(0, true, res.decryptionProof)).to.be.reverted; // forged result
    await expect(game.connect(outsider).say(0, "hi")).to.be.revertedWithCustomError(game, "NotSeated");
  });

  it("moves a stalled table along after the timeout", async () => {
    await startFull();
    await expect(game.connect(players[1]).forceTimeout(0)).to.be.revertedWithCustomError(game, "TooEarly");
    const wait = async () => {
      await network.provider.send("evm_increaseTime", [601]);
      await network.provider.send("evm_mine");
    };
    for (let i = 0; i < 3; i++) {
      await wait();
      await game.connect(players[1]).forceTimeout(0); // team
      await wait();
      await game.connect(players[1]).forceTimeout(0); // job
      expect(await resolveJob()).to.equal(false);
    }
    await wait();
    await game.connect(players[1]).forceTimeout(0); // vote
    expect(Number((await resolveGame()).accused)).to.equal(NOBODY);
  });

  it("plays complete solo games against bots", async () => {
    for (let round = 0; round < 8; round++) {
      await game.connect(players[0]).createGame();
      await game.connect(players[0]).startGame(round);
      const mine = await fhevm.userDecryptEbool(await game.getRole(round, 0), address, players[0]);
      for (let step = 0; step < 20; step++) {
        const table = await game.getTable(round);
        const phase = Number(table.phase);
        if (phase === Phase.Done) break;
        if (phase === Phase.Team) await game.connect(players[0]).proposeTeam(round, 0, 1 + (round % 3));
        if (phase === Phase.Job) {
          const input = await fhevm.createEncryptedInput(address, players[0].address).addBool(mine).encrypt();
          await game.connect(players[0]).play(round, input.handles[0], input.inputProof);
        }
        if (phase === Phase.JobReveal) {
          const res = await fhevm.publicDecrypt([await game.getJobHandle(round)]);
          await game.resolveJob(round, Object.values(res.clearValues)[0] as boolean, res.decryptionProof);
        }
        if (phase === Phase.Vote) {
          const input = await fhevm.createEncryptedInput(address, players[0].address).add8(1).encrypt();
          await game.connect(players[0]).vote(round, input.handles[0], input.inputProof);
        }
        if (phase === Phase.FinalReveal) {
          const handles = [...(await game.getFinalHandles(round))];
          const res = await fhevm.publicDecrypt(handles);
          const [tr, ac] = handles.map((h) => Number(res.clearValues[h as `0x${string}`]));
          await game.resolveGame(round, tr, ac, res.decryptionProof);
        }
      }
      expect((await game.getTable(round)).phase).to.equal(Phase.Done);
    }
  });
});
