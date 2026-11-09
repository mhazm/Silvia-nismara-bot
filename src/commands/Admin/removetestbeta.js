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
		name: 'removetestbeta',
		description: 'Mencabut akses uji coba beta Nismara Tracker dari driver',
		type: 1,
		options: [
			{
				name: 'user',
				description:
					'Pilih driver yang akan dicabut akses betanya (mention / search)',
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
					content: `❌ User dengan Discord ID \`${targetDiscordId}\` tidak ditemukan di database web Nismara Transport.`,
				});
			}

			// 2. Update status test_participation menjadi false dan reset trackerToken
			await Users.updateOne(
				{ discordId: targetDiscordId },
				{
					$set: {
						test_participation: false,
						trackerToken: null,
						updatedAt: new Date(),
					},
				},
			);

			// 3. Cabut role beta dari member di Discord
			let roleStatus = 'Tidak ada/Gagal';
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
					if (member.roles.cache.has(BETA_ROLE_ID)) {
						await member.roles.remove(BETA_ROLE_ID);
						roleStatus = `<@&${BETA_ROLE_ID}> (Berhasil dicabut)`;
					} else {
						roleStatus = `<@&${BETA_ROLE_ID}> (Memang tidak memiliki role)`;
					}
				} catch (roleErr) {
					console.error('[RemoveTestBeta Role Error]:', roleErr);
					roleNote = `\n⚠️ Gagal mencabut role <@&${BETA_ROLE_ID}>: ${roleErr.message}`;
				}
			} else {
				roleNote = `\n⚠️ Member tidak berada di server ini, role tidak dapat dicabut otomatis.`;
			}

			const embed = new EmbedBuilder()
				.setTitle('🚫 Akses Beta Telah Dicabut')
				.setColor(0xef4444) // Red
				.setDescription(
					`Akses program uji coba **Nismara Tracker** untuk <@${targetDiscordId}> telah dinonaktifkan.\n\n` +
						`• **Nama Driver:** \`${userDoc.name || 'Driver'}\`\n` +
						`• **Discord ID:** \`${targetDiscordId}\`\n` +
						`• **Status Tracker Web:** \`Dicabut (False)\`\n` +
						`• **Token In-Game:** \`Direset (Revoked)\`\n` +
						`• **Role Discord:** ${roleStatus}${roleNote}\n\n` +
						`Pengemudi tidak lagi dapat mengakses **/dashboard/tracker** atau menyinkronkan data lewat Companion.`,
				)
				.setFooter({
					text: `Dicabut oleh ${interaction.user.tag}`,
					iconURL: interaction.user.displayAvatarURL(),
				})
				.setTimestamp();

			return interaction.editReply({ embeds: [embed] });
		} catch (err) {
			console.error('❌ Error removetestbeta:', err);
			return interaction.editReply({
				content:
					'⚠️ Terjadi kesalahan internal saat mencabut akses beta.',
			});
		}
	},
}).toJSON();
