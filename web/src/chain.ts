import { BrowserProvider, Contract, type ContractTransactionResponse } from "ethers";
import { createInstance, initSDK, SepoliaConfig } from "@zama-fhe/relayer-sdk/web";
import abi from "./abi.json";
import { CHAIN_ID, CONTRACT } from "./config";
import type { Api, Msg, Say, Table, TxLog } from "./types";

const eth = () => (window as any).ethereum;

/** Looks a decrypted value up by its handle, ignoring hex case. */
function pick(values: Record<string, unknown>, handle: string): any {
  const key = Object.keys(values).find((k) => k.toLowerCase() === handle.toLowerCase());
  if (!key) throw new Error("The decryption service did not return this value yet.");
  return values[key];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ChainClient implements Api {
  mode = "chain" as const;
  address = "";
  txs: TxLog[] = [];
  private contract!: Contract;
  private signer: any;
  private provider!: BrowserProvider;
  private fhe: any;
  private roleCache = new Map<string, boolean>();

  async connect() {
    if (!eth()) throw new Error("No wallet found. Open this page in MetaMask or another wallet browser.");
    await eth().request({ method: "eth_requestAccounts" });
    try {
      await eth().request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + CHAIN_ID.toString(16) }] });
    } catch (e: any) {
      if (e?.code !== 4902) throw e;
      await eth().request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: "0x" + CHAIN_ID.toString(16),
            chainName: "Sepolia",
            nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
            rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
            blockExplorerUrls: ["https://sepolia.etherscan.io"],
          },
        ],
      });
    }
    this.provider = new BrowserProvider(eth());
    this.signer = await this.provider.getSigner();
    this.address = await this.signer.getAddress();
    this.contract = new Contract(CONTRACT, abi, this.signer);
    eth().on?.("accountsChanged", () => location.reload());
    eth().on?.("chainChanged", () => location.reload());
  }

  private async engine(say: Say) {
    if (this.fhe) return this.fhe;
    say("Loading the encryption engine (a few seconds the first time)…");
    await initSDK();
    this.fhe = await createInstance({ ...SepoliaConfig, network: eth() });
    return this.fhe;
  }

  private async send(label: string, say: Say, fn: () => Promise<ContractTransactionResponse>) {
    say("Confirm in your wallet…");
    const tx = await fn();
    say("Waiting for Sepolia to confirm…");
    const receipt = await tx.wait();
    this.txs.unshift({ label, hash: tx.hash });
    return receipt!;
  }

  async table(id: number): Promise<Table> {
    const t = await this.contract.getTable(id);
    return {
      players: [...t.players].map(String),
      joined: Number(t.joined),
      phase: Number(t.phase),
      job: Number(t.job),
      failedJobs: Number(t.failedJobs),
      acted: Number(t.acted),
      teams: [...t.teams].map(Number),
      sunk: Number(t.sunk),
      suspicion: [...t.suspicion].map(Number),
      deadline: Number(t.deadline),
      traitor: Number(t.traitor),
      accused: Number(t.accused),
      crewWon: Boolean(t.crewWon),
    };
  }

  async handles(id: number) {
    const roles: string[] = [];
    for (let s = 0; s < 4; s++) roles.push(String(await this.contract.getRole(id, s)));
    return { roles, job: String(await this.contract.getJobHandle(id)) };
  }

  /** Decrypts only the caller's own role. The wallet signs a short-lived request. */
  async role(id: number, seat: number, say: Say) {
    const key = `${id}:${seat}`;
    if (this.roleCache.has(key)) return this.roleCache.get(key)!;
    const fhe = await this.engine(say);
    const handle = String(await this.contract.getRole(id, seat));
    say("Sign the request to open your envelope…");
    const keypair = fhe.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const days = 1;
    const eip = fhe.createEIP712(keypair.publicKey, [CONTRACT], start, days);
    const signature = await this.signer.signTypedData(
      eip.domain,
      { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification },
      eip.message,
    );
    say("Decrypting for you only…");
    const out = await fhe.userDecrypt(
      [{ handle, contractAddress: CONTRACT }],
      keypair.privateKey,
      keypair.publicKey,
      signature.replace("0x", ""),
      [CONTRACT],
      this.address,
      start,
      days,
    );
    const v = pick(out, handle);
    const isTraitor = v === true || v === 1n || v === "true";
    this.roleCache.set(key, isTraitor);
    return isTraitor;
  }

  async createGame(solo: boolean, say: Say) {
    const receipt = await this.send("createGame", say, () => this.contract.createGame());
    let id = -1;
    for (const log of receipt.logs) {
      const parsed = this.contract.interface.parseLog(log as any);
      if (parsed?.name === "GameCreated") id = Number(parsed.args.id);
    }
    if (id < 0) throw new Error("Could not read the new game id from the receipt.");
    try {
      localStorage.setItem(`krings:start:${id}`, String(receipt.blockNumber));
    } catch {}
    if (solo) await this.start(id, say);
    return id;
  }

  async join(id: number, say: Say) {
    const receipt = await this.send("joinGame", say, () => this.contract.joinGame(id));
    try {
      localStorage.setItem(`krings:start:${id}`, String(receipt.blockNumber));
    } catch {}
  }

  async start(id: number, say: Say) {
    await this.send("startGame", say, () => this.contract.startGame(id));
  }

  async team(id: number, a: number, b: number, say: Say) {
    await this.send("proposeTeam", say, () => this.contract.proposeTeam(id, a, b));
  }

  async play(id: number, sabotage: boolean, say: Say) {
    const fhe = await this.engine(say);
    say("Encrypting your move in this browser…");
    const input = fhe.createEncryptedInput(CONTRACT, this.address);
    input.addBool(sabotage);
    const enc = await input.encrypt();
    await this.send("play", say, () => this.contract.play(id, enc.handles[0], enc.inputProof));
  }

  async vote(id: number, target: number, say: Say) {
    const fhe = await this.engine(say);
    say("Sealing your vote in this browser…");
    const input = fhe.createEncryptedInput(CONTRACT, this.address);
    input.add8(target);
    const enc = await input.encrypt();
    await this.send("vote", say, () => this.contract.vote(id, enc.handles[0], enc.inputProof));
  }

  /** Public decryption can lag a few seconds behind the block, so it retries. */
  private async publicDecrypt(handles: string[], say: Say) {
    const fhe = await this.engine(say);
    let lastError: unknown;
    for (let i = 0; i < 15; i++) {
      try {
        say(i ? `Waiting for the decryption network… (${i})` : "Asking the decryption network…");
        return await fhe.publicDecrypt(handles);
      } catch (e) {
        lastError = e;
        await sleep(4000);
      }
    }
    throw lastError;
  }

  async resolveJob(id: number, say: Say) {
    const handle = String(await this.contract.getJobHandle(id));
    const res = await this.publicDecrypt([handle], say);
    const v = pick(res.clearValues, handle);
    const sunk = v === true || v === 1n || v === "true";
    await this.send("resolveJob", say, () => this.contract.resolveJob(id, sunk, res.decryptionProof));
  }

  async resolveGame(id: number, say: Say) {
    const [traitor, accused] = await this.contract.getFinalHandles(id);
    const handles = [String(traitor), String(accused)];
    const res = await this.publicDecrypt(handles, say);
    await this.send("resolveGame", say, () =>
      this.contract.resolveGame(id, Number(pick(res.clearValues, handles[0])), Number(pick(res.clearValues, handles[1])), res.decryptionProof),
    );
  }

  async nudge(id: number, say: Say) {
    await this.send("forceTimeout", say, () => this.contract.forceTimeout(id));
  }

  async say(id: number, text: string, say: Say) {
    await this.send("say", say, () => this.contract.say(id, text));
  }

  async messages(id: number): Promise<Msg[]> {
    try {
      const latest = await this.provider.getBlockNumber();
      const saved = Number(localStorage.getItem(`krings:start:${id}`));
      const from = saved > 0 ? saved : Math.max(0, latest - 2500);
      const logs = await this.contract.queryFilter(this.contract.filters.Said(id), from, latest);
      return logs.map((l: any) => ({ seat: Number(l.args.seat), text: String(l.args.message) }));
    } catch {
      return [];
    }
  }
}
