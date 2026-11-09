const { ChatInputCommandInteraction, EmbedBuilder } = require('discord.js');
const DiscordBot = require('../../client/DiscordBot');
const ApplicationCommand = require('../../structure/ApplicationCommand');
const Users = require('../../models/Users');

const BETA_ROLE_ID = '1569329711941820456';

module.exports = new ApplicationCommand({
	command: {
		name: 'testbetalist',
		description:
			'Melihat daftar driver yang memiliki akses uji coba beta Nismara Tracker',
		type: 1,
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
			// Ambil semua pengguna yang test_participation === true
			const testers = await Users.find({ test_participation: true })
				.select(
					'name discordId truckyId trackerLastSync trackerVersion isDriver',
				)
				.lean();

			if (!testers || testers.length === 0) {
				return interaction.editReply({
					content:
						'ℹ️ Saat ini belum ada driver yang terdaftar dalam program uji coba beta Nismara Tracker.',
				});
			}

			const listFormatted = testers
				.map((t, idx) => {
					const syncText = t.trackerLastSync
						? `<t:${Math.floor(new Date(t.trackerLastSync).getTime() / 1000)}:R>`
						: '`Belum sinkron`';
					const versionText = t.trackerVersion
						? `(v${t.trackerVersion})`
						: '';
					const driverStatus = t.isDriver
						? '🚛 Driver'
						: '👤 Non-Driver';

					return (
						`**${idx + 1}.** <@${t.discordId}> — **${t.name || 'Unknown'}**\n` +
						`   └ ID: \`${t.discordId}\` | Trucky: \`${t.truckyId || '-'}\` | ${driverStatus}\n` +
						`   └ Last Sync: ${syncText} ${versionText}`
					);
				})
				.join('\n\n');

			const embed = new EmbedBuilder()
				.setTitle('📋 Daftar Peserta Uji Coba Beta Tracker')
				.setColor(0x06b6d4)
				.setDescription(
					`Role Tester: <@&${BETA_ROLE_ID}>\n` +
						`Total Driver Aktif: **${testers.length} Peserta**\n\n` +
						listFormatted,
				)
				.setFooter({
					text: `Diminta oleh ${interaction.user.tag}`,
					iconURL: interaction.user.displayAvatarURL(),
				})
				.setTimestamp();

			return interaction.editReply({ embeds: [embed] });
		} catch (err) {
			console.error('❌ Error testbetalist:', err);
			return interaction.editReply({
				content:
					'⚠️ Terjadi kesalahan internal saat mengambil daftar tester beta.',
			});
		}
	},
}).toJSON();
