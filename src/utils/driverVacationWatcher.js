const GuildSettings = require('../models/guildsetting');
const LeaveHistory = require('../models/leaveHistory');
const Users = require('../models/Users');
const { EmbedBuilder } = require('discord.js');
const { invalidateWebSessionCache } = require('./webCache');

module.exports = async function startCouponWatcher(client) {
	console.log('🔄 Member Vacation Watcher started...');

	setInterval(async () => {
		try {
			const now = new Date();

			// Cari event yang sudah berakhir
			const data = await LeaveHistory.find({
				endDate: { $lte: now },
				status: 'active',
			});

			if (!data.length) return;

			for (const ev of data) {
				const durationDays = ev.endDate
					? Math.ceil(
							(ev.endDate - ev.startDate) / (1000 * 60 * 60 * 24),
						)
					: 'N/A';

				await LeaveHistory.updateOne(
					{ _id: ev._id },
					{
						status: 'deactivated',
						closedAt: new Date(),
						durationDays: durationDays,
					},
				);

				const updatedUser = await Users.findOneAndUpdate(
					{ discordId: ev.userId },
					{ $set: { isOnLeave: false } },
					{ new: true },
				);
				await invalidateWebSessionCache(updatedUser?._id, ev.userId);

				const messageEmbed = new EmbedBuilder()
					.setTitle(`🔔 Pemberitahuan Cuti telah berakhir`)
					.setDescription(
						`Cuti Anda untuk periode ${ev.startDate.toLocaleDateString('id-ID')} hingga ${ev.endDate.toLocaleDateString('id-ID')} telah berakhir. Kami harap Anda kembali dengan semangat baru! \n\n Apabila Anda memiliki pertanyaan atau membutuhkan bantuan, jangan ragu untuk menghubungi tim HR Nismara Transport.`,
					)
					.setColor('Red')
					.addFields({
						name: '📊 Detail Cuti',
						value:
							`• **Periode Cuti**: ${ev.startDate.toLocaleDateString('id-ID')} - ${ev.endDate.toLocaleDateString('id-ID')}\n` +
							`• **Durasi**: ${durationDays} hari\n` +
							`• **Alasan**: ${ev.reason}`,
					})
					.setTimestamp();

				if (ev.userId) {
					try {
						await client.users.send(ev.userId, {
							embeds: [messageEmbed],
						});
					} catch (err) {
						if (
							err.code === 50007 ||
							err.code === 50278 ||
							err.code === 50001
						) {
							console.warn(
								`⚠️ Tidak dapat mengirim DM cuti ke user ${ev.userId} (DM ditutup/tidak ada mutual guild)`,
							);
						} else {
							console.error(
								`❌ Gagal mengirim DM ke user ${ev.userId}:`,
								err,
							);
						}
					}
				}

				console.log(
					`✅ Cuti untuk user ${ev.userId} telah berakhir & status diperbarui`,
				);
			}
		} catch (err) {
			console.error('❌ Event watcher error:', err);
		}
	}, 60_000); // cek tiap 1 menit
};
