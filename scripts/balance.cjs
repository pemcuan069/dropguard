// DropGuard - cek saldo wallet latihan (devnet saja). Tidak mencetak secret key.
const fs = require("fs");
const { Connection, PublicKey, Keypair, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { getAssociatedTokenAddressSync, getAccount } = require("@solana/spl-token");
const RPC = "https://api.devnet.solana.com";
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_PATH = process.env.WALLET_PATH || "./devnet-wallet.json";
async function tokenBal(c, owner, mint) {
  try {
    const ata = getAssociatedTokenAddressSync(mint, owner);
    const a = await c.getAccountInfo(ata);
    if (!a) return 0;
    const acc = await getAccount(c, ata);
    return Number(acc.amount) / 1e6;
  } catch { return 0; }
}
async function main() {
  const secret = JSON.parse(fs.readFileSync(WALLET_PATH, "utf8"));
  const kp = Keypair.fromSecretKey(Uint8Array.from(secret));
  const c = new Connection(RPC, "confirmed");
  const sol = (await c.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
  const usdc = await tokenBal(c, kp.publicKey, USDC_MINT);
  console.log("wallet:", kp.publicKey.toBase58());
  console.log("SOL:", sol);
  console.log("mUSDC:", usdc);
}
main().catch((e) => { console.error("ERROR:", e); process.exit(1); });
