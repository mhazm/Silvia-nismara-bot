const {
	ChatInputCommandInteraction,
	ApplicationCommandOptionType,
	ChannelType,
	ComponentType,
	EmbedBuilder,
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
} = require('discord.js');

const DiscordBot = require('../../client/DiscordBot');
const ApplicationCommand = require('../../structure/ApplicationCommand');
const GuildSettings = require('../../models/guildsetting');

const ALLOWED_CATEGORY_IDS = new Set([
	'1533843547781075124',
	'1451964448355913758',
]);

module.exports = new ApplicationCommand({
	command: {
		name: 'closechannel',
		description: 'Menghapus channel saat ini (khusus kategori yang diizinkan)',
		type: 1,
		options: [
			{
				name: 'alasan',
				description: 'Alasan penutupan channel (opsional)',
				type: ApplicationCommandOptionType.String,
				required: false,
			},
		],
	},
	options: {
		allowedRoles: ['manager', 'moderator'],
	},

	/**
	 * @param {DiscordBot} client
	 * @param {ChatInputCommandInteraction} interaction
	 */
	run: async (client, interaction) => {
		const channel = interaction.channel;
		const guild = interaction.guild;

		if (!guild || !channel) {
			return interaction.reply({
				content: '❌ Command ini hanya dapat digunakan di dalam channel server.',
				ephemeral: true,
			});
		}

		// Tolak thread & category itu sendiri
		if (channel.isThread() || channel.type === ChannelType.GuildCategory) {
			return interaction.reply({
				content: '❌ Command ini hanya dapat digunakan pada channel teks/suara di dalam kategori yang diizinkan.',
				ephemeral: true,
			});
		}

		// Validasi ketat categoryId
		if (!channel.parentId || !ALLOWED_CATEGORY_IDS.has(channel.parentId)) {
			return interaction.reply({
				content:
					'❌ Command `/closechannel` tidak dapat digunakan di channel ini karena tidak berada di kategori yang diizinkan.',
				ephemeral: true,
			});
		}

		if (!channel.deletable) {
			return interaction.reply({
				content:
					'❌ Bot tidak memiliki izin (`Manage Channels`) untuk menghapus channel ini.',
				ephemeral: true,
			});
		}

		const alasan = interaction.options.getString('alasan') || 'Tidak ada alasan dicantumkan';
		const categoryName = channel.parent?.name || channel.parentId;
		const confirmId = `closechannel_yes_${interaction.id}`;
		const cancelId = `closechannel_no_${interaction.id}`;

		const confirmEmbed = new EmbedBuilder()
			.setTitle('⚠️ Konfirmasi Hapus Channel')
			.setColor('Red')
			.setDescription(
				`Apakah kamu yakin ingin menghapus channel **#${channel.name}** secara permanen?\n` +
					'Tindakan ini **tidak dapat dibatalkan**.',
			)
			.addFields(
				{ name: '📁 Kategori', value: `${categoryName} (\`${channel.parentId}\`)`, inline: true },
				{ name: '📝 Alasan', value: alasan, inline: true },
			)
			.setFooter({ text: 'Konfirmasi ini berlaku selama 30 detik.' })
			.setTimestamp();

		const row = new ActionRowBuilder().addComponents(
			new ButtonBuilder()
				.setCustomId(confirmId)
				.setLabel('Ya, Hapus Channel')
				.setStyle(ButtonStyle.Danger)
				.setEmoji('🗑️'),
			new ButtonBuilder()
				.setCustomId(cancelId)
				.setLabel('Tidak, Batalkan')
				.setStyle(ButtonStyle.Secondary)
				.setEmoji('❌'),
		);

		const replyMsg = await interaction.reply({
			embeds: [confirmEmbed],
			components: [row],
			ephemeral: true,
			fetchReply: true,
		});

		const collector = replyMsg.createMessageComponentCollector({
			componentType: ComponentType.Button,
			time: 30_000,
		});

		collector.on('collect', async (btnInteraction) => {
			if (btnInteraction.user.id !== interaction.user.id) {
				return btnInteraction.reply({
					content: '❌ Hanya staff yang menjalankan command ini yang dapat mengonfirmasi.',
					ephemeral: true,
				});
			}

			const disabledRow = new ActionRowBuilder().addComponents(
				new ButtonBuilder()
					.setCustomId(confirmId)
					.setLabel('Ya, Hapus Channel')
					.setStyle(ButtonStyle.Danger)
					.setEmoji('🗑️')
					.setDisabled(true),
				new ButtonBuilder()
					.setCustomId(cancelId)
					.setLabel('Tidak, Batalkan')
					.setStyle(ButtonStyle.Secondary)
					.setEmoji('❌')
					.setDisabled(true),
			);

			if (btnInteraction.customId === cancelId) {
				collector.stop('cancelled');
				const cancelEmbed = new EmbedBuilder()
					.setTitle('❌ Dibatalkan')
					.setColor('Grey')
					.setDescription(`Penghapusan channel **#${channel.name}** telah dibatalkan.`)
					.setTimestamp();

				return btnInteraction.update({
					embeds: [cancelEmbed],
					components: [disabledRow],
				});
			}

			if (btnInteraction.customId === confirmId) {
				collector.stop('confirmed');

				// Re-validasi kategori sesaat sebelum delete
				if (!channel.parentId || !ALLOWED_CATEGORY_IDS.has(channel.parentId)) {
					return btnInteraction.update({
						content: '❌ Kategori channel berubah dan tidak lagi diizinkan untuk dihapus.',
						embeds: [],
						components: [disabledRow],
					});
				}

				const deletingEmbed = new EmbedBuilder()
					.setTitle('🗑️ Menghapus Channel...')
					.setColor('Orange')
					.setDescription(`Channel **#${channel.name}** akan dihapus sekarang.`)
					.setTimestamp();

				await btnInteraction.update({
					embeds: [deletingEmbed],
					components: [disabledRow],
				});

				// Kirim log ke channelLog jika tersedia
				try {
					const settings = await GuildSettings.findOne({ guildId: guild.id }).lean();
					if (settings?.channelLog) {
						const logChannel = guild.channels.cache.get(settings.channelLog);
						if (logChannel) {
							const logEmbed = new EmbedBuilder()
								.setTitle('🗑️ Channel Dihapus (/closechannel)')
								.setColor('Red')
								.addFields(
									{ name: 'Channel', value: `#${channel.name} (\`${channel.id}\`)`, inline: true },
									{ name: 'Kategori', value: `${categoryName} (\`${channel.parentId}\`)`, inline: true },
									{ name: 'Dihapus Oleh', value: `<@${interaction.user.id}> (${interaction.user.tag})`, inline: false },
									{ name: 'Alasan', value: alasan, inline: false },
								)
								.setTimestamp();
							await logChannel.send({ embeds: [logEmbed] }).catch(() => {});
						}
					}
				} catch (logErr) {
					console.error('❌ [closechannel] Gagal mengirim log:', logErr);
				}

				try {
					await channel.delete(
						`Ditutup oleh ${interaction.user.tag} via /closechannel | Alasan: ${alasan}`,
					);
				} catch (delErr) {
					console.error('❌ [closechannel] Gagal menghapus channel:', delErr);
					await interaction
						.followUp({
							content: '❌ Gagal menghapus channel. Pastikan bot memiliki izin `Manage Channels`.',
							ephemeral: true,
						})
						.catch(() => {});
				}
			}
		});

		collector.on('end', async (_collected, reason) => {
			if (reason === 'time') {
				const timeoutRow = new ActionRowBuilder().addComponents(
					new ButtonBuilder()
						.setCustomId(confirmId)
						.setLabel('Ya, Hapus Channel')
						.setStyle(ButtonStyle.Danger)
						.setEmoji('🗑️')
						.setDisabled(true),
					new ButtonBuilder()
						.setCustomId(cancelId)
						.setLabel('Tidak, Batalkan')
						.setStyle(ButtonStyle.Secondary)
						.setEmoji('❌')
						.setDisabled(true),
				);

				const timeoutEmbed = new EmbedBuilder()
					.setTitle('⏳ Konfirmasi Kedaluwarsa')
					.setColor('Grey')
					.setDescription(
						`Waktu konfirmasi habis. Penghapusan channel **#${channel.name}** dibatalkan secara otomatis.`,
					)
					.setTimestamp();

				await interaction
					.editReply({
						embeds: [timeoutEmbed],
						components: [timeoutRow],
					})
					.catch(() => {});
			}
		});
	},
}).toJSON();
