# Layanan pendanaan SOL burner (sol-faucet)

Layanan HTTP kecil yang berjalan di Codespace ini. Tugasnya satu: memberi
0,03 SOL devnet ke dompet burner baru supaya pengunjung bisa bayar biaya
transaksi beli. Faucet pm-AMM hanya memberi mUSDC (1.000 mUSDC), bukan SOL,
dan airdrop RPC publik sudah tidak bisa (410).

## Cara kerja

1. Halaman membuat dompet burner baru di browser pengunjung, lalu faucet
   pm-AMM memberi 1.000 mUSDC (jalur lama, tidak berubah).
2. Frontend (`frontend/burner.ts`, `ensureFunded`) memeriksa SOL burner.
   Kalau SOL < 0,01, frontend memanggil `POST /fund {address}` ke layanan
   ini. Ada juga tombol **Dapatkan SOL** di halaman untuk mencoba lagi.
3. Layanan mengirim 0,03 SOL dari dompet latihan ke alamat burner itu,
   lalu frontend menampilkan saldo baru dan tombol beli bisa dipakai.

## Batas aman (supaya tidak bisa dikuras)

- **Satu alamat hanya didanai sekali** — dicatat di `funded.json`
  (file runtime di Codespace, tidak masuk repo). Panggilan kedua untuk
  alamat yang sama hanya mengembalikan tanda terima lama, tanpa kirim SOL.
- **Jumlah kecil dan tetap: 0,03 SOL** per alamat.
- **Batas harian total 1 SOL** (maksimal ~33 burner baru per hari WIB).
- **Bukti mUSDC dulu:** alamat harus sudah memegang minimal 1 mUSDC
  (saldo token ATA-nya) — jadi alamat sembarangan yang belum pernah
  disentuh faucet pm-AMM tidak bisa minta SOL.
- **Tidak didanai ulang** bila alamat sudah punya >= 0,01 SOL.
- **Cadangan dompet latihan:** layanan berhenti mendanai bila saldo
  dompet latihan sesudah kirim akan di bawah 1 SOL.
- **Rate limit:** maksimal 10 permintaan per IP per 10 menit.
- Kunci dompet latihan **tidak ada di repo**; dibaca dari file di
  Codespace lewat `SOL_FUNDER_KEYFILE` (lihat `start.sh`).

## Menyalakan / menyalakan lagi

Di Codespace ini ("automatic fiesta"):

```bash
cd /workspaces/makefun-work/dropguard-upstream
./sol-faucet/start.sh
```

Lalu di panel **Ports** VS Code, pastikan port **8787** berstatus
**Public** (klik kanan > Port Visibility > Public). Alamat publiknya:

`https://automatic-fiesta-4jvx764wxgw53qxr-8787.app.github.dev`

Cek kesehatan: `curl https://<alamat-itu>/health`

## Kalau Codespace mati

Ya, pendanaan ikut mati: layanan ini hanya hidup selama Codespace
"automatic fiesta" hidup dan port 8787 diteruskan. Halaman tetap bisa
dibuka, dompet burner yang **sudah** didanai tetap bisa beli, tapi burner
baru tidak otomatis dapat SOL sampai layanan dinyalakan lagi dengan
perintah di atas (dan port 8787 dijadikan Public lagi). Keeper pasar
tidak bergantung pada layanan ini; pasar tetap dibuat keeper seperti biasa.
