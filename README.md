# Krings

**One of you is lying.**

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

## Run it
```bash
npm ci
npm test
```

## Deploy to Sepolia
Add a repository secret named `DEPLOYER_PRIVATE_KEY` (a test-only wallet), then run **Actions → Deploy to Sepolia**.

## Status
Contract and tests are done. Frontend is next. Built for Zama Developer Program Season 5: Confidential Gaming.
