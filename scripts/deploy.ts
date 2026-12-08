import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("Set DEPLOYER_PRIVATE_KEY first");
  const krings = await (await ethers.getContractFactory("Krings")).deploy();
  await krings.waitForDeployment();
  const line = `Krings deployed to ${await krings.getAddress()}`;
  console.log(line);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) (await import("fs")).appendFileSync(summary, `## ${line}\n`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
