# Changelog

Semua perubahan penting pada proyek **Silvia (Nismara Transport Discord Bot & Backend Cron)** akan didokumentasikan dalam berkas ini.

Format berkas ini mengacu pada [Keep a Changelog](https://keepachangelog.com/id/1.0.0/) dan mematuhi [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.7.1] - 2026-12-08

### Fixed
- **Prioritas Pencatatan Nismara Companion atas Webhook Trucky (`jobHistory.js`, `onDetectStartJob.js`, `onJobCanceled.js`, `JobValidator.js`):**
  - Menambahkan field `tracker` serta kategori `'car'` pada skema `JobHistory` agar kompatibel dengan perjalanan Road Trip / Van dan identifikasi sumber tracker.
  - Menahan webhook mulai, selesai, dan batal dari Trucky apabila perjalanan driver sedang aktif ditangani oleh **Nismara Companion** (`tracker === 'Nismara'`), mencegah konflik `[JOB RECONNECT MERGED]`, pencatatan ganda, maupun penalti batal palsu saat driver memakai Nismara Companion dan Trucky secara bersamaan.

---

## [1.6.1] - 2026-12-07

### Changed
- **Transparansi Bonus Driving Score Special Contract & NC Boost (`RewardCalculator.js`, `DatabaseUpdater.js`, `jobHistory.js`, `onMessageCreate.js`, `generateManifest.js`, `evaluation.service.js`, `JobValidator.js`):**
  - Memisahkan perhitungan `nc.specialDrivingScore` dan `nc.eventDrivingScore` dari nilai dasar Special Contract dan Event Boost beserta metadata `drivingScoreBonusMeta`.
  - Mencatat riwayat pemasukan terpisah pada `currencyhistories` serta menampilkan baris rincian bonus Driving Score tersendiri di Embed Discord dan PDF Manifest.
- **Peringkat Kontributor Special Contract yang Adil (`DatabaseUpdater.js`):**
  - Mengubah akumulasi `Contract.contributors[].totalNC` dan `Contract.totalNCEarned` agar hanya menghitung NC murni dari Special Contract (`reward.special + reward.specialDrivingScore`), tanpa menyertakan bonus personal seperti Nismara+, Server Booster, Hardcore, Event Boost, maupun Personal Boost.

---

## [1.6.0] - 2026-12-07

### Added
- **Sinkronisasi Status Driver Web & Pengaman Account Hold 90 Hari (`/registerdriver`, `/unregisterdriver`):**
  - Menyelaraskan status `isDriver`, `truckyId`, `truckyRole`, dan `steamId` pada koleksi `users` website secara langsung saat staff menjalankan `/registerdriver` maupun `/unregisterdriver`.
  - Menambahkan peringatan otomatis pada `/registerdriver` apabila driver target masih berada dalam status **Hold 90 Hari** agar staff memulihkan data lamanya melalui panel Account Hold di dashboard web.

### Fixed
- **Auto-Merge Duplikat Pengiriman Trucky & Akurasi Pembatalan (`onDetectStartJob.js`, `onJobCanceled.js`, `jobHistory.js`):**
  - Menambahkan deteksi otomatis duplikat `jobId` dari Trucky saat driver terputus koneksi atau melanjutkan perjalanan jarak jauh lintas hari (tanpa batas 24 jam) berdasarkan kecocokan game, kota/perusahaan asal-tujuan, dan kargo/rute bus; nomor pengiriman baru otomatis disambungkan ke catatan lama (`previousJobIds`, `reconnectCount`) tanpa penalti 5 poin palsu.
  - Memperbaiki handler pembatalan `onJobCanceled.js` agar mencocokkan `jobId` yang benar-benar dibatalkan di dalam game sehingga pembatalan asli tetap diproses dan dikenai penalti secara adil.
- **Filter Guest Non-Driver saat Keluar Discord & Penyempurnaan Teks Notifikasi (`guildMemberRemove.js`, `truckyMemberLeft.js`):**
  - Mengabaikan pengguna tamu biasa (non-driver/non-magang) yang hanya pernah login web saat keluar dari server Discord, serta merapikan teks embed notifikasi Hold 90 Hari.

---

## [1.5.1] - 2026-12-06

### Added
- **Bonus Driving Score Grade A & Grade S untuk Special Contract:**
  - Menambahkan field konfigurasi opsional `enableDrivingScoreBonus`, `gradeABonusPercent` (default `10%`), dan `gradeSBonusPercent` (default `20%`) pada model `src/models/contract.js`.
  - Menghitung tambahan bonus NC berbasis **Driving Score** pada `RewardCalculator.js` (dengan syarat **100% Real Miles**), menyimpannya pada `JobHistory` (`DatabaseUpdater.js`), serta menampilkan rincian bonus dan aturan pada embed pengumuman/laporan Discord (`onMessageCreate.js`, `contractWatcher.js`).
- **Sinkronisasi `fuelUsedL` Tingkat Atas pada `JobHistory`:**
  - Menyimpan field `fuelUsedL` di level dokumen utama `jobhistories` untuk keselarasan penuh dengan Nismara Tracker.

---

## [1.5.0] - 2026-11-25

### Added
- **Sistem Bagi Hasil Pemilik Armada (Penyeimbang Sewa vs Beli Fleet):**
  - Menambahkan potongan bagi hasil dari pendapatan bersih setelah pajak (`afterTax`, tidak memotong bonus personal **Nismara+** / **Server Booster** dan tidak membatasi **Special Contract**): **`25%`** untuk kendaraan `Rental` dan **`20%`** untuk `Company`, tercatat pada `JobHistory` (`ncCost.rentShare`, `rentShareRate`), `CurrencyHistory`, Embed Discord (User & Manager Log), dan PDF Manifest.
- **Slash Command `/closechannel` (`src/commands/Admin/closechannel.js`):**
  - Memungkinkan staff (`manager` & `moderator`) tanpa hak `Administrator` server untuk menghapus channel khusus di dalam kategori whitelist (`1533843547781075124` & `1451964448355913758`), dilengkapi tombol konfirmasi **Ya / Tidak** (timeout 30 detik), opsi alasan, dan audit log otomatis ke `channelLog`.
- **Driving Score, Tiered NC Boost Events & Coach Special Contracts:**
  - Menambahkan kalkulasi otomatis **Driving Score** (`src/utils/drivingScore.js`), evaluasi event bertingkat Grade A/S dengan validasi *Real Miles* (`src/utils/ncEventHelper.js`), serta dukungan penuh **Special Contract divisi Coach** di `onDetectStartJob.js`, `RewardCalculator.js`, `DatabaseUpdater.js`, dan `/contractstatus`.
- **Web Session Cache Invalidation & Account Hold Sync:**
  - Menambahkan helper invalidasi cache Redis (`src/utils/webCache.js`), sinkronisasi `userCron.js`, serta penanganan status **Account Hold 90 Hari** pada event member keluar/purge.

### Changed
- **Laju Wear Armada Realistis (Paket D1):**
  - Memperbarui akumulasi `wear.unfix_*` di `ExpenseCalculator.js` agar selaras dengan kelipatan servis rutin: **Ban `80.000 km`**, **Rem `105.000 km`**, **Mesin `180.000 km`**, dan **Transmisi `240.000 km`** *(armada lama di-grandfather tanpa perhitungan mundur)*.
  - Menambahkan enum `'car'` dan menyelaraskan default biaya servis & replace D1 pada model `src/models/fleetStore.js`.

### Fixed
- **Fix Fuel DM `ReferenceError` (`ExpenseCalculator.js`):** Memperbaiki error `userGarage is not defined` saat mengirim DM laporan pemakaian BBM dari tangki garasi dengan menghitung `remainingGarageFuel` dari `beforeGarage`.
- **Trigger `need_maintenance` saat Wear 100%:** Menyelaraskan kondisi status `need_maintenance` di `ExpenseCalculator.js` agar aktif saat `odometer >= maintenance.<part>` **atau** `wear.unfix_<part> >= 100`.
- **Atomic Update `/addpoint`:** Menggunakan `$inc` atomik pada `src/commands/Admin/addpoint.js` sekaligus memperbaiki variabel `pointData` untuk notifikasi DM driver.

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
