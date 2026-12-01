const fs = require("fs");
const { Connection, PublicKey, Keypair, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { getAssociatedTokenAddressSync, getAccount } = require("@solana/spl-token");
const RPC = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const IN_FILE = process.argv[2] || "./market3.json";
const OUT_FILE = process.argv[3] || (IN_FILE.includes("74") ? "./result-74.json" : "./result-current.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => (v && typeof v.toNumber === "function" ? v.toNumber() : Number(v));
async function tokenBal(c, o, m) {
  try {
    const a = getAssociatedTokenAddressSync(m, o);
    const acc = await getAccount(c, a);
    return Number(acc.amount) / 1e6;
  } catch (e) { return 0; }
}
// ---- Aturan harga v2 (target $74): SOL/USD dari CoinGecko. CoinGecko saja (gratis, tanpa API key). ----
async function fetchJson(url, tries) {
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) { lastErr = e; await sleep(2000); }
  }
  throw lastErr;
}
async function fetchSolPriceNow() {
  try {
    const d = await fetchJson("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd", 5);
    const price = Number(d && d.solana && d.solana.usd);
    if (!price) throw new Error("bad coingecko price");
    return { price, source: "coingecko:solana usd" };
  } catch (e) {
    console.log("CoinGecko gagal, coba lagi:", e.message);
    const d = await fetchJson("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd", 5);
    const price = Number(d && d.solana && d.solana.usd);
    if (!price) throw new Error("CoinGecko juga gagal");
    return { price, source: "coingecko:solana/usd" };
  }
}
async function fetchSolPriceAt(unixTs) {
  try {
    const startMs = (unixTs - 180) * 1000;
    const endMs = (unixTs + 180) * 1000;
    const url = "https://api.coingecko.com/api/v3/coins/solana/market_chart/range?vs_currency=usd&from=" + Math.floor(startMs / 1000) + "&to=" + Math.floor(endMs / 1000);
    const kl = ((await fetchJson(url, 5)).prices || []);
    if (Array.isArray(kl) && kl.length) {
      let best = null;
      let bestDiff = Infinity;
      for (const k of kl) {
        const diff = Math.abs(Number(k[0]) - unixTs * 1000);
        if (diff < bestDiff) { bestDiff = diff; best = k; }
      }
      const price = Number(best[1]);
      if (price) return { price, source: "coingecko:solana range@" + new Date(Number(best[0])).toISOString() };
    }
    throw new Error("range kosong");
  } catch (e) {
    console.log("CoinGecko range gagal, fallback harga saat ini:", e.message);
    const now = await fetchSolPriceNow();
    return { price: now.price, source: now.source + " (fallback, diambil saat resolve)" };
  }
}
async function main() {
  const info = JSON.parse(fs.readFileSync(IN_FILE, "utf8"));
  const secret = JSON.parse(fs.readFileSync("./devnet-wallet.json", "utf8"));
  const keypair = Keypair.fromSecretKey(Uint8Array.from(secret));
  const connection = new Connection(RPC, "confirmed");
  const provider = new AnchorProvider(connection, new Wallet(keypair), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const market = new PublicKey(info.marketPda);
  console.log("Wallet:", keypair.publicKey.toBase58(), "Market:", info.marketPda, "endTs:", info.endTs);
  let waitMs = (info.endTs * 1000) - Date.now() + 5000;
  if (waitMs > 0) { console.log("Waiting", Math.ceil(waitMs / 1000), "s until market end..."); await sleep(waitMs); }
  let m = await client.fetchMarket(market);
  console.log("Before resolve winningSide:", m.winningSide, "endTs:", num(m.endTs));
  const end = await fetchSolPriceAt(info.endTs);
  const endTimeUnix = Math.floor(Date.now() / 1000);
  const dropPct = info.startPrice != null ? ((info.startPrice - end.price) / info.startPrice) * 100 : null;
// Pasar lama 2664424323133888 dan 178329294738080 tetap memakai aturan lama
// (YA menang bila turun lebih dari ambang persen). Pasar baru memakai aturan
// target harga: YA menang bila harga akhir CoinGecko SOL/USD di atas $74,
// TIDAK menang bila $74 atau kurang.
const LEGACY_MARKET_IDS = ["2664424323133888", "178329294738080"];
const isLegacyMarket = LEGACY_MARKET_IDS.includes(String(info.marketId));
const isAbove74 = !isLegacyMarket && (info.rule === "above74" || info.targetPriceUsd != null);
const targetPriceUsd = isAbove74 ? (info.targetPriceUsd != null ? info.targetPriceUsd : 74) : null;
  const threshold = info.thresholdPct != null ? info.thresholdPct : 1;
  const side = isAbove74 ? (end.price > targetPriceUsd ? "yes" : "no") : (dropPct > threshold ? "yes" : "no");
  console.log("Harga awal SOL:", info.startPrice, "sumber:", info.startPriceSource, "waktu:", info.startPriceTime);
  console.log("Harga akhir SOL:", end.price, "sumber:", end.source, "waktu:", new Date(endTimeUnix * 1000).toISOString());
  if (isAbove74) {
  console.log("Harga akhir CoinGecko SOL/USD:", end.price, "| target: $" + targetPriceUsd, "| YA menang bila > target, TIDAK bila <= target", "=> sisi menang:", side.toUpperCase());
} else {
  console.log("Turun persen:", dropPct != null ? dropPct.toFixed(4) + "%" : "(tanpa harga awal)", "ambang:", threshold + "%", "=> sisi menang:", side.toUpperCase());
}
  const resolveSig = await client.send.resolveMarket(market, side);
  console.log("RESOLVE sig=" + resolveSig);
  console.log("  tx: https://explorer.solana.com/tx/" + resolveSig + "?cluster=devnet");
  m = await client.fetchMarket(market);
  console.log("After resolve winningSide:", m.winningSide, "(1=YES,2=NO)");
  const beforeUsdc = await tokenBal(connection, keypair.publicKey, USDC_MINT);
  const beforeYes = await tokenBal(connection, keypair.publicKey, m.yesMint);
  const beforeNo = await tokenBal(connection, keypair.publicKey, m.noMint);
  console.log("BALANCES BEFORE CLAIM mUSDC=" + beforeUsdc + " YES=" + beforeYes + " NO=" + beforeNo);
  const claimSig = await client.send.claimWinnings(market);
  console.log("CLAIM sig=" + claimSig);
  console.log("  tx: https://explorer.solana.com/tx/" + claimSig + "?cluster=devnet");
  await sleep(3000);
  const afterUsdc = await tokenBal(connection, keypair.publicKey, USDC_MINT);
  const afterYes = await tokenBal(connection, keypair.publicKey, m.yesMint);
  const afterNo = await tokenBal(connection, keypair.publicKey, m.noMint);
  console.log("BALANCES AFTER CLAIM mUSDC=" + afterUsdc + " YES=" + afterYes + " NO=" + afterNo + " CHANGE=" + (afterUsdc - beforeUsdc));
  const out = Object.assign({}, info, { endPrice: end.price, endPriceSource: end.source, endPriceTimeUnix: endTimeUnix, endPriceTime: new Date(endTimeUnix * 1000).toISOString(), dropPct, thresholdPct: isAbove74 ? null : threshold, rule: isAbove74 ? "above74" : "drop20", targetPriceUsd, winningSideCalc: side, resolveSig, claimSig, usdcBeforeClaim: beforeUsdc, usdcAfterClaim: afterUsdc, claimGain: afterUsdc - beforeUsdc });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2));
  fs.writeFileSync(IN_FILE, JSON.stringify(out, null, 2));
  console.log("Saved " + OUT_FILE);
  console.log("DONE resolve+claim");
}
main().catch((e) => { console.error("ERROR:", e); process.exit(1); });
