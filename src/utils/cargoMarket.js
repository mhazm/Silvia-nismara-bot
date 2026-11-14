const cron = require('node-cron');
const Cargo = require('../models/cargo');
const CargoMarketHistory = require('../models/cargoMarketHistory');

module.exports = async function cargoMarketEvaluator(client) {
	cron.schedule(
		'0 */2 * * *',
		async () => {
			console.log(
				'🔄 [CRON] Memulai evaluasi Cargo & Coach Market (setiap 2 jam)...',
			);
			const startTime = Date.now();

			try {
				// Optimasi MongoDB Atlas: Gunakan projection (.select) & .lean() agar hemat bandwidth dan RAM
				const cargoes = await Cargo.find({
					in_game_id: { $ne: 'Passengers' },
				})
					.select(
						'_id in_game_id market_demand price_per_km price_per_km_with_market_change',
					)
					.lean();

				if (!cargoes.length) return;

				const now = new Date();
				const bulkUpdateOps = [];
				const historyDocs = [];

				for (const cargo of cargoes) {
					const oldDemand = Number(cargo.market_demand || 0);
					const basePrice = Number(cargo.price_per_km || 1.5);
					const oldPrice = Number(
						cargo.price_per_km_with_market_change || basePrice,
					);

					// --- LOGIKA FLUKTUASI BEBAS (FUEL MARKET STYLE) ---
					// 1. Volatilitas acak antara -10.0% hingga +10.0% per 2 jam
					const maxChange = 10;
					let change = Math.random() * (maxChange * 2) - maxChange;

					// 2. Soft Mean Reversion (Tarikan lembut agar tidak nyangkut di ekstrem atas/bawah)
					if (oldDemand > 75) {
						change -= 2.5;
					} else if (oldDemand > 45) {
						change -= 1.0;
					} else if (oldDemand < -35) {
						change += 2.5;
					} else if (oldDemand < -15) {
						change += 1.0;
					}

					let currentDemand = oldDemand + change;

					// Jaga batas -50% hingga +100%
					if (currentDemand > 100) currentDemand = 100;
					if (currentDemand < -50) currentDemand = -50;

					currentDemand = Math.round(currentDemand * 100) / 100;

					const newMarketPrice =
						Math.round(
							(basePrice + basePrice * (currentDemand / 100)) *
								100,
						) / 100;

					if (
						oldDemand !== currentDemand ||
						oldPrice !== newMarketPrice
					) {
						historyDocs.push({
							cargo_id: cargo._id,
							in_game_id: cargo.in_game_id,
							old_market_demand: oldDemand,
							new_market_demand: currentDemand,
							old_price: oldPrice,
							new_price: newMarketPrice,
							createdAt: now,
							updatedAt: now,
						});

						bulkUpdateOps.push({
							updateOne: {
								filter: { _id: cargo._id },
								update: {
									$set: {
										market_demand: currentDemand,
										price_per_km_with_market_change:
											newMarketPrice,
										job_count: 0,
										updatedAt: now,
									},
								},
							},
						});
					}
				}

				// Optimasi MongoDB Atlas: Kirim dalam 1x bulkWrite & 1x insertMany (bukan ribuan query berurutan)
				// Catatan: Penghapusan histori >3 hari sudah ditangani otomatis oleh native TTL Index MongoDB
				const dbTasks = [];
				if (bulkUpdateOps.length > 0) {
					dbTasks.push(
						Cargo.bulkWrite(bulkUpdateOps, { ordered: false }),
					);
				}
				if (historyDocs.length > 0) {
					dbTasks.push(
						CargoMarketHistory.collection.insertMany(historyDocs, {
							ordered: false,
						}),
					);
				}

				if (dbTasks.length > 0) {
					await Promise.all(dbTasks);
				}

				const elapsed = Date.now() - startTime;
				console.log(
					`✅ [CRON] Evaluasi Cargo & Coach Market selesai (${bulkUpdateOps.length} item diupdate dalam ${elapsed}ms).`,
				);
			} catch (error) {
				console.error(
					'❌ [CRON] Gagal mengevaluasi Cargo Market:',
					error,
				);
			}
		},
		{
			timezone: 'Asia/Jakarta',
		},
	);

	console.log(
		'⏳ [CRON] Module Evaluasi Cargo & Coach Market (2 Jam - Bulk Optimized) berhasil diaktifkan!',
	);
};
