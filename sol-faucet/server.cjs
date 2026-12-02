// Layanan pendanaan SOL devnet untuk dompet burner DropGuard.
// Satu alamat burner hanya didanai sekali (0,03 SOL), hanya bila alamat itu
// sudah memegang mUSDC dari faucet pm-AMM (bukti dompet burner baru yang sah)
// dan SOL-nya masih di bawah 0,01. Ada batas harian total 1 SOL.
// Kunci dompet latihan TIDAK ada di repo ini; dibaca dari file di Codespace
// lewat env SOL_FUNDER_KEYFILE. Jalankan lewat sol-faucet/start.sh.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } = require('@solana/web3.js');
const { getAssociatedTokenAddress } = require('@solana/spl-token');
const PORT = Number(process.env.PORT || 8787);
const AMOUNT_SOL = 0.03;
const AMOUNT_LAMPORTS = Math.round(AMOUNT_SOL * LAMPORTS_PER_SOL);
const DAILY_CAP_SOL = 1.0;
const MAX_SOL_ALREADY = 0.01;
const MIN_USDC_PROOF = 1; // mUSDC, 6 desimal
const MIN_FUNDER_RESERVE_SOL = 1;
const USDC_MINT = new PublicKey('3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ');
const RPCS = [
  'https://api.devnet.solana.com',
  'https://devnet.rpcpool.com/',
  'https://rpc.ankr.com/solana_devnet',
  'https://solana-devnet.rpc.allthatnode.com',
];
const KEYFILE = process.env.SOL_FUNDER_KEYFILE || path.join(__dirname, '..', '..', 'dropguard-practice', 'devnet-wallet.json');
const STATE_FILE = path.join(__dirname, 'funded.json');
function todayWIB() { return new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); }
function loadState() { try { const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); if (s && typeof s === 'object' && s.funded) return s; } catch {} return { funded: {}, daily: {} }; }
function saveState(s) { fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n'); }
const state = loadState();
const funder = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(KEYFILE, 'utf8'))));
console.log('[sol-faucet] funder loaded, port', PORT, 'amount', AMOUNT_SOL, 'SOL, daily cap', DAILY_CAP_SOL, 'SOL');
const rate = new Map(); // ip -> [timestamps]
function rateLimited(ip) { const now = Date.now(); const arr = (rate.get(ip) || []).filter((t) => now - t < 10 * 60e3); arr.push(now); rate.set(ip, arr); return arr.length > 10; }
async function withRpc(fn) { let last; for (const url of RPCS) { try { return await fn(new Connection(url, 'confirmed')); } catch (e) { last = e; } } throw last || new Error('semua RPC gagal'); }
async function solBalance(pub) { return (await withRpc((c) => c.getBalance(pub))) / LAMPORTS_PER_SOL; }
async function usdcBalance(pub) { try { const ata = await getAssociatedTokenAddress(USDC_MINT, pub); const b = await withRpc((c) => c.getTokenAccountBalance(ata)); return Number(b.value.uiAmount || 0); } catch { return 0; } }
function send(res, code, obj) { const body = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }); res.end(body); }
function readBody(req) { return new Promise((resolve, reject) => { let d = ''; req.on('data', (c) => { d += c; if (d.length > 4096) reject(new Error('body terlalu besar')); }); req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { reject(new Error('JSON tidak valid')); } }); }); }
async function doFund(address) {
  let pub; try { pub = new PublicKey(address); } catch { const e = new Error('alamat tidak valid'); e.status = 400; e.code = 'bad_address'; throw e; }
  const key = pub.toBase58();
  if (state.funded[key]) return { ok: true, already: true, signature: state.funded[key].signature, amountSol: AMOUNT_SOL };
  const today = todayWIB();
  const usedToday = state.daily[today] || 0;
  if (usedToday + AMOUNT_SOL > DAILY_CAP_SOL + 1e-9) { const e = new Error('batas harian tercapai, coba besok'); e.status = 429; e.code = 'daily_cap'; throw e; }
  const [sol, usdc, funderSol] = await Promise.all([solBalance(pub), usdcBalance(pub), solBalance(funder.publicKey)]);
  if (sol >= MAX_SOL_ALREADY) { const e = new Error('dompet sudah punya cukup SOL'); e.status = 409; e.code = 'already_has_sol'; e.sol = sol; throw e; }
  if (usdc < MIN_USDC_PROOF) { const e = new Error('dompet belum menerima mUSDC dari faucet pm-AMM'); e.status = 403; e.code = 'needs_musdc_first'; e.usdc = usdc; throw e; }
  if (funderSol - AMOUNT_SOL < MIN_FUNDER_RESERVE_SOL) { const e = new Error('cadangan dompet latihan menipis'); e.status = 503; e.code = 'funder_low'; throw e; }
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: pub, lamports: AMOUNT_LAMPORTS }));
  const signature = await withRpc(async (c) => { tx.recentBlockhash = (await c.getLatestBlockhash()).blockhash; tx.feePayer = funder.publicKey; tx.sign(funder); return c.sendRawTransaction(tx.serialize()); });
  await withRpc((c) => c.confirmTransaction(signature, 'confirmed'));
  state.funded[key] = { signature, amountSol: AMOUNT_SOL, at: new Date().toISOString() };
  state.daily[today] = usedToday + AMOUNT_SOL;
  saveState(state);
  console.log('[sol-faucet] funded', key, '->', signature);
  return { ok: true, already: false, signature, amountSol: AMOUNT_SOL, funderBalanceSol: funderSol - AMOUNT_SOL };
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return send(res, 204, {});
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      const today = todayWIB();
      return send(res, 200, { ok: true, amountSol: AMOUNT_SOL, dailyCapSol: DAILY_CAP_SOL, dailyUsedSol: state.daily[today] || 0, fundedCount: Object.keys(state.funded).length });
    }
    if (req.method === 'GET' && url.pathname === '/fund') {
      const a = url.searchParams.get('address'); if (!a) return send(res, 400, { ok: false, code: 'bad_address' });
      const f = state.funded[a]; return send(res, 200, { ok: true, funded: !!f, signature: f ? f.signature : null, amountSol: AMOUNT_SOL });
    }
    if (req.method === 'POST' && url.pathname === '/fund') {
      if (rateLimited(ip)) return send(res, 429, { ok: false, code: 'rate_limited', error: 'terlalu banyak permintaan, coba lagi nanti' });
      const body = await readBody(req);
      const out = await doFund(body.address);
      return send(res, 200, out);
    }
    return send(res, 404, { ok: false, code: 'not_found' });
  } catch (e) { console.error('[sol-faucet] error', e.code || '', e.message); return send(res, e.status || 500, { ok: false, code: e.code || 'error', error: e.message, sol: e.sol, usdc: e.usdc }); }
});
server.listen(PORT, '0.0.0.0', () => console.log('[sol-faucet] listening on', PORT));
