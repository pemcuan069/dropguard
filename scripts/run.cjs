const fs = require("fs");
const { Connection, PublicKey, Keypair, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { getAssociatedTokenAddressSync, getAccount } = require("@solana/spl-token");
const { priceFromReserves, i80f48ToNumber } = require("@pm-amm/sdk/math");
const RPC = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const APP = "https://pm-amm-devnet.vercel.app";
const WALLET_FILE = "./devnet-wallet.json";
const OUT_FILE = process.argv[2] || "./market-current.json";
const TARGET_PRICE_USD = null; // Target = harga CoinGecko saat dibuat; diisi di main().
const RULE = "aboveStartPrice"; // YA menang bila harga akhir di atas X, TIDAK bila X atau kurang.
// Aturan sekarang: X = harga CoinGecko saat pasar dibuat; YA menang bila harga akhir di atas X, TIDAK bila X atau kurang.
const DURATION_SECS = 3600;
const QUESTION = null; // Pertanyaan dibuat di main() dari harga awal.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function loadWallet() {
  if (fs.existsSync(WALLET_FILE)) {
    const s = JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"));
    return Keypair.fromSecretKey(Uint8Array.from(s));
  }
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_FILE, JSON.stringify(Array.from(kp.secretKey)));
  return kp;
}
async function ensureSol(c, k) {
  for (let i = 0; i < 12; i++) {
    const bal = await c.getBalance(k.publicKey);
    console.log("SOL balance try", i, ":", bal / LAMPORTS_PER_SOL);
    if (bal >= 0.05 * LAMPORTS_PER_SOL) return;
    await sleep(5000);
  }
  throw new Error("SOL below 0.05 after retries");
}
async function ensureUsdc(c, k) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, k.publicKey);
  let bal = 0;
  try {
    const a = await getAccount(c, ata);
    bal = Number(a.amount) / 1e6;
  } catch (e) {}
  console.log("mUSDC balance:", bal);
  if (bal < 100) {
    console.log("Requesting mUSDC from faucet...");
    const r = await fetch("https://pm-amm-devnet.vercel.app/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: k.publicKey.toBase58() }) });
    const d = await r.json();
    console.log("Faucet:", JSON.stringify(d));
    if (!r.ok) throw new Error("Faucet failed: " + JSON.stringify(d));
    await sleep(5000);
  }
}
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
async function price(client, market) {
  const m = await client.fetchMarket(market);
  const p = priceFromReserves(i80f48ToNumber(m.reserveYes), i80f48ToNumber(m.reserveNo), i80f48ToNumber(m.lZero));
  return { m, price: p };
}
async function buy(client, market, side, usdc) {
  const before = await price(client, market);
  const amountIn = Math.round(usdc * 1e6);
  const sig = await client.send.swap(market, side === "yes" ? "usdcToYes" : "usdcToNo", amountIn, 1);
  const after = await price(client, market);
  console.log("BUY " + side.toUpperCase() + " " + usdc + " mUSDC sig=" + sig + " priceBefore=" + before.price.toFixed(4) + " priceAfter=" + after.price.toFixed(4));
  console.log("  tx: https://explorer.solana.com/tx/" + sig + "?cluster=devnet");
  return sig;
}
async function main() {
  const keypair = loadWallet();
  console.log("Wallet (devnet-only, new):", keypair.publicKey.toBase58());
  const connection = new Connection(RPC, "confirmed");
  await ensureUsdc(connection, keypair);
  await ensureSol(connection, keypair);
  const provider = new AnchorProvider(connection, new Wallet(keypair), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const start = await fetchSolPriceNow();
  const TARGET_PRICE_USD = start.price;
  const QUESTION = "Will SOL be above " + start.price + " in 1 hour?";
  const RULE = "aboveStartPrice";
  const startTimeUnix = Math.floor(Date.now() / 1000);
  console.log("Harga awal SOL:", start.price, "sumber:", start.source, "waktu:", new Date(startTimeUnix * 1000).toISOString());
  const name = QUESTION;
  console.log("Creating market:", name);
  const r = await client.send.createMarket({ name, durationSecs: DURATION_SECS, initialPriceBps: 5000, depositUsdc: 50 });
  const marketId = r.marketId;
  const marketPda = r.marketPda;
  const createSig = r.signature;
  console.log("CREATE marketId=" + marketId + " marketPda=" + marketPda + " sig=" + createSig);
  console.log("  market: https://explorer.solana.com/address/" + marketPda + "?cluster=devnet");
  console.log("  tx: https://explorer.solana.com/tx/" + createSig + "?cluster=devnet");
  console.log("  app: " + APP + "/market/" + marketId);
  const market = new PublicKey(marketPda);
  let s = await price(client, market);
  console.log("Price at creation (YES):", s.price.toFixed(4), "endTs:", num(s.m.endTs), "winningSide:", s.m.winningSide);
  const buyYesSig = await buy(client, market, "yes", 5);
  const buyNoSig = await buy(client, market, "no", 5);
  s = await price(client, market);
  console.log("Final price (YES):", s.price.toFixed(4));
  const usdc = await tokenBal(connection, keypair.publicKey, USDC_MINT);
  const yes = await tokenBal(connection, keypair.publicKey, s.m.yesMint);
  const no = await tokenBal(connection, keypair.publicKey, s.m.noMint);
  const sol = await connection.getBalance(keypair.publicKey);
  console.log("BALANCES SOL=" + (sol / LAMPORTS_PER_SOL) + " mUSDC=" + usdc + " YES=" + yes + " NO=" + no);
  const out = { wallet: keypair.publicKey.toBase58(), name, rule: RULE, targetPriceUsd: TARGET_PRICE_USD, durationSecs: DURATION_SECS, marketId, marketPda, createSig, buyYesSig, buyNoSig, endTs: num(s.m.endTs), priceAfterBuys: s.price, startPrice: start.price, startPriceSource: start.source, startPriceTimeUnix: startTimeUnix, startPriceTime: new Date(startTimeUnix * 1000).toISOString(), balances: { sol: sol / LAMPORTS_PER_SOL, usdc, yes, no } };
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2));
  console.log("Saved " + OUT_FILE);
  console.log("Market ends at unix", out.endTs, "- wait until then, then run: node resolve.cjs " + OUT_FILE + "");
}
main().catch((e) => { console.error("ERROR:", e); process.exit(1); });
