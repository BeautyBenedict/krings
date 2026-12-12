# Krings

**One of you is lying.**

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

Krings is a four-seat onchain heist built on the Zama Protocol. One seat is secretly the traitor.

## How it plays
1. The contract draws the traitor with encrypted onchain randomness. Each player can read only their own role.
2. There are three jobs. A leader sends two seats on each.
3. Those two secretly help or sabotage. Only the traitor's sabotage has any effect, and only the job result is shown.
4. If two jobs sink, the traitor wins at once. Otherwise everyone votes in secret.
5. The crew wins only if the traitor gets strictly the most votes.

Empty seats are played by bots inside the contract, so one person can play a full game. Bots are simple.

## What stays private
| Data | Who can read it |
|---|---|
| Your role | Only you |
| Job moves | Nobody |
| Votes and vote counts of human players | Nobody |
| Job result, accused seat, traitor at game end | Everyone |

Bot votes are based on public information, so they can be worked out.

## Contract
Deployed on Sepolia at [`0xD3d5cC040010c501d41567feb8B58a465f25F68e`](https://sepolia.etherscan.io/address/0xD3d5cC040010c501d41567feb8B58a465f25F68e).

## Play
Open the site in a wallet browser (for example MetaMask's in-app browser) with some Sepolia ETH.
- **Play solo vs 3 bots** creates and starts a table in two transactions.
- **Host a table** gives you a table number and an invite link. Friends take the other seats, and empty seats become bots.

## Run it locally
```bash
npm ci
npm test              # contract tests on the FHEVM mock
cd web && npm install
npm run dev           # frontend
```
`?sim=1` on the frontend URL runs an offline preview of the interface with no wallet or chain.

## Deploy
The contract is deployed by pushing to the `deploy` branch (or running **Actions -> Deploy to Sepolia**). It needs a `DEPLOYER_PRIVATE_KEY` repository secret for a test-only wallet. The result is saved to `deployments/sepolia.json`. The frontend deploys to Vercel from the repo root (see `vercel.json`).

## Status
Contract, tests and frontend are built. Made for Zama Developer Program Season 5: Confidential Gaming.
