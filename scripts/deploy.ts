import { ethers, network } from "hardhat";
import { mkdirSync, writeFileSync } from "fs";

// Hide anything that looks like a private key before it is written to the repo.
const clean = (s: string) => s.replace(/(0x)?[0-9a-fA-F]{64}/g, "[redacted]").slice(0, 400);

async function main() {
  mkdirSync("deployments", { recursive: true });
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("DEPLOYER_PRIVATE_KEY is missing or empty in the GitHub secrets");

  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`Deployer ${deployer.address} balance ${ethers.formatEther(balance)} ETH`);
  if (balance === 0n) throw new Error(`Deployer ${deployer.address} has 0 Sepolia ETH. Fund it from a faucet and run again.`);

  const krings = await (await ethers.getContractFactory("Krings")).deploy();
  const receipt = await krings.deploymentTransaction()!.wait();
  const address = await krings.getAddress();
  console.log(`Krings deployed to ${address}`);

  writeFileSync(
    "deployments/sepolia.json",
    JSON.stringify(
      {
        ok: true,
        address,
        deployer: deployer.address,
        chainId: Number(network.config.chainId),
        block: receipt!.blockNumber,
        tx: receipt!.hash,
        time: new Date().toISOString(),
      },
      null,
      2,
    ) + "\n",
  );
}

main().catch((e) => {
  const message = clean(String(e?.message ?? e));
  console.error(message);
  writeFileSync("deployments/sepolia.json", JSON.stringify({ ok: false, error: message, time: new Date().toISOString() }, null, 2) + "\n");
  process.exitCode = 1;
});
