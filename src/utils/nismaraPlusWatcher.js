const Users = require('../models/Users');
const { EmbedBuilder } = require('discord.js');

module.exports = async function startNismaraPlusWatcher(client) {
	console.log('🔄 Nismara+ Watcher started...');

	let isChecking = false;

	const checkNismaraPlus = async () => {
		if (isChecking) return;
		isChecking = true;

		try {
			const now = new Date();
			const threeDaysFromNow = new Date(
				now.getTime() + 3 * 24 * 60 * 60 * 1000,
			);

			// Catatan: Eksekusi expiry Nismara+ (status: false, pencabutan role Discord, Web Notification & DM)
			// ditangani terpusat oleh nismara-logistics/app/api/cron/users via userCron.js.
			// Watcher ini fokus hanya pada pengingat H-3 (notified3d).

			// 1. Reset notified3d jika user memperpanjang langganan (> 3 hari ke depan)
			await Users.updateMany(
				{
					'nismaraplus.status': true,
					'nismaraplus.expiredAt': {
						$ne: null,
						$gt: threeDaysFromNow,
					},
					'nismaraplus.notified3d': true,
				},
				{
					$set: { 'nismaraplus.notified3d': false },
				},
			);

			// 2. Check for 3-day reminders (atomic gate on notified3d)
			const expiringUsers = await Users.find({
				'nismaraplus.status': true,
				'nismaraplus.expiredAt': {
					$ne: null,
					$lte: threeDaysFromNow,
					$gt: now,
				},
				'nismaraplus.notified3d': { $ne: true },
			});

			for (const user of expiringUsers) {
				const lockRes = await Users.updateOne(
					{
						_id: user._id,
						'nismaraplus.status': true,
						'nismaraplus.notified3d': { $ne: true },
					},
					{ $set: { 'nismaraplus.notified3d': true } },
				);
				if (lockRes.modifiedCount === 0) continue;

				if (user.discordId) {
					try {
						const discordUser = await client.users.fetch(
							user.discordId,
						);
						if (discordUser) {
							const expiredTimestamp = user.nismaraplus.expiredAt
								? Math.floor(
										new Date(
											user.nismaraplus.expiredAt,
										).getTime() / 1000,
									)
								: Math.floor(Date.now() / 1000);

							const embed = new EmbedBuilder()
								.setTitle('⚠️ Pengingat Perpanjangan Nismara+')
								.setColor('Yellow')
								.setDescription(
									`Halo! Langganan **Nismara+** kamu akan berakhir dalam **3 Hari** (pada <t:${expiredTimestamp}:F>).\n\nSegera lakukan perpanjangan agar kamu tetap bisa menikmati fitur-fitur eksklusif Nismara+!`,
								)
								.setTimestamp();
							await discordUser.send({ embeds: [embed] });
						}
					} catch (err) {
						if (
							err.code === 50007 ||
							err.code === 50278 ||
							err.code === 50001 ||
							err.code === 10013
						) {
							console.warn(
								`⚠️ Tidak dapat mengirim DM pengingat 3 hari ke user ${user.discordId} (DM ditutup/tidak ada mutual guild/user tidak valid)`,
							);
						} else {
							console.error(
								`❌ Gagal mengirim DM pengingat 3 hari ke user ${user.discordId}:`,
								err,
							);
						}
					}
				}
				console.log(
					`✅ Sent 3-day Nismara+ reminder to user ${user.discordId}`,
				);
			}
		} catch (err) {
			console.error('❌ Nismara+ watcher error:', err);
		} finally {
			isChecking = false;
		}
	};

	checkNismaraPlus();
	setInterval(checkNismaraPlus, 60_000);
};
