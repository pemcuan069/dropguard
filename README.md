# DropGuard

DropGuard adalah pasar prediksi di Solana devnet. Pertanyaannya sederhana: "Will SOL be above $X in 1 hour?", dengan X = harga CoinGecko SOL/USD saat pasar dibuat.

Coba langsung: https://pemcuan069.github.io/dropguard/ — devnet saja, bukan mainnet.

## Kenapa pm-AMM

pm-AMM adalah inti produk DropGuard, bukan tambahan. Pasar prediksi butuh harga yang selalu tersedia tanpa menunggu lawan dagang, dan pm-AMM menyediakannya lewat kolam likuiditas USDC: selama pasar aktif, siapa pun bisa langsung membeli YA atau TIDAK pada harga yang dihitung dari kolam.

Program pm-AMM (Anchor) berjalan di Solana devnet, program ID `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`.

Batasannya, jujur saja:
- Resolusi masih manual oleh pembuat pasar (belum ada oracle): hasil pasar ditentukan oleh pembuat pasar dari harga akhir CoinGecko, bukan oleh oracle on-chain.
- Belum ada audit pihak ketiga.

## Video demo

[video/demo.mp4](video/demo.mp4) — durasi 2 menit 25 detik, tanpa suara. Demo memakai pasar 197869007042231 dengan target $73.

## Cara memakai

Cara utama adalah dompet burner:
1. Buka halaman — dompet burner dibuat otomatis di browser.
2. Dompet mendapat 1.000 mUSDC.
3. Langsung klik Beli YA / Beli TIDAK. Tidak perlu instal dompet dan tidak perlu Phantom.

Pilihan kedua: sambungkan wallet Phantom yang sudah di-set ke devnet.

Jujur saja: dompet burner butuh sedikit SOL devnet untuk biaya transaksi. Faucet pm-AMM memberi mUSDC, tapi tidak memberi SOL.

Aturan sekarang:

- X = harga CoinGecko SOL/USD saat pasar dibuat (harga awal pasar).
- YA menang bila harga akhir CoinGecko SOL/USD di atas X saat pasar berakhir (1 jam setelah dibuat).
- TIDAK menang bila harga akhir X atau kurang.
- Harga hanya dari CoinGecko, gratis, tanpa API key. Binance tidak dipakai sebagai sumber harga.
- Hanya devnet. Uang yang dipakai hanya uang palsu devnet (mUSDC dan SOL devnet). Tidak ada nilai nyata. Jangan kirim uang asli dan jangan pakai di mainnet.
- Fee 2% per jual beli: setengah untuk protokol, setengah untuk pembuat pasar.
- Pasar aktif dijaga otomatis oleh `keeper.cjs` di dropguard-practice: cek tiap 5 menit, berhenti sendiri 9 Des 2026 04:00 WIB.

## Cara menjalankan frontend

Di Codespace ini saja:

```bash
cd dropguard/frontend
npm install
npm run dev
```

Lalu buka http://localhost:3000 di browser. Frontend memakai file `frontend/market.json` untuk pasar terakhir yang ditampilkan. Untuk membeli, ikuti [Cara memakai](#cara-memakai) di atas.

## Pendanaan SOL dompet burner

Dompet burner baru di browser pengunjung mendapat 1.000 mUSDC dari faucet
pm-AMM, tapi faucet itu tidak memberi SOL, jadi pengunjung tidak bisa bayar
biaya transaksi. Layanan kecil `sol-faucet/` di Codespace ini memberi
0,03 SOL devnet ke burner baru, otomatis saat halaman membuat dompet
(tombol **Dapatkan SOL** di halaman bisa dipakai untuk mencoba lagi).

Batas aman: satu alamat hanya didanai sekali, jumlah tetap 0,03 SOL,
batas harian total 1 SOL, alamat harus sudah memegang mUSDC dari faucet
pm-AMM, dan layanan berhenti bila cadangan dompet latihan menipis.
Detail dan cara menyalakan lagi ada di `sol-faucet/README.md`. Kalau
Codespace mati, pendanaan ikut mati sampai layanan dinyalakan lagi
(`./sol-faucet/start.sh` lalu port 8787 dijadikan Public).

## Cara menjalankan skrip pasar

Di Codespace ini saja:

```bash
cd dropguard
npm install
node scripts/auto-market.cjs
```

Skrip itu membuat satu pasar baru (durasi 1 jam) dengan X = harga CoinGecko SOL/USD saat dibuat, lalu membeli YA dan TIDAK masing-masing 5 mUSDC sebagai likuiditas awal, dan menyimpan hasilnya ke `market-current.json`.

Skrip lain:

- `node scripts/run.cjs` - sama seperti `auto-market.cjs` (membuat pasar dengan aturan sekarang).
- `node scripts/create-market.cjs` - membuat pasar pertama (aturan lama $74; untuk pasar baru pakai `auto-market.cjs`).
- `node scripts/resolve.cjs <file-pasar> [file-hasil]` - menutup pasar setelah berakhir: membaca harga akhir CoinGecko, menentukan sisi menang (YA bila di atas X, TIDAK bila X atau kurang), lalu klaim. Contoh: `node resolve.cjs market-current.json result-current.json`.
- `node scripts/balance.cjs` - cek saldo SOL devnet dan mUSDC.

Jangan menjalankan skrip dengan uang asli. Semua skrip di sini hanya untuk devnet.

## Riwayat latihan (1 Desember 2026)

Pasar-pasar di bawah ini sudah ditutup dan memakai aturan lama saat dibuat. Aturan lama TIDAK berlaku lagi untuk pasar baru.

- Pasar hari 1, nomor 2664424323133888: pertanyaan "Will SOL drop more than 20% in the next 1 hour?". Harga awal 72,36 USD, harga akhir 72,13 USD. Turunnya hanya 0,32%, jauh di bawah ambang 20%. Sisi menang: TIDAK. Posisi TIDAK 10,086812 mUSDC ditebus. Catatan: harga pasar ini masih dari Binance; setelah itu sumber harga pindah ke CoinGecko.
- Pasar otomatis, nomor 178329294738080: dibuat oleh `auto-market.cjs` dengan harga awal 73,69 USD dari CoinGecko, pertanyaan lama "Will SOL drop more than 20% in the next 1 hour?". Harga akhir 73,6369874111309 USD, turun 0,0719%. Sisi menang: TIDAK. Posisi TIDAK 10,086812 mUSDC ditebus; posisi YA 9,512091 mUSDC hangus.
- Pasar pertama, nomor 161406429807893: hasilnya tersimpan di `market-dropguard-1.json` (durasi 1 jam, likuiditas awal 50 mUSDC, beli YA 5 mUSDC dan beli TIDAK 5 mUSDC).
- Pasar nomor 195795316050939: pertanyaan "Will SOL be above $74 in 1 hour?" (target tetap 74 USD, aturan lama untuk pasar ini). Harga awal CoinGecko 73,46 USD (1 Des 2026 pukul 12:20:30 WIB), berakhir 1 Des 2026 pukul 13:20:30 WIB. Likuiditas 50 mUSDC; beli YA 5 mUSDC dan beli TIDAK 5 mUSDC. Data pasar ini yang ditampilkan frontend di `frontend/market.json`.

## Batasan, jujur saja

- Resolver manual. Penutupan pasar dilakukan dengan menjalankan `resolve.cjs` oleh manusia, bukan oleh oracle otomatis.
- Belum ada oracle. Harga diambil dari CoinGecko. Tidak ada oracle on-chain.
- Belum ada dispute. Tidak ada cara untuk membantah hasil penutupan di dalam program ini.
- Belum diaudit. Kode ini untuk latihan dan hackathon, bukan untuk uang asli.
- Harga CoinGecko gratis kadang dibatasi (HTTP 429). Skrip sudah punya retry, tapi tetap bisa gagal kalau CoinGecko sedang membatasi.
- Hanya devnet. Jangan pakai di mainnet.

## Keamanan file

- Folder ini TIDAK berisi file wallet (`devnet-wallet.json`), TIDAK berisi `.env`, dan TIDAK berisi kunci apa pun.

- Kalau skrip dijalankan, skrip akan memakai atau membuat file `devnet-wallet.json` baru di folder kerja saat itu. File itu hanya untuk devnet, jangan dibagikan, jangan di-commit.
- File `.gitignore` di folder ini sudah berisi `devnet-wallet.json`, `node_modules/`, `*.log`, serta file hasil pasar (`market-current.json`, `market-74.json`, `market-auto.json`, `result-*.json`) karena file hasil itu bisa berisi alamat wallet devnet yang dibuat skrip.
- Jangan pakai wallet trading lama untuk latihan ini.

## Struktur folder

- `README.md` - penjelasan ini.
- `package.json` - dependensi skrip (pm-AMM, Solana, Anchor).
- `market-dropguard-1.json` - hasil pasar pertama (nomor pasar dan data pasar; tanpa alamat wallet).
- `frontend/` - frontend Vite: `index.html`, `app.js`, `buffer-shim.js`, `market.json`, `vite.config.js`, `package.json`.
- `frontend/market.json` - data pasar terakhir yang ditampilkan frontend (target 74 USD untuk pasar lama itu; pasar baru memakai X = harga awal).
- `scripts/balance.cjs` - cek saldo dan mUSDC.
- `scripts/create-market.cjs` - buat pasar pertama (aturan lama $74).
- `scripts/auto-market.cjs` - buat pasar otomatis (aturan sekarang, hasil ke `market-current.json`).
- `scripts/run.cjs` - buat pasar (aturan sekarang, hasil ke `market-current.json`).
- `scripts/resolve-auto.cjs` - tutup pasar otomatis (aturan lama, hanya untuk pasar lama).
- `scripts/resolve.cjs` - tutup pasar dan klaim (YA bila harga akhir di atas X, TIDAK bila X atau kurang).
- `docs/` - catatan lanjutan (saat ini kosong).
