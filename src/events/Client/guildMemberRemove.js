const { EmbedBuilder } = require('discord.js');
const Event = require('../../structure/Event');
const DriverLink = require('../../models/driverlink');
const Users = require('../../models/Users');
const GuildSettings = require('../../models/guildsetting');

module.exports = new Event({
	event: 'guildMemberRemove',
	once: false,
	/**
	 * @param {import('discord.js').GuildMember} member
	 */
	run: async (__client__, member) => {
		try {
			if (!member.guild) return;

			const guildId = member.guild.id;
			const userId = member.user.id;

			// ⚙️ Ambil settings guild
			const settings = await GuildSettings.findOne({ guildId });
			const logChannelId =
				settings?.channelLog || settings?.memberWatcherChannel;
			if (!logChannelId) return;

			// 🔍 Cek data di database (DriverLink & Users)
			const [driver, userData] = await Promise.all([
				DriverLink.findOne({ guildId, userId }),
				Users.findOne({ discordId: userId }),
			]);

			// Cek apakah user memiliki role Driver atau Magang di server
			const driverRoles = settings.roles?.driver || [];
			const magangRoles = settings.roles?.magang || [];

			const hasDriverRole =
				member.roles?.cache?.some((r) => driverRoles.includes(r.id)) ||
				Boolean(driver) ||
				Boolean(userData?.isDriver);

			const hasMagangRole =
				member.roles?.cache?.some((r) => magangRoles.includes(r.id)) ||
				userData?.truckyRole?.toLowerCase() === 'intern' ||
				userData?.truckyRole?.toLowerCase() === 'magang';

			// Jika bukan Driver dan bukan Anak Magang (hanya guest biasa yang pernah login web), abaikan
			if (!hasDriverRole && !hasMagangRole && !driver) {
				return;
			}

			// Tentukan status keanggotaan
			let statusLabel = 'Driver / Anggota';
			if (hasDriverRole && hasMagangRole) {
				statusLabel = 'Driver & Anak Magang (Intern)';
			} else if (hasDriverRole) {
				statusLabel = '🚛 Official Driver';
			} else if (hasMagangRole) {
				statusLabel = '🎓 Anak Magang (Intern)';
			}

			// Ambil channel log menggunakan fetch (fallback ke cache)
			const notifyChannel =
				(await member.guild.channels
					.fetch(logChannelId)
					.catch(() => null)) ||
				member.guild.channels.cache.get(logChannelId);

			if (!notifyChannel) {
				console.warn(
					`[guildMemberRemove] Channel log ID ${logChannelId} tidak ditemukan.`,
				);
				return;
			}

			const managerRoles = settings.roles?.manager || [];
			const roleMentions = managerRoles.length
				? managerRoles.map((id) => `<@&${id}>`).join(' ')
				: '';

			const truckyName =
				driver?.truckyName || userData?.name || member.user.username;
			const truckyId =
				driver?.truckyId || userData?.truckyId || 'Tidak Tercatat';

			// ==========================================================
			// AKTIFKAN ACCOUNT HOLD 90 HARI + AUTO-KICK TRUCKY + EMAIL
			// ==========================================================
			const webUrl =
				process.env.WEB_URL || 'https://transport.nismara.web.id';
			let holdResult = null;

			try {
				const holdRes = await fetch(
					`${webUrl}/api/manage/users/${userId}/hold`,
					{
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							Authorization: `Bearer ${process.env.NISMARA_SECRET_API}`,
						},
						body: JSON.stringify({
							reason: 'LEFT_DISCORD',
							kickFromTrucky: true,
						}),
					},
				);
				if (holdRes.ok) {
					holdResult = await holdRes.json();
					console.log(
						`⏳ [ACCOUNT HOLD 90D] User ${userId} (${truckyName}) ditempatkan pada Hold 90 Hari:`,
						holdResult,
					);
				} else {
					const errData = await holdRes.json().catch(() => ({}));
					console.error(
						`❌ [ACCOUNT HOLD FAILED] Status ${holdRes.status}:`,
						errData,
					);
				}
			} catch (apiErr) {
				console.error('❌ Gagal menghubungi API Account Hold:', apiErr);
			}

			const deadlineText = holdResult?.purgeScheduledAt
				? new Date(holdResult.purgeScheduledAt).toLocaleString(
						'id-ID',
						{
							timeZone: 'Asia/Jakarta',
							day: '2-digit',
							month: 'long',
							year: 'numeric',
						},
					) + ' WIB'
				: '90 hari dari sekarang';

			const truckyKickStatus = holdResult?.truckyKick?.skipped
				? 'Sudah diproses sebelumnya'
				: holdResult?.truckyKick?.success
					? '✅ Berhasil dikeluarkan otomatis via Trucky API'
					: `⚠️ Gagal / Perlu kick manual (${holdResult?.truckyKick?.message || 'cek log'})`;

			const emailStatus = holdResult?.alreadyOnHold
				? 'Sudah terkirim sebelumnya'
				: holdResult?.emailSent
					? '✅ Terkirim ke email user (Resend)'
					: `⚠️ Tidak terkirim (${holdResult?.emailError || 'tidak ada email'})`;

			// 📢 Embed notifikasi darurat / keselamatan untuk manajer
			const embed = new EmbedBuilder()
				.setTitle('🚨 SAFETY ALERT: Driver / Intern Meninggalkan Server!')
				.setColor('#FF0000') // Red alert
				.setThumbnail(
					member.user.displayAvatarURL({ dynamic: true, size: 256 }),
				)
				.setDescription(
					`⚠️ Anggota dengan status **${statusLabel}** terdeteksi **keluar / meninggalkan server Discord Nismara Transport**.\n\n` +
						`📌 **Tindakan Otomatis Sistem (Retensi 90 Hari):**\n` +
						`Sesuai SOP Nismara (wajib berada di Discord selama menjadi anggota), akun telah ditempatkan pada **Hold 90 Hari** (aset NC/Armada/Garasi dibekukan aman hingga **${deadlineText}** sebelum di-purge otomatis).`,
				)
				.addFields(
					{
						name: '👤 Akun Discord',
						value: `<@${userId}> (${member.user.tag || member.user.username})\n\`ID: ${userId}\``,
						inline: true,
					},
					{
						name: '🏷️ Status Keanggotaan',
						value: `**${statusLabel}**`,
						inline: true,
					},
					{
						name: '🚛 Data Trucky',
						value: `• **Nama:** ${truckyName}\n• **Trucky ID:** \`${truckyId}\``,
						inline: false,
					},
					{
						name: '⚙️ Status Otomatisasi',
						value:
							`• **Hold 90 Hari:** ${holdResult?.success ? `✅ Aktif (Purge: ${deadlineText})` : '❌ Gagal / Perlu cek manual'}\n` +
							`• **Auto-Kick Trucky:** ${truckyKickStatus}\n` +
							`• **Notifikasi Email:** ${emailStatus}`,
						inline: false,
					},
				)
				.setFooter({
					text: 'Sistem Keamanan & Monitoring Anggota Nismara',
				})
				.setTimestamp();

			if (userData) {
				embed.addFields({
					name: '📊 Profil Tambahan di Database',
					value: `• **Level / XP:** Level ${userData.level || 0} (${userData.xp || 0} XP)\n• **Status Cuti:** ${userData.isOnLeave ? 'Sedang Cuti' : 'Aktif'}`,
					inline: false,
				});
			}

			await notifyChannel.send({
				content: roleMentions
					? `⚠️ **Perhatian Manajemen:** ${roleMentions}`
					: undefined,
				embeds: [embed],
			});

			console.log(
				`🚨 [SAFETY ALERT] ${statusLabel} ${truckyName} (${userId}) keluar dari server Discord! Notifikasi telah dikirim ke channel ${notifyChannel.name || logChannelId}.`,
			);
		} catch (err) {
			console.error('❌ guildMemberRemove error:', err);
		}
	},
}).toJSON();