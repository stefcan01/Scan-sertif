# CertiScan Drive

Aplikasi web **mobile-first (PWA)** untuk scan sertifikat langsung ke **Google Shared Drive** dengan login **akun Google masing-masing pengguna**, format penamaan otomatis (contoh default: `2026_acls perki_peserta`), serta output **JPG dan PDF** sekaligus.

## Fitur Utama

- **Per-User Google Login (OAuth 2.0)**: Setiap anggota login menggunakan akun Google sendiri dan mengupload langsung memakai hak akses Shared Drive masing-masing (tanpa perlu server backend).
- **Support Penuh Google Shared Drives**: Bisa browse *Shared Drives*, *Dibagikan ke Saya*, *Drive Saya*, buat folder baru, atau tempel langsung link/ID folder.
- **Format Nama Fleksibel**: Default `{tahun}_{kegiatan}_{peran}` → contoh `2026_acls perki_peserta` (huruf kecil otomatis atau sesuai ketikan), plus pilihan subfolder otomatis (`2026/`, `2026/peserta/`, dll).
- **Output JPG + PDF Sekaligus**: Bisa pilih `JPG + PDF`, `PDF Saja`, atau `JPG Saja`. Scan banyak halaman otomatis digabung menjadi 1 PDF (`_1.jpg`, `_2.jpg`, + 1 file `.pdf`).
- **Studio Scanner**: Kamera HP (`capture="environment"`), Kamera Live WebRTC (saat HTTPS), Crop bebas / A4, Putar Kiri/Kanan, dan filter **Magic Scan** (auto-contrast + sharpen), Dokumen Cerah, Abu-abu, dan Hitam Putih.
- **✨ Auto-Isi AI (Opsional)**: Gunakan Gemini API Key gratis untuk membaca foto sertifikat secara otomatis dan mengisi Tahun, Tanggal, Nama Kegiatan, Peran, serta Nama Pemilik.
- **Riwayat Upload & Export CSV**: Catat semua hasil upload beserta link Google Drive-nya di browser, lengkap dengan tombol Export CSV (bisa dibuka di Excel).

---

## 1. Setup Google Cloud OAuth Client ID (Sekali Saja)

Agar setiap orang bisa klik **Login Google** dan mengakses Shared Drive:

1. Buka [Google Cloud Console](https://console.cloud.google.com/) → buat project baru (misal `CertiScan-Drive`).
2. Masuk ke **APIs & Services → Library** → cari dan klik **Enable** pada **Google Drive API**.
3. Masuk ke **APIs & Services → OAuth consent screen**:
   - **Jika satu organisasi/kampus/RS (Google Workspace)**: pilih **Internal** → langsung aktif untuk seluruh anggota domain tanpa verifikasi Google.
   - **Jika pakai akun `@gmail.com` biasa**: pilih **External**, isi App name & email, lalu di tab **Audience / Test users** tambahkan semua email `@gmail.com` anggota yang akan memakai aplikasi (maks. 100 user di mode Testing).
4. Masuk ke **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**
   - **Authorized JavaScript origins**: masukkan URL tempat web dibuka, misalnya:
     - `https://certiscan-tim.vercel.app` *(saat sudah deploy HTTPS)*
     - `https://scan.test` *(jika pakai Laragon Auto-SSL)*
     - `http://localhost:8080` atau `https://localhost:8443` *(jika testing lokal)*
5. Salin **Client ID** (`xxxx.apps.googleusercontent.com`), lalu:
   - Bisa ditempel langsung di tombol **⚙️ Pengaturan** pada web, **ATAU**
   - Tulis di file `config.js` (`googleClientId: "..."`) sebelum deploy agar seluruh tim tinggal buka web dan langsung login.

---

## 2. Cara Menjalankan di HTTPS

### Opsi A — Deploy Gratis ke Vercel / Netlify / Cloudflare Pages *(Paling Disarankan untuk HP & Tim)*
Karena ini aplikasi statis murni tanpa build step, Anda bisa langsung deploy:
- **Vercel**: Upload/connect folder ini ke GitHub atau Vercel CLI → otomatis mendapat domain `https://nama-project.vercel.app` dengan SSL valid untuk kamera HP, PWA, dan Google Login.
- **Netlify / GitHub Pages**: Tinggal arahkan ke root folder ini (yang berisi `index.html`).

### Opsi B — Laragon Lokal (Windows)
1. Pastikan folder ini berada di `C:\laragon\www\SCAN`.
2. Klik kanan ikon Laragon → **Apache / Nginx → SSL → Enabled** (Auto-SSL).
3. Start All di Laragon lalu buka `https://scan.test` (atau `http://localhost/SCAN`).

### Opsi C — Node.js Dev Server Lokal
Jalankan di terminal dari folder proyek:
```bash
node scripts/dev-https.mjs
```
- Jika `openssl` terpasang, script otomatis membuat sertifikat lokal dan menjalankan `https://localhost:8443`.
- Jika `openssl` tidak ada, server berjalan di `http://localhost:8080` (tetap aman untuk Google OAuth & Kamera di browser laptop karena `localhost` termasuk *Secure Context*).

---

## 3. Struktur File

- `index.html` — Antarmuka utama & modal (Kamera Live, Shared Drive Browser, Pengaturan, Riwayat)
- `config.js` — Konfigurasi default tim (Client ID, folder default, preset format)
- `css/styles.css` — Styling responsif mobile-first + Dark Mode
- `js/app.js` — Controller utama aplikasi
- `js/auth.js` — Login per-user via Google Identity Services (GIS)
- `js/drive.js` — Google Drive API v3 client dengan `supportsAllDrives=true`
- `js/scanner.js` — Cropper.js, filter Magic Scan, kompresi JPEG, WebRTC camera, & generator PDF (jsPDF)
- `js/naming.js` — Formatter nama file (`2026_acls perki_peserta`) & subfolder
- `js/ai-ocr.js` — Integrasi opsional Gemini Vision API
- `js/storage.js` — Penyimpanan pengaturan & riwayat upload (plus Export CSV)
- `sw.js` & `manifest.json` — Dukungan PWA (bisa di-install ke Home Screen HP)
