// DropGuard — halaman latihan, devnet saja.
// Baca data pasar dari devnet (RPC publik) + harga SOL/USD dari CoinGecko (publik, gratis).
// Beli hanya terjadi kalau pengguna menekan tombol Beli dan menyetujui di Phantom.
// Halaman ini TIDAK pernah meminta seed phrase dan TIDAK menyimpan private key.
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { priceFromReserves, i80f48ToNumber } from "@pm-amm/sdk/math";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import MARKET from "./market.json";

// Target X diambil dari market.json: targetPriceUsd, atau harga awal bila tidak ada.
const PROGRAM_ID = new PublicKey(MARKET.programId);
const USDC_MINT = new PublicKey(MARKET.usdcMint);
const MARKET_PDA = new PublicKey(MARKET.marketPda);
const START_PRICE = MARKET.startPrice; // harga awal CoinGecko saat pasar dibuat
// Aturan sekarang: YA menang bila harga akhir CoinGecko SOL/USD di atas X, TIDAK bila X atau kurang.
const TARGET_PRICE = MARKET.targetPriceUsd ?? MARKET.startPrice;
const RPC_URL = "https://api.devnet.solana.com";
const COINGECKO_URL = "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd";
const REFRESH_MS = 20000; // refresh tiap 20 dtk (>= 15 dtk, RPC devnet publik dibatasi)

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
function setStatus(msg) { statusEl.textContent = msg; }
function fmt(n, d = 4) {
  return Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtUsd(n) {
  return "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const conn = new Connection(RPC_URL, "confirmed");
// Wallet sekali pakai hanya untuk BACA (pola sama seperti skrip latihan yang
// memakai keypair sementara untuk fetchMarket). Bukan wallet latihan.
const readClient = PmAmmClient.fromProvider(
  new AnchorProvider(conn, (() => { const kp = Keypair.generate(); return { publicKey: kp.publicKey, signTransaction: async (tx) => { tx.partialSign(kp); return tx; }, signAllTransactions: async (txs) => { txs.forEach((tx) => tx.partialSign(kp)); return txs; } }; })(), { commitment: "confirmed" }),
  PROGRAM_ID,
  USDC_MINT
);

let tradeClient = null;
let connectedPubkey = null;
let yesMint = null;
let noMint = null;

async function loadMarket() {
  const m = await readClient.fetchMarket(MARKET_PDA);
  // Harga mengikuti skrip latihan buy.cjs: priceFromReserves(reserveYes, reserveNo, lZero).
  // (Dicek: rumus ini menghasilkan 0.3913626868021274, sama persis dengan
  // priceAfterBuys di market3.json.)
  const yes = priceFromReserves(
    i80f48ToNumber(m.reserveYes),
    i80f48ToNumber(m.reserveNo),
    i80f48ToNumber(m.lZero)
  );
  const no = 1 - yes;
  $("yesPrice").textContent = fmt(yes) + " mUSDC";
  $("yesPct").textContent = "≈ " + (yes * 100).toFixed(1) + "% (peluang menurut pasar)";
  $("noPrice").textContent = fmt(no) + " mUSDC";
  $("noPct").textContent = "≈ " + (no * 100).toFixed(1) + "% (peluang menurut pasar)";
  const endTs = Number(String(m.endTs));
  const endDate = new Date(endTs * 1000);
  $("endTime").textContent = endDate.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB";
  const remain = endTs - Math.floor(Date.now() / 1000);
  $("countdown").textContent =
    remain > 0 ? "sisa " + Math.floor(remain / 60) + " mnt " + (remain % 60) + " dtk" : "sudah berakhir";
  $("marketStatus").textContent = m.resolved
    ? "selesai — pemenang: " + (Number(m.winningSide) === 1 ? "YA" : "TIDAK")
    : "masih berjalan";
}

async function loadSol() {
  const r = await fetch(COINGECKO_URL);
  const j = await r.json();
  const price = Number(j?.solana?.usd);
  $("solPrice").textContent = fmtUsd(price);
  const aboveTarget = price > TARGET_PRICE;
  $("solChange").textContent = "Harga awal " + fmtUsd(START_PRICE) + " | saat ini " + (aboveTarget ? "di atas" : "di bawah atau sama dengan") + " target " + fmtUsd(TARGET_PRICE) + " | YA menang kalau di atas " + fmtUsd(TARGET_PRICE) + " saat berakhir";
}

async function loadPositions() {
  if (!connectedPubkey) return;
  const bal = async (mint) => {
    try {
      const b = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, connectedPubkey));
      return b.value.uiAmount ?? 0;
    } catch {
      return 0;
    }
  };
  const yes = await bal(yesMint);
  const no = await bal(noMint);
  const usdc = await bal(USDC_MINT);
  $("positions").textContent =
    "Posisi wallet ini — YES: " + fmt(yes, 6) + " · NO: " + fmt(no, 6) + " · mUSDC: " + fmt(usdc, 2);
}

async function connectWallet() {
  const sol = window.solana;
  if (!sol || !sol.isPhantom) {
    setStatus("Phantom tidak ditemukan di browser ini. Pasang ekstensi Phantom, lalu coba lagi.");
    return;
  }
  try {
    setStatus("Meminta sambungan ke Phantom… (cek pop-up Phantom)");
    const resp = await sol.connect();
    connectedPubkey = new PublicKey(resp.publicKey.toString());
    $("walletAddr").textContent = "Tersambung (devnet): " + connectedPubkey.toBase58();
    $("connectBtn").textContent = "Wallet tersambung";
    yesMint = readClient.yesMint(MARKET_PDA);
    noMint = readClient.noMint(MARKET_PDA);
    tradeClient = PmAmmClient.fromProvider(
      new AnchorProvider(conn, sol, { commitment: "confirmed" }),
      PROGRAM_ID,
      USDC_MINT
    );
    setStatus("Wallet tersambung. Memuat posisi…");
    await loadPositions();
    setStatus("Wallet tersambung.");
  } catch (e) {
    setStatus("Sambungan wallet dibatalkan / gagal: " + (e && e.message ? e.message : e));
  }
}

async function buy(side) {
  if (!connectedPubkey || !tradeClient) {
    setStatus("Sambungkan wallet dulu (tombol di atas).");
    return;
  }
  const amount = Number($("amount").value);
  if (!Number.isFinite(amount) || amount <= 0) {
    setStatus("Jumlah mUSDC tidak valid.");
    return;
  }
  const amountRaw = Math.round(amount * 1e6); // mUSDC 6 desimal, sama seperti buy.cjs (5 mUSDC = 5000000)
  const direction = side === "yes" ? "usdcToYes" : "usdcToNo";
  try {
    setStatus("Mengirim transaksi beli " + (side === "yes" ? "YA" : "TIDAK") + " sebesar " + amount + " mUSDC… setujui di Phantom.");
    const sig = await tradeClient.send.swap(MARKET_PDA, direction, amountRaw, 1);
    setStatus("Transaksi terkirim. Signature: " + sig + "\nMemuat ulang harga dan posisi…");
    await refreshAll();
  } catch (e) {
    setStatus("Pembelian gagal / dibatalkan: " + (e && e.message ? e.message : e));
  }
}

let refreshing = false;
async function refreshAll() {
  if (refreshing) return;
  refreshing = true;
  try {
    await loadMarket();
    await loadSol();
    if (connectedPubkey) await loadPositions();
    setStatus("Data diperbarui " + new Date().toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB. Refresh otomatis tiap 20 detik.");
  } catch (e) {
    setStatus("Gagal memuat data (mungkin RPC devnet membatasi — 429): " + (e && e.message ? e.message : e) + ". Coba lagi beberapa detik lagi.");
  } finally {
    refreshing = false;
  }
}

$("question").textContent = MARKET.question;
$("marketId").textContent = String(MARKET.marketId);
$("pda").textContent = MARKET_PDA.toBase58();
$("connectBtn").addEventListener("click", connectWallet);
$("buyYesBtn").addEventListener("click", () => buy("yes"));
$("buyNoBtn").addEventListener("click", () => buy("no"));
refreshAll();
setInterval(() => { if (!document.hidden) refreshAll(); }, REFRESH_MS);
