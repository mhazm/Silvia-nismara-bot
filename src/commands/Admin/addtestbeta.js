const {
	ChatInputCommandInteraction,
	ApplicationCommandOptionType,
	EmbedBuilder,
} = require('discord.js');
const DiscordBot = require('../../client/DiscordBot');
const ApplicationCommand = require('../../structure/ApplicationCommand');
const Users = require('../../models/Users');

const BETA_ROLE_ID = '1569329711941820456';

module.exports = new ApplicationCommand({
	command: {
		name: 'addtestbeta',
		description:
			'Menambahkan akses uji coba beta Nismara Tracker ke driver',
		type: 1,
		options: [
			{
				name: 'user',
				description:
					'Pilih driver yang akan diberikan akses beta (mention / search)',
				type: ApplicationCommandOptionType.User,
				required: false,
			},
			{
				name: 'discord_id',
				description: 'Atau masukkan Discord ID driver secara manual',
				type: ApplicationCommandOptionType.String,
				required: false,
			},
		],
	},
	options: {
		allowedRoles: ['manager'],
		cooldown: 5000,
	},

	/**
	 * @param {DiscordBot} client
	 * @param {ChatInputCommandInteraction} interaction
	 */
	run: async (client, interaction) => {
		await interaction.deferReply({ ephemeral: true });

		try {
			const targetUser = interaction.options.getUser('user');
			const manualId = interaction.options
				.getString('discord_id')
				?.trim();
			const targetDiscordId = targetUser?.id || manualId;

			if (!targetDiscordId) {
				return interaction.editReply({
					content:
						'❌ Harap pilih user via mention atau masukkan Discord ID secara manual.',
				});
			}

			// 1. Cari user di database web
			const userDoc = await Users.findOne({ discordId: targetDiscordId });
			if (!userDoc) {
				return interaction.editReply({
					content: `❌ User dengan Discord ID \`${targetDiscordId}\` tidak ditemukan di database web Nismara Transport. Pastikan user sudah pernah login ke web setidaknya sekali.`,
				});
			}

			// 2. Update status test_participation menjadi true
			await Users.updateOne(
				{ discordId: targetDiscordId },
				{
					$set: {
						test_participation: true,
						updatedAt: new Date(),
					},
				},
			);

			// 3. Tambahkan role beta ke member di Discord
			let roleStatus = 'Belum/Gagal';
			let roleNote = '';

			let member = targetUser
				? interaction.options.getMember('user')
				: null;
			if (!member && interaction.guild) {
				try {
					member =
						await interaction.guild.members.fetch(targetDiscordId);
				} catch {
					member = null;
				}
			}

			if (member) {
				try {
					if (!member.roles.cache.has(BETA_ROLE_ID)) {
						await member.roles.add(BETA_ROLE_ID);
						roleStatus = `<@&${BETA_ROLE_ID}> (Berhasil ditambahkan)`;
					} else {
						roleStatus = `<@&${BETA_ROLE_ID}> (Sudah memiliki role)`;
					}
				} catch (roleErr) {
					console.error('[AddTestBeta Role Error]:', roleErr);
					roleNote = `\n⚠️ Gagal menambahkan role <@&${BETA_ROLE_ID}>: ${roleErr.message}`;
				}
			} else {
				roleNote = `\n⚠️ Member tidak ditemukan di server ini, role <@&${BETA_ROLE_ID}> tidak dapat diberikan otomatis.`;
			}

			const embed = new EmbedBuilder()
				.setTitle('✅ Akses Beta Berhasil Diberikan')
				.setColor(0x06b6d4) // Cyan / Accent Tracker
				.setDescription(
					`Akses pengujian tertutup **Nismara Tracker** berhasil diaktifkan untuk driver <@${targetDiscordId}>.\n\n` +
						`• **Nama Driver:** \`${userDoc.name || 'Driver'}\`\n` +
						`• **Discord ID:** \`${targetDiscordId}\`\n` +
						`• **Status Tracker Web:** \`Akses Diberikan (True)\`\n` +
						`• **Role Discord:** ${roleStatus}${roleNote}\n\n` +
						`Driver kini dapat mengakses menu **/dashboard/tracker** di web dan menggunakan Nismara Companion in-game!`,
				)
				.setFooter({
					text: `Ditambahkan oleh ${interaction.user.tag}`,
					iconURL: interaction.user.displayAvatarURL(),
				})
				.setTimestamp();

			return interaction.editReply({ embeds: [embed] });
		} catch (err) {
			console.error('❌ Error addtestbeta:', err);
			return interaction.editReply({
				content:
					'⚠️ Terjadi kesalahan internal saat menambahkan akses beta.',
			});
		}
	},
}).toJSON();
