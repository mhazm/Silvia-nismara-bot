const { EmbedBuilder } = require('discord.js');
const LottoPeriod = require('../models/lottoPeriod');
const LottoTicket = require('../models/lottoTicket');
const Currency = require('../models/currency');
const CurrencyHistory = require('../models/currencyHistory');
const cron = require('node-cron');

const GUILD_ID = '863959415702028318';
const LOTTO_ROLE_ID = '1543502556443975813';

function generateWinningNumbers() {
	const numbers = new Set();
	while (numbers.size < 4) {
		const randomNum = Math.floor(Math.random() * 69) + 1;
		numbers.add(randomNum);
	}
	return Array.from(numbers).sort((a, b) => a - b);
}

async function drawLotto(client) {
	let lockedPeriodId = null;
	let distributionStarted = false;

	try {
		console.log('🎰 Memulai pengundian Nismara Lotto...');

		// Atomic state lock: OPEN -> DRAWING (mencegah double draw dari cron + startup recovery)
		const activePeriod = await LottoPeriod.findOneAndUpdate(
			{ status: 'OPEN' },
			{ $set: { status: 'DRAWING' } },
			{ new: true },
		);
		if (!activePeriod) {
			console.log('❌ Tidak ada Lotto Period yang aktif (OPEN) atau sedang diproses.');
			return null;
		}
		lockedPeriodId = activePeriod._id;

		// 1. Tentukan nomor pemenang
		const winningNumbers = generateWinningNumbers();
		const winningSet = new Set(winningNumbers);

		// 2. Kalkulasi hadiah
		const totalPrizePool =
			activePeriod.baseJackpot + activePeriod.accumulatedPrize;
		const tier1Pool = totalPrizePool * 0.6;
		const tier2Pool = totalPrizePool * 0.25;
		const tier3Pool = totalPrizePool * 0.15;

		// 3. Ambil semua tiket
		const tickets = await LottoTicket.find({ periodId: activePeriod._id });

		const winners = {
			tier1: [],
			tier2: [],
			tier3: [],
		};
		const losers = [];

		// 4. Periksa tiket
		for (const ticket of tickets) {
			let matches = 0;
			for (const num of ticket.numbers) {
				if (winningSet.has(num)) matches++;
			}

			if (matches === 4) winners.tier1.push(ticket);
			else if (matches === 3) winners.tier2.push(ticket);
			else if (matches === 2) winners.tier3.push(ticket);
			else losers.push(ticket);
		}

		// 5. Distribusi NC
		distributionStarted = true;
		let rolloverPrize = 0;

		const processTier = async (tierWinners, poolAmount, tierName) => {
			if (tierWinners.length === 0) {
				rolloverPrize += poolAmount;
				return 0;
			}

			const prizePerWinner = Math.floor(poolAmount / tierWinners.length);

			// Kelompokkan hadiah per user (jika 1 user menang beberapa tiket di tier yg sama)
			const userWinnings = {};
			for (const ticket of tierWinners) {
				userWinnings[ticket.discordId] =
					(userWinnings[ticket.discordId] || 0) + prizePerWinner;
			}

			for (const [discordId, amount] of Object.entries(userWinnings)) {
				await Currency.findOneAndUpdate(
					{ userId: discordId, guildId: GUILD_ID },
					{ $inc: { totalNC: amount } },
					{ upsert: true, new: true },
				);

				await CurrencyHistory.create({
					userId: discordId,
					guildId: GUILD_ID,
					amount: amount,
					managerId: client?.user?.id || '1450366734447149056',
					type: 'earn',
					reason: `Lotto Winner (${tierName}) - Period #${activePeriod.periodNumber}`,
				});
			}

			return prizePerWinner;
		};

		const t1Prize = await processTier(winners.tier1, tier1Pool, 'Tier 1');
		const t2Prize = await processTier(winners.tier2, tier2Pool, 'Tier 2');
		const t3Prize = await processTier(winners.tier3, tier3Pool, 'Tier 3');

		// 5b. Sinkronisasi status & prizeWon pada seluruh LottoTicket
		const ticketOps = [
			...winners.tier1.map((t) => ({
				updateOne: {
					filter: { _id: t._id },
					update: { $set: { status: 'WIN_TIER_1', prizeWon: t1Prize } },
				},
			})),
			...winners.tier2.map((t) => ({
				updateOne: {
					filter: { _id: t._id },
					update: { $set: { status: 'WIN_TIER_2', prizeWon: t2Prize } },
				},
			})),
			...winners.tier3.map((t) => ({
				updateOne: {
					filter: { _id: t._id },
					update: { $set: { status: 'WIN_TIER_3', prizeWon: t3Prize } },
				},
			})),
			...losers.map((t) => ({
				updateOne: {
					filter: { _id: t._id },
					update: { $set: { status: 'LOSE', prizeWon: 0 } },
				},
			})),
		];
		if (ticketOps.length > 0) {
			await LottoTicket.bulkWrite(ticketOps);
		}

		// 6. Update periode saat ini (DRAWN)
		await LottoPeriod.updateOne(
			{ _id: activePeriod._id },
			{
				$set: {
					status: 'DRAWN',
					winningNumbers,
					endDate: new Date(),
				},
			},
		);

		// 8. Buka periode baru dengan rollover
		await LottoPeriod.create({
			periodNumber: activePeriod.periodNumber + 1,
			status: 'OPEN',
			accumulatedPrize: rolloverPrize,
		});

		// Helper untuk memformat field pemenang dengan info jumlah tiket per user
		const formatWinnerTier = (
			tierWinners,
			prizePerTicket,
			tierNumber,
			matchCount,
		) => {
			if (!tierWinners || tierWinners.length === 0) {
				return {
					name: `${tierNumber === 1 ? '🥇' : tierNumber === 2 ? '🥈' : '🥉'} Tier ${tierNumber} (${matchCount} Cocok) - 0 Pemenang`,
					value: '*Tidak ada pemenang. Hadiah Rollover!*',
				};
			}

			const userTicketCounts = {};
			for (const t of tierWinners) {
				userTicketCounts[t.discordId] =
					(userTicketCounts[t.discordId] || 0) + 1;
			}

			const uniqueUsers = Object.keys(userTicketCounts).length;
			const ticketCount = tierWinners.length;
			const headerName =
				uniqueUsers === ticketCount
					? `${tierNumber === 1 ? '🥇' : tierNumber === 2 ? '🥈' : '🥉'} Tier ${tierNumber} (${matchCount} Cocok) - ${ticketCount} Pemenang`
					: `${tierNumber === 1 ? '🥇' : tierNumber === 2 ? '🥈' : '🥉'} Tier ${tierNumber} (${matchCount} Cocok) - ${ticketCount} Tiket Menang (${uniqueUsers} Pemenang)`;

			const winnerMentions = Object.entries(userTicketCounts)
				.map(([discordId, count]) =>
					count > 1
						? `<@${discordId}> (**${count}x Tiket** ➔ ${(prizePerTicket * count).toLocaleString()} N¢)`
						: `<@${discordId}>`,
				)
				.join(', ');

			return {
				name: headerName,
				value: `Hadiah per tiket: **${prizePerTicket.toLocaleString()} N¢**\n${winnerMentions}`,
			};
		};

		// 9. Generate Embed untuk pengumuman
		const embed = new EmbedBuilder()
			.setTitle(
				`🎰 Nismara Lotto Period #${activePeriod.periodNumber} - Hasil Undian`,
			)
			.setColor('#facc15') // yellow-400
			.setDescription(
				`**WINNING NUMBERS:**\n# \` ${winningNumbers.join(' - ')} \`\n\nTotal Prize Pool: **${totalPrizePool.toLocaleString()} N¢**\nRollover ke Periode Depan: **${rolloverPrize.toLocaleString()} N¢**`,
			)
			.addFields(
				formatWinnerTier(winners.tier1, t1Prize, 1, 4),
				formatWinnerTier(winners.tier2, t2Prize, 2, 3),
				formatWinnerTier(winners.tier3, t3Prize, 3, 2),
			)
			.setFooter({
				text: `Selamat kepada para pemenang! Periode #${activePeriod.periodNumber + 1} sudah dibuka.`,
			})
			.setTimestamp();

		console.log('✅ Pengundian Nismara Lotto selesai!');
		return embed;
	} catch (error) {
		console.error('❌ Terjadi kesalahan saat pengundian Lotto:', error);
		// Rollback state DRAWING -> OPEN hanya jika gagal sebelum distribusi NC dimulai
		if (lockedPeriodId && !distributionStarted) {
			try {
				await LottoPeriod.updateOne(
					{ _id: lockedPeriodId, status: 'DRAWING' },
					{ $set: { status: 'OPEN' } },
				);
			} catch (rollbackErr) {
				console.error('❌ Gagal rollback status LottoPeriod:', rollbackErr);
			}
		}
		return null;
	}
}

// Fungsi untuk mengecek dan memulihkan pengundian lotto yang terlewat (misal saat bot offline/restart)
async function checkMissedLottoDraw(client) {
	try {
		const activePeriod = await LottoPeriod.findOne({ status: 'OPEN' });
		if (!activePeriod) return;

		const now = new Date();
		const jakartaTime = new Date(
			now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }),
		);
		const dayOfWeek = jakartaTime.getDay(); // 0 = Minggu
		const hour = jakartaTime.getHours();

		const startDate = new Date(
			activePeriod.startDate || activePeriod.createdAt,
		);
		const diffDays =
			(now.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24);

		// Jika sudah hari Minggu >= 10:00 WIB dan durasi periode sudah >= 6 hari, atau hari lain tapi durasi >= 7 hari
		const isOverdueSunday = dayOfWeek === 0 && hour >= 10 && diffDays >= 6;
		const isOverduePastSunday = dayOfWeek !== 0 && diffDays >= 7;

		if (isOverdueSunday || isOverduePastSunday) {
			console.log(
				`⚠️ [LOTTO RECOVERY] Ditemukan Lotto Period #${activePeriod.periodNumber} yang belum diundi (Aktif sejak: ${startDate.toISOString()}). Menjalankan pengundian otomatis sekarang...`,
			);
			const resultEmbed = await drawLotto(client);

			if (resultEmbed && process.env.LOTTO_CHANNEL_ID) {
				const channel = await client.channels
					.fetch(process.env.LOTTO_CHANNEL_ID)
					.catch(() => null);
				if (channel) {
					await channel.send({ embeds: [resultEmbed] });
				}
			}
		}
	} catch (err) {
		console.error(
			'❌ [LOTTO RECOVERY] Gagal memeriksa missed lotto draw:',
			err,
		);
	}
}

// Fungsi untuk menjadwalkan Cron Job
function initLottoCron(client) {
	// 1. Cek pengundian yang terlewat saat bot baru menyala
	setTimeout(() => {
		checkMissedLottoDraw(client);
	}, 6000);

	// 2. "0 10 * * 0" -> Menit 0, Jam 10, Tiap Hari Minggu (0 = Minggu)
	cron.schedule(
		'0 10 * * 0',
		async () => {
			console.log(
				'⏳ [CRON] Memulai pengundian Lotto Mingguan (Minggu 10:00)...',
			);
			const resultEmbed = await drawLotto(client);

			if (resultEmbed && process.env.LOTTO_CHANNEL_ID) {
				const channel = await client.channels
					.fetch(process.env.LOTTO_CHANNEL_ID)
					.catch(() => null);
				if (channel) {
					await channel.send({ embeds: [resultEmbed] });
				}
			}
		},
		{
			timezone: 'Asia/Jakarta', // Pastikan zona waktu sesuai (WIB)
		},
	);
	console.log('🔄 Lotto Draw Watcher started (Every Sunday 10:00 WIB)...');
}

module.exports = { drawLotto, initLottoCron, checkMissedLottoDraw };
