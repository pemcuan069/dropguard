// DropGuard — halaman latihan, devnet saja.
// Baca data pasar dari devnet (RPC publik) + harga SOL/USD dari CoinGecko (publik, gratis).
// Beli hanya terjadi kalau pengguna menekan tombol Beli. Dompet burner menandatangani sendiri tanpa popup; Phantom tetap tersedia sebagai pilihan kedua.
// Dompet burner: kunci dibuat di browser dan disimpan di localStorage pengunjung (devnet saja). Jangan pernah memasukkan seed phrase.
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { priceFromReserves, i80f48ToNumber } from "@pm-amm/sdk/math";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import MARKET from "./market.json";
import { loadOrCreateBurner, ensureFunded, createBurnerClient, getBalances, exportBurner, resetBurner } from "./burner.ts";
import { quoteSwap, minOutput, marketState, fetchMarkets } from "./helpers/pm-amm-helpers.ts";
import MARKETS from "./markets.json";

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
  const v = Number(n);
  if (!Number.isFinite(v)) return "-";
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
// Mint YES/NO diturunkan dari market PDA di sini, bukan hanya saat
// connectWallet() (Phantom). Jalur burner tidak pernah memanggil
// connectWallet(), jadi sebelumnya yesMint/noMint tetap null dan
// loadPositions() selalu membaca saldo 0 (getAssociatedTokenAddressSync
// dengan mint null melempar, lalu ditangkap dan dikembalikan 0).
let yesMint = null;
let noMint = null;
try {
  yesMint = readClient.yesMint(MARKET_PDA);
  noMint = readClient.noMint(MARKET_PDA);
} catch (e) {
  console.warn("Gagal menurunkan mint YES/NO dari market PDA:", e);
}

let burnerKp = null;
let burnerClient = null;
let walletMode = "burner";
let priceHist = [];
async function refreshBurner() {
if (!burnerKp) return;
try {
const b = await getBalances(conn, burnerKp.publicKey);
const a = $("burnerAddr");
if (a) a.textContent = burnerKp.publicKey.toBase58();
const s = $("burnerBal");
if (s) s.textContent = b.sol.toFixed(4) + " SOL, " + b.usdc.toFixed(2) + " mUSDC";
const w = $("walletAddr");
if (w) w.textContent = "Burner: " + burnerKp.publicKey.toBase58();
} catch (e) {}
}
async function initBurner() {
try {
setStatus("Membuat dompet burner...");
burnerKp = loadOrCreateBurner();
const f = await ensureFunded(conn, burnerKp.publicKey);
burnerClient = createBurnerClient(conn, burnerKp);
tradeClient = burnerClient;
connectedPubkey = burnerKp.publicKey;
walletMode = "burner";
await refreshBurner();
const b = f.balances;
setStatus(f.fund && f.fund.funded ? "Dompet burner siap - didanai " + f.fund.usdc + " mUSDC + " + f.fund.sol + " SOL." : "Dompet burner siap - saldo " + b.sol.toFixed(4) + " SOL, " + b.usdc.toFixed(2) + " mUSDC.");
await refreshAll();
} catch (e) {
setStatus("Dompet burner gagal: " + (e && e.message ? e.message : e));
}
}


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

try {
const now = Math.floor(Date.now() / 1000);
const st = marketState(m, now);
const qy = quoteSwap(m, "usdcToYes", 5000000, now);
const qn = quoteSwap(m, "usdcToNo", 5000000, now);
const oy = $("obYes");
if (oy) oy.textContent = "YA 5 mUSDC -> " + fmt(qy.out / 1e6, 2) + " YES (rata-rata " + fmt(qy.avgPrice, 4) + ")";
const on = $("obNo");
if (on) on.textContent = "TIDAK 5 mUSDC -> " + fmt(qn.out / 1e6, 2) + " NO (rata-rata " + fmt(qn.avgPrice, 4) + ")";
const rv = $("reserves");
if (rv) rv.textContent = "Cadangan: YES " + fmt(st.x / 1e6, 2) + " - NO " + fmt(st.y / 1e6, 2) + " - peluang YA " + (st.price * 100).toFixed(1) + "%";
} catch (e) {}
}

// Tampilkan harga awal + target pasar AKTIF (market.json) di bagian
// Aturan harga v2, bukan angka yang di-hardcode di index.html.
function updateRulePrice() {
  const rulePrice = document.getElementById("ruleStartPrice");
  if (rulePrice && Number.isFinite(START_PRICE)) rulePrice.textContent = fmtUsd(START_PRICE);
  const ruleTarget = document.getElementById("ruleTargetPrice");
  if (ruleTarget && Number.isFinite(TARGET_PRICE)) ruleTarget.textContent = fmtUsd(TARGET_PRICE);
  const ruleTime = document.getElementById("ruleStartPriceTime");
  if (ruleTime && MARKET.startPriceTime) {
    const t = new Date(MARKET.startPriceTime);
    ruleTime.textContent = "(CoinGecko SOL/USD, " + t.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " WIB)";
  }
}

async function loadSol() {
  const r = await fetch(COINGECKO_URL);
  const j = await r.json();
  const price = Number(j?.solana?.usd);
  $("solPrice").textContent = fmtUsd(price);
  const aboveTarget = price > TARGET_PRICE;
  $("solChange").textContent = "Harga awal " + fmtUsd(START_PRICE) + " | saat ini " + (aboveTarget ? "di atas" : "di bawah atau sama dengan") + " target " + fmtUsd(TARGET_PRICE) + " | YA menang kalau di atas " + fmtUsd(TARGET_PRICE) + " saat berakhir";

priceHist.push(price);
if (priceHist.length > 60) priceHist.shift();
const tp = $("targetPrice");
if (tp) tp.textContent = fmtUsd(TARGET_PRICE);
const pd = $("priceDiff");
if (pd) pd.textContent = (price > TARGET_PRICE ? "Di atas target " : "Di bawah target ") + fmtUsd(Math.abs(price - TARGET_PRICE));
drawChart();

}


function drawChart() {
const c = $("priceChart");
if (!c || priceHist.length < 2) return;
const x = c.getContext("2d");
const w = c.width;
const h = c.height;
x.clearRect(0, 0, w, h);
const all = priceHist.concat([TARGET_PRICE]);
const lo = Math.min.apply(null, all);
const hi = Math.max.apply(null, all);
const span = (hi - lo) || 1;
const px = (i) => (i / (priceHist.length - 1)) * (w - 8) + 4;
const py = (v) => h - 4 - ((v - lo) / span) * (h - 8);
x.strokeStyle = "#999999";
x.beginPath();
x.moveTo(0, py(TARGET_PRICE));
x.lineTo(w, py(TARGET_PRICE));
x.stroke();
x.strokeStyle = "#2e7d32";
x.lineWidth = 2;
x.beginPath();
priceHist.forEach((v, i) => { if (i === 0) x.moveTo(px(i), py(v)); else x.lineTo(px(i), py(v)); });
x.stroke();
}

async function loadPositions() {
  if (!connectedPubkey) return;
  // Pengaman: bila mint belum terisi, turunkan lagi di sini supaya
  // posisi tidak diam-diam terbaca 0.
  if (!yesMint || !noMint) {
    try {
      yesMint = readClient.yesMint(MARKET_PDA);
      noMint = readClient.noMint(MARKET_PDA);
    } catch (e) {
      console.warn("Mint YES/NO belum tersedia, posisi tidak bisa dibaca:", e);
    }
  }
  if (!yesMint || !noMint) {
    $("positions").textContent = "Posisi wallet ini - mint YES/NO belum tersedia.";
    return;
  }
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
    setStatus("Mengirim transaksi beli " + (side === "yes" ? "YA" : "TIDAK") + " sebesar " + amount + " mUSDC" + (walletMode === "burner" ? " (dompet burner, tanpa popup)..." : "... setujui di Phantom."));
    let minOut = 1;
    try { const mq = await readClient.fetchMarket(MARKET_PDA); minOut = minOutput(quoteSwap(mq, direction, amountRaw)); } catch (e) {}
    const sig = await tradeClient.send.swap(MARKET_PDA, direction, amountRaw, minOut);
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

const bn = $("burnerNewBtn");
if (bn) bn.addEventListener("click", async () => { resetBurner(); burnerKp = null; await initBurner(); });
const bc = $("burnerCopyBtn");
if (bc) bc.addEventListener("click", async () => { if (burnerKp) { try { await navigator.clipboard.writeText(burnerKp.publicKey.toBase58()); setStatus("Alamat burner disalin."); } catch (e) { setStatus("Alamat burner: " + burnerKp.publicKey.toBase58()); } } });
const al = $("addLiqBtn");
if (al) al.addEventListener("click", addLiquidity);
initBurner();
loadLiveMarkets();


async function addLiquidity() {
if (!tradeClient) { setStatus("Dompet burner belum siap."); return; }
const amt = Number($("liqAmount").value);
if (!Number.isFinite(amt) || amt <= 0) { setStatus("Jumlah likuiditas tidak valid."); return; }
try {
setStatus("Menambah likuiditas " + amt + " mUSDC...");
const sig = await tradeClient.send.depositLiquidity(MARKET_PDA, amt);
setStatus("Likuiditas ditambah. Signature: " + sig);
await refreshAll();
} catch (e) { setStatus("Tambah likuiditas gagal: " + (e && e.message ? e.message : e)); }
}
async function loadLiveMarkets() {
const el = $("liveMarkets");
if (!el) return;
try {
const pdas = MARKETS.map((mk) => new PublicKey(mk.marketPda));
const list = await fetchMarkets(readClient, pdas);
el.innerHTML = "";
list.forEach((mm, i) => {
const mk = MARKETS[i];
const d = document.createElement("div");
d.className = "card";
if (!mm) { d.textContent = mk.question + " - data belum tersedia."; el.appendChild(d); return; }
const st = marketState(mm);
const live = st.expired ? "berakhir" : "live - sisa " + Math.floor(st.secondsLeft / 60) + " mnt";
// Entri tanpa target harga (mis. pasar day-1 yang pertanyaannya
// soal penurunan >20%, bukan target $) tidak punya targetPriceUsd
// maupun startPrice; fmtUsd(undefined) menghasilkan $NaN.
// Sembunyikan segmen target bila tidak ada angka yang valid.
const targetVal = Number(mk.targetPriceUsd ?? mk.targetPrice ?? mk.startPrice);
const targetText = Number.isFinite(targetVal) ? "Target " + fmtUsd(targetVal) + " - " : "";
d.innerHTML = "<b>" + mk.question + "</b><br/>" + targetText + "YA " + (st.price * 100).toFixed(1) + "% - NO " + ((1 - st.price) * 100).toFixed(1) + "%<br/><span class='muted'>" + live + " - marketId " + mk.marketId + "</span>";
el.appendChild(d);
});
} catch (e) { el.textContent = "Gagal memuat Live Markets: " + (e && e.message ? e.message : e) }
}

updateRulePrice();
refreshAll();
setInterval(() => { if (!document.hidden) refreshAll(); }, REFRESH_MS);
