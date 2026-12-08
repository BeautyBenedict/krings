import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-verify";
import "@typechain/hardhat";
import type { HardhatUserConfig } from "hardhat/config";

// The deploy key comes from the environment only. Never commit it.
const key = process.env.DEPLOYER_PRIVATE_KEY?.trim();

const config: HardhatUserConfig = {
  networks: {
    sepolia: {
      chainId: 11155111,
      url: process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
      accounts: key ? [key.startsWith("0x") ? key : `0x${key}`] : [],
    },
  },
  solidity: {
    version: "0.8.27",
    settings: { optimizer: { enabled: true, runs: 800 }, evmVersion: "cancun" },
  },
  typechain: { outDir: "types", target: "ethers-v6" },
};

export default config;
