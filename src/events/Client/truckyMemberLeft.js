const { EmbedBuilder } = require('discord.js');
const Event = require('../../structure/Event');
const DriverLink = require('../../models/driverlink');
const GuildSettings = require('../../models/guildsetting');

// Set untuk mencegah eksekusi ganda saat Trucky mengirim 'Member Kicked' & 'Member Left' berurutan
const processingTruckyIds = new Set();

module.exports = new Event({
	event: 'messageCreate',
	once: false,
	run: async (__client__, message) => {
		try {
			// =========================
			// VALIDASI AWAL
			// =========================
			if (!message.guild) return;
			if (!message.webhookId) return;
			if (!message.embeds?.length) return;

			const guildId = message.guild.id;

			const settings = await GuildSettings.findOne({ guildId });
			if (!settings?.memberWatcherChannel) return;
			if (message.channel.id !== settings.memberWatcherChannel) return;

			const embed = message.embeds[0];

			// =========================
			// VALIDASI EMBED TITLE
			// =========================
			if (!embed.title) return;
			const isMemberLeft = embed.title.includes('Member Left');
			const isMemberKicked = embed.title.includes('Member Kicked');
			if (!isMemberLeft && !isMemberKicked) return;
			if (!embed.url) return;

			// =========================
			// AMBIL TRUCKY ID DARI URL
			// =========================
			const urlMatch = embed.url.match(/\/user\/(\d+)/);
			if (!urlMatch) return;

			const truckyId = Number(urlMatch[1]);

			// Cegah eksekusi ganda jika Trucky mengirim 'Member Kicked' dan 'Member Left' bersamaan
			if (processingTruckyIds.has(truckyId)) {
				console.log(
					`⏳ Trucky ID ${truckyId} sedang/sudah diproses, mengabaikan webhook duplikat.`,
				);
				return;
			}
			processingTruckyIds.add(truckyId);
			setTimeout(() => processingTruckyIds.delete(truckyId), 10000);
			const actionType = isMemberKicked ? 'Kicked' : 'Left';
			console.log(`🚪 Trucky Member ${actionType} | ID: ${truckyId}`);

			// =========================
			// CARI DRIVER (BERDASARKAN ID)
			// =========================
			const driver = await DriverLink.findOne({ guildId, truckyId });

			if (!driver) {
				console.log(
					`⚠️ Driver Trucky ID ${truckyId} tidak ditemukan di DriverLink.`,
				);
				return;
			}

			const userId = driver.userId;

			// ============================================
			// EKSEKUSI ACCOUNT HOLD 90 HARI VIA WEB API
			// (Data ditahan & dibekukan 90 hari + email Resend; purge otomatis setelah 90 hari)
			// ============================================
			const webUrl =
				process.env.WEB_URL || 'https://transport.nismara.web.id';
			let holdDetails = null;

			try {
				const holdResponse = await fetch(
					`${webUrl}/api/manage/users/${userId}/hold`,
					{
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							Authorization: `Bearer ${process.env.NISMARA_SECRET_API}`,
						},
						body: JSON.stringify({
							reason: isMemberKicked
								? 'KICKED_TRUCKY'
								: 'LEFT_TRUCKY',
							kickFromTrucky: false,
						}),
					},
				);

				if (holdResponse.ok) {
					holdDetails = await holdResponse.json();
					console.log(
						`⏳ [HOLD 90D SUCCESS] User ${userId} (${driver.truckyName}) ditempatkan pada Hold 90 Hari:`,
						holdDetails,
					);
				} else {
					const errData = await holdResponse
						.json()
						.catch(() => ({}));
					console.error(
						`❌ [HOLD 90D FAILED] Status ${holdResponse.status}:`,
						errData,
					);
				}
			} catch (apiErr) {
				console.error('❌ Gagal menghubungi API Hold:', apiErr);
			}

			// =========================
			// REMOVE ROLE DISCORD
			// =========================
			let removedRoles = [];
			const member = await message.guild.members
				.fetch(userId)
				.catch(() => null);

			if (member) {
				const driverRoles = settings.roles?.driver || [];
				const magangRoles = settings.roles?.magang || [];

				const rolesToRemove = [...driverRoles, ...magangRoles].filter(
					(roleId) => member.roles.cache.has(roleId),
				);

				if (rolesToRemove.length) {
					await member.roles.remove(rolesToRemove);
					removedRoles = rolesToRemove;
				}
			}

			// Jika sudah ditempatkan dalam status Hold sebelumnya (mis. dipicu keluar Discord / webhook langsung),
			// hindari spam embed notifikasi ganda ke channel manajer.
			if (holdDetails?.alreadyOnHold) {
				console.log(
					`ℹ️ User ${userId} sudah dalam status Hold 90 Hari, melewati notifikasi duplikat.`,
				);
				return;
			}

			// =========================
			// NOTIFIKASI KE MANAJEMEN
			// =========================
			const logChannelId =
				settings?.channelLog || settings?.memberWatcherChannel;
			if (!logChannelId) return;

			const notifyChannel =
				(await message.guild.channels
					.fetch(logChannelId)
					.catch(() => null)) ||
				message.guild.channels.cache.get(logChannelId);
			if (!notifyChannel) return;

			const managerRoles = settings.roles?.manager || [];
			const mentions = managerRoles.map((id) => `<@&${id}>`).join(' ');

			const deadlineText = holdDetails?.purgeScheduledAt
				? new Date(holdDetails.purgeScheduledAt).toLocaleString(
						'id-ID',
						{
							timeZone: 'Asia/Jakarta',
							day: '2-digit',
							month: 'long',
							year: 'numeric',
						},
					) + ' WIB'
				: '90 hari dari sekarang';

			const notifyEmbed = new EmbedBuilder()
				.setTitle(
					`⏳ Driver ${actionType === 'Kicked' ? 'Dikeluarkan (Kicked)' : 'Keluar (Left)'} dari Trucky — Hold 90 Hari`,
				)
				.setColor(actionType === 'Kicked' ? 'DarkOrange' : 'Orange')
				.setDescription(
					`Driver terdeteksi **${actionType === 'Kicked' ? 'dikeluarkan' : 'keluar'} dari Trucky Company**.\n` +
						(holdDetails?.success
							? `⏳ **Retensi Data 90 Hari Aktif:** Seluruh data akun (NC, XP, armada, garasi) dibekukan aman hingga **${deadlineText}** sebelum dihapus permanen otomatis.`
							: '⚠️ **Catatan:** Role Discord dicabut. Verifikasi status Hold data web secara manual jika API tidak merespons.'),
				)
				.addFields(
					{
						name: '🚛 Trucky Name',
						value: driver.truckyName || '-',
						inline: true,
					},
					{
						name: '🆔 Trucky ID',
						value: String(driver.truckyId),
						inline: true,
					},
					{
						name: '👤 Discord User',
						value: `<@${userId}>`,
						inline: true,
					},
					{
						name: '⏳ Status Retensi & Email',
						value: holdDetails?.success
							? `• **Hold 90 Hari:** Aktif (Purge otomatis: ${deadlineText})\n• **Email Pemberitahuan:** ${holdDetails.emailSent ? '✅ Terkirim (Resend)' : `⚠️ Tidak terkirim (${holdDetails.emailError || 'tidak ada email'})`}`
							: 'Gagal / Perlu cek manual',
						inline: false,
					},
					{
						name: '🧹 Role Dicabut',
						value:
							removedRoles.length > 0
								? removedRoles
										.map((id) => `<@&${id}>`)
										.join(', ')
								: 'Tidak ada role driver aktif',
						inline: false,
					},
				)
				.setTimestamp();

			await notifyChannel.send({
				content: mentions,
				embeds: [notifyEmbed],
			});
		} catch (err) {
			console.error('❌ truckyMemberLeft watcher error:', err);
		}
	},
}).toJSON();
