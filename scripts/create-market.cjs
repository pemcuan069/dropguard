// DropGuard - pasar pertama, devnet saja. Pola: predict-pm-amm.dev/hackathon.md
// Pertanyaan: Will SOL be above $74 in 1 hour? (YA menang bila harga akhir CoinGecko SOL/USD di atas $74, TIDAK bila $74 atau kurang.)
// Wallet: wallet latihan yang sudah ada di ./devnet-wallet.json
// (tidak disalin ke folder ini, tidak dicetak secret-nya).
const fs = require("fs");
const { Connection, PublicKey, Keypair, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { getAssociatedTokenAddressSync, getAccount } = require("@solana/spl-token");
const RPC = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const APP = "https://pm-amm-devnet.vercel.app";
const WALLET_PATH = process.env.WALLET_PATH || "./devnet-wallet.json";
const OUT_FILE = "market-dropguard-1.json";
const QUESTION = "Will SOL be above $74 in 1 hour?";
const DURATION_SECS = 3600;
const TARGET_PRICE_USD = 74;
const RULE = "above74"; // YA menang bila harga akhir CoinGecko SOL/USD > $74, TIDAK bila <= $74.
const DEPOSIT_USDC = 50;
const BUY_USDC = 5;
async function tokenBal(c, owner, mint) {
  try {
    const ata = getAssociatedTokenAddressSync(mint, owner);
    if (!(await c.getAccountInfo(ata))) return 0;
    return Number((await getAccount(c, ata)).amount) / 1e6;
  } catch { return 0; }
}
async function main() {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_PATH, "utf8"))));
  const c = new Connection(RPC, "confirmed");
  const sol = (await c.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
  const usdc = await tokenBal(c, kp.publicKey, USDC_MINT);
  console.log("wallet:", kp.publicKey.toBase58(), "SOL:", sol, "mUSDC:", usdc);
  if (sol < 0.05) throw new Error("SOL kurang dari 0.05, isi dulu lewat faucet devnet");
  if (usdc < DEPOSIT_USDC + 2 * BUY_USDC) throw new Error("mUSDC kurang, isi dulu lewat faucet devnet");
  const provider = new AnchorProvider(c, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const res = await client.send.createMarket({ name: QUESTION, durationSecs: DURATION_SECS, initialPriceBps: 5000, depositUsdc: DEPOSIT_USDC });
  const marketId = res.marketId;
  const marketPda = res.marketPda;
  const createSig = res.sig || res.signature || null;
  console.log("marketId:", marketId);
  console.log("marketPda:", marketPda);
  console.log("createSig:", createSig);
  const market = new PublicKey(marketPda);
  const amountIn = BUY_USDC * 1000000;
  const buyYesSig = await client.send.swap(market, "usdcToYes", amountIn, 1);
  console.log("buy YES 5 mUSDC sig:", buyYesSig);
  const buyNoSig = await client.send.swap(market, "usdcToNo", amountIn, 1);
  console.log("buy NO 5 mUSDC sig:", buyNoSig);
  const now = Math.floor(Date.now() / 1000);
  const out = {
    project: "DropGuard", day: 1, wallet: kp.publicKey.toBase58(),
    question: QUESTION, rule: RULE, targetPriceUsd: TARGET_PRICE_USD, durationSecs: DURATION_SECS, depositUsdc: DEPOSIT_USDC,
    buyYesUsdc: BUY_USDC, buyNoUsdc: BUY_USDC,
    marketId, marketPda, createSig, buyYesSig, buyNoSig,
    marketUrl: APP + "/market/" + marketId,
    explorerMarketUrl: "https://explorer.solana.com/address/" + marketPda + "?cluster=devnet",
    buyYesTxUrl: "https://explorer.solana.com/tx/" + buyYesSig + "?cluster=devnet",
    buyNoTxUrl: "https://explorer.solana.com/tx/" + buyNoSig + "?cluster=devnet",
    createdAt: new Date(now * 1000).toISOString(), endTs: now + DURATION_SECS,
    balancesBefore: { sol, usdc }
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2));
  console.log("Saved", OUT_FILE);
  console.log("Market:", out.marketUrl);
}
main().catch((e) => { console.error("ERROR:", e); process.exit(1); });
