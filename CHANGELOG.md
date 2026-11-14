# Changelog

Semua perubahan penting pada proyek **Silvia (Nismara Transport Discord Bot & Backend Cron)** akan didokumentasikan dalam berkas ini.

Format berkas ini mengacu pada [Keep a Changelog](https://keepachangelog.com/id/1.0.0/) dan mematuhi [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.4.0] - 2026-11-14

### Added
- **Integrasi ETS2 Coaches DLC (Divisi Bus & Penumpang):**
  - Menambahkan modul deteksi dan ekstraksi data job bus/coach (`src/utils/coachHelper.js`) untuk `bus_company_job` dan `bus_tourist_job` maupun kendaraan bertipe `bus`.
  - Melacak daftar pemberhentian halte (`stops`) beserta jumlah penumpang naik (`boarded`), turun (`alighted`), dan total penumpang (`totalPassengers`) pada setiap titik pemberhentian di `onDetectStartJob.js` dan `DatabaseUpdater.js`.
  - **Dynamic Ticket Market Cron (`src/utils/cargoMarket.js`):** Menambahkan fluktuasi harga tiket penumpang (`passengers` & `tourist_passengers`) dengan batas harga lantai/atap tersendiri dan riwayat harga pasar.
  - **Passenger Manifest PDF (`src/utils/generateManifest.js` & `src/utils/generateDeliveryOrder.js`):** Menghasilkan dokumen *Passenger Manifest* & *Trip Dispatch Order* khusus divisi Coach ketika job selesai maupun dimulai.
  - **Discord Job Embeds & Commands:** Memperbarui tampilan embed Discord (`onDetectStartJob.js`), `/myjob` (`src/commands/Jobs/myjob.js`), dan `/checkjob` (`src/commands/Admin/checkjob.js`) untuk menampilkan metrik penumpang (`Pax`) dan jumlah halte pemberhentian.
- **Manajemen Closed Beta Tester (`/addtestbeta`, `/removetestbeta`, `/testbetalist`):** Menambahkan command admin untuk mengelola status partisipasi beta (`test_participation`) beserta sinkronisasi role Discord otomatis.

### Changed
- **Kalkulasi Reward & Penalti Divisi Coach:** Menyesuaikan `RewardCalculator.js` dan `PenaltyAndXpCalculator.js` agar menghitung bonus serta tarif pasar berdasarkan kategori perjalanan penumpang.

---

## [1.3.3] - 2026-10-22

### Added
- **Integrasi HaulMP:** Dukungan penuh validasi job, kalkulasi reward/expense, dan pencatatan riwayat pekerjaan dari platform HaulMP.
