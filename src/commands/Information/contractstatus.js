const { ChatInputCommandInteraction, EmbedBuilder, ApplicationCommandOptionType } = require('discord.js');
const DiscordBot = require('../../client/DiscordBot');
const ApplicationCommand = require('../../structure/ApplicationCommand');
const Contract = require('../../models/contract');
const { getCoachFilterLabel } = require('../../utils/coachHelper');

module.exports = new ApplicationCommand({
	command: {
		name: 'contractstatus',
		description: 'Check status kontrak aktif (Truck & Coaches)',
		type: 1,
		options: [
			{
				name: 'game',
				description: 'Pilih game untuk kontrak ini. 1 = ETS2, 2 = ATS',
				choices: [
					{ name: 'Euro Truck Simulator 2', value: 1 },
					{ name: 'American Truck Simulator', value: 2 },
				],
				type: ApplicationCommandOptionType.Integer,
				required: true,
			},
		],
	},
	options: {
		allowedRoles: ['driver'],
		cooldown: 10000,
	},

	/**
	 * @param {DiscordBot} client
	 * @param {ChatInputCommandInteraction} interaction
	 */
	run: async (client, interaction) => {
		await interaction.deferReply({ ephemeral: true });

		const guildId = interaction.guild.id;
		const gameId = interaction.options.getInteger('game');
		const contracts = await Contract.find({
			guildId,
			gameId: String(gameId),
			isActive: true,
		}).sort({ contractCategory: 1 });

		if (!contracts || contracts.length === 0) {
			return interaction.editReply(
				'⚠️ Belum ada kontrak aktif saat ini.',
			);
		}

		const embeds = contracts.map((contract) => {
			const isCoach = contract.contractCategory === 'coach';
			const startedAtUnix = Math.floor(new Date(contract.setAt || contract.startDate).getTime() / 1000);
			const runningDays = Math.max(
				1,
				Math.ceil((Date.now() - new Date(contract.setAt || contract.startDate).getTime()) / (1000 * 60 * 60 * 24)),
			);

			let topContributorsText = 'Belum ada kontribusi.';
			let participantCount = 0;

			if (contract.contributors && contract.contributors.length > 0) {
				participantCount = contract.contributors.length;
				topContributorsText = [...contract.contributors]
					.sort((a, b) => b.totalNC - a.totalNC)
					.slice(0, 3)
					.map((c, index) => {
						const medal =
							index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : '•';
						return `${medal} <@${c.driverId}> — ${c.jobs} job | ${c.totalNC.toLocaleString()} N¢`;
					})
					.join('\n');
			}

			const embed = new EmbedBuilder()
				.setTitle(
					isCoach
						? `🚌 Kontrak Coaches Aktif: ${contract.contractName}`
						: `🚛 Kontrak Truck Aktif: ${contract.contractName}`,
				)
				.setColor(isCoach ? '#10B981' : '#00AEEF')
				.addFields(
					isCoach
						? {
								name: '📍 Kota Target (Asal / Tujuan / Transit)',
								value: (contract.targetCities || []).join(', ') || 'N/A',
							}
						: {
								name: '🏢 Perusahaan',
								value: contract.companyName || 'N/A',
							},
					...(isCoach
						? [
								{
									name: '🎫 Filter Layanan',
									value: getCoachFilterLabel(contract.coachMarketFilter),
									inline: true,
								},
								...(contract.minPassengers > 0
									? [
											{
												name: '👥 Minimal Penumpang',
												value: `${contract.minPassengers} pax`,
												inline: true,
											},
										]
									: []),
							]
						: []),
					{
						name: '🗓️ Mulai Kontrak',
						value: `<t:${startedAtUnix}:f>\n(<t:${startedAtUnix}:R>)`,
						inline: true,
					},
					{
						name: '📅 Berakhir Pada',
						value: contract.endAt
							? `<t:${Math.floor(new Date(contract.endAt).getTime() / 1000)}:f>\n(<t:${Math.floor(new Date(contract.endAt).getTime() / 1000)}:R>)`
							: 'N/A',
						inline: true,
					},
					{
						name: '⏳ Durasi Berjalan',
						value: `${runningDays} hari`,
						inline: true,
					},
					{
						name: '👥 Kontributor',
						value: `${participantCount} driver`,
						inline: true,
					},
					{
						name: '🏆 Top Kontributor',
						value: topContributorsText,
					},
				)
				.setTimestamp();

			if (contract.imageUrl) {
				embed.setImage(contract.imageUrl);
			}
			return embed;
		});

		return interaction.editReply({ embeds });
	},
}).toJSON();
