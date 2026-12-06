const GuildSettings = require('../models/guildsetting');
const Contract = require('../models/contract');
const { EmbedBuilder } = require('discord.js');
const { getCoachFilterLabel } = require('./coachHelper');

module.exports = async function startContractWatcher(client) {
	console.log('🔄 Special Contract Watcher started...');

	setInterval(async () => {
		try {
			const now = new Date();

			// 1. Cari event yang sudah berakhir dan masih aktif
			const events = await Contract.find({
				endAt: { $lte: now },
				isActive: true,
			});

			if (events.length > 0) {
				for (const ev of events) {
					const guild = client.guilds.cache.get(ev.guildId);
					if (!guild) {
						ev.isActive = false;
						await ev.save();
						continue;
					}

					const settings = await GuildSettings.findOne({
						guildId: ev.guildId,
					});

					const gameId = ev.gameId;

					// 🎖️ Ambil Top 3 Contributor
					let topContributorsText = 'Belum ada kontribusi.';
					let participantCount = 0;

					if (ev.contributors && ev.contributors.length > 0) {
						participantCount = ev.contributors.length;

						const top3 = [...ev.contributors]
							.sort((a, b) => b.totalNC - a.totalNC)
							.slice(0, 3);

						topContributorsText = top3
							.map((c, index) => {
								const medal =
									index === 0
										? '🥇'
										: index === 1
											? '🥈'
											: index === 2
												? '🥉'
												: '•';

								return `${medal} <@${c.driverId}> — ${c.jobs} job | ${c.totalNC.toLocaleString()} N¢`;
							})
							.join('\n');
					}

					if (settings?.eventNotifyChannel) {
						const channel = guild.channels.cache.get(
							settings.eventNotifyChannel,
						);

						if (channel) {
							const isCoachContract = ev.contractCategory === 'coach';
							const embed = new EmbedBuilder()
								.setTitle(
									`🔔 Special Contract ${isCoachContract ? '(Coaches) ' : ''}${ev.contractName} telah berakhir`,
								)
								.setColor('Red')
								.setDescription(
									`Special Contract ${isCoachContract ? '**Coaches** ' : ''}**${ev.contractName}** untuk ${mapGame(gameId)} yang berjalan sejak <t:${Math.floor(new Date(ev.setAt).getTime() / 1000)}:F> telah resmi berakhir.`,
								)
								.addFields(
									{
										name: '📊 Statistik Akhir',
										value:
											`• **Kontrak Selesai**: ${ev.completedContracts.toLocaleString()}\n` +
											`• **N¢ Terkumpul**: ${ev.totalNCEarned.toLocaleString()} N¢\n` +
											`• **Jarak Total**: ${Math.floor(ev.totalDistance).toLocaleString()} km\n` +
											(isCoachContract
												? `• **Total Penumpang**: ${(ev.totalPassengers || 0).toLocaleString()} pax\n`
												: `• **Massa Total**: ${(ev.totalMass || 0).toLocaleString()} ton\n`) +
											`• **Total Partisipan**: ${participantCount} driver`,
									},
									{
										name: '🏆 Top 3 Contributor',
										value: topContributorsText,
									},
								)
								.setTimestamp();

							await channel.send({ embeds: [embed] });
						}
					}

					// 🔹 Nonaktifkan event
					ev.isActive = false;
					await ev.save();

					const targetLabel =
						ev.contractCategory === 'coach'
							? (ev.targetCities || []).join(', ')
							: ev.companyName;
					console.log(
						`✅ Special Contract [${ev.contractCategory || 'truck'}] ${targetLabel} (${mapGame(ev.gameId)}) expired & deactivated for guild ${ev.guildId}`,
					);
				}
			}

			// 2. Cari event yang dijadwalkan dan sudah waktunya mulai
			const scheduledEvents = await Contract.find({
				startDate: { $lte: now },
				isScheduled: true,
			});

			if (scheduledEvents.length > 0) {
				for (const ev of scheduledEvents) {
					// 🔹 Aktifkan event
					ev.isScheduled = false;
					ev.isActive = true;
					await ev.save();

					const guild = client.guilds.cache.get(ev.guildId);
					if (!guild) continue;

					const settings = await GuildSettings.findOne({
						guildId: ev.guildId,
					});

					const isCoachContract = ev.contractCategory === 'coach';
					const targetCitiesStr = (ev.targetCities || []).join(', ') || 'Tidak ditentukan';

					if (settings?.eventNotifyChannel) {
						const channel = guild.channels.cache.get(
							settings.eventNotifyChannel,
						);

						if (channel) {
							const embed = new EmbedBuilder()
								.setTitle(
									isCoachContract
										? `🚌 Special Contract Coaches Telah Dimulai!`
										: `🚀 Special Contract Baru Telah Dimulai!`,
								)
								.setColor(isCoachContract ? '#10B981' : 'Green')
								.setDescription(
									isCoachContract
										? `Special Contract Coaches **${ev.contractName}** untuk ${mapGame(ev.gameId)} telah resmi dimulai.\n\n` +
											`Ayo antar penumpang dari, menuju, atau singgah di kota **${targetCitiesStr}** (${getCoachFilterLabel(ev.coachMarketFilter)}) untuk mendapatkan bonus 2x NC!`
										: `Special Contract **${ev.contractName}** untuk ${mapGame(ev.gameId)} telah resmi dimulai.\n\n` +
											`Ayo selesaikan pengiriman ke perusahaan **${ev.companyName}** untuk mengumpulkan poin dan mendapatkan hadiah tambahan!`,
								)
								.addFields(
									isCoachContract
										? { name: '📍 Kota Target', value: targetCitiesStr, inline: true }
										: { name: '🏢 Perusahaan Tujuan', value: ev.companyName || 'Tidak ditentukan', inline: true },
									...(isCoachContract
										? [{ name: '🎫 Layanan Bus', value: getCoachFilterLabel(ev.coachMarketFilter), inline: true }]
										: []),
									{ name: '🗓️ Berakhir Pada', value: ev.endAt ? `<t:${Math.floor(new Date(ev.endAt).getTime() / 1000)}:F>` : 'Tidak ditentukan', inline: true },
									...(ev.drivingScoreBonus?.enabled !== false
										? [
												{
													name: '🏅 Bonus Driving Score',
													value: `Grade A +${Math.round(Number(ev.drivingScoreBonus?.gradeABonus ?? 0.1) * 100)}% • Grade S +${Math.round(Number(ev.drivingScoreBonus?.gradeSBonus ?? 0.2) * 100)}%${ev.drivingScoreBonus?.requireRealMiles !== false ? ' (Wajib Real Miles)' : ''}`,
													inline: false,
												},
											]
										: [])
								)
								.setTimestamp();
							
							if (ev.imageUrl) embed.setThumbnail(ev.imageUrl);

							await channel.send({ embeds: [embed] });
						}
					}

					console.log(
						`🚀 Special Contract [${ev.contractCategory || 'truck'}] ${isCoachContract ? targetCitiesStr : ev.companyName} (${mapGame(ev.gameId)}) has started for guild ${ev.guildId}`,
					);
				}
			}

		} catch (err) {
			console.error('❌ Event watcher error:', err);
		}
	}, 60_000); // cek tiap 1 menit
};

function mapGame(game) {
	if (game === 1 || game === '1') return 'Euro Truck Simulator 2';
	if (game === 2 || game === '2') return 'American Truck Simulator';
	return 'Unknown';
}
