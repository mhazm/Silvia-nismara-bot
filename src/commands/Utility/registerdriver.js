const {
	ChatInputCommandInteraction,
	ApplicationCommandOptionType,
	EmbedBuilder,
} = require('discord.js');

const ApplicationCommand = require('../../structure/ApplicationCommand');
const DiscordBot = require('../../client/DiscordBot');
const DriverRegistry = require('../../models/driverlink.js');
const GuildSettings = require('../../models/guildsetting.js');
const Users = require('../../models/Users.js');

function normalize(str) {
	return str.trim().toLowerCase();
}

/**
 * Ambil semua member Trucky (handle pagination)
 */
async function fetchAllTruckyMembers() {
	let page = 1;
	let lastPage = 1;
	const allMembers = [];

	do {
		const res = await fetch(
			`https://e.truckyapp.com/api/v1/company/35643/members?page=${page}`,
			{
				headers: {
					'x-access-token': process.env.TRUCKY_API_KEY,
					Accept: 'application/json',
					'User-Agent':
						'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
				},
			},
		);

		const json = await res.json();

		if (!json?.data || !Array.isArray(json.data)) {
			throw new Error('Invalid Trucky API response');
		}

		allMembers.push(...json.data);
		lastPage = json.last_page;
		page++;
	} while (page <= lastPage);

	return allMembers;
}

module.exports = new ApplicationCommand({
	command: {
		name: 'registerdriver',
		description: 'Mendaftarkan driver ke sistem validasi job',
		type: 1,
		options: [
			{
				name: 'user',
				description: 'User Discord yang ingin didaftarkan',
				type: ApplicationCommandOptionType.User,
				required: true,
			},
			{
				name: 'truckyname',
				description: 'Nama driver sesuai di Trucky',
				type: ApplicationCommandOptionType.String,
				required: true,
			},
		],
	},
	options: {
		allowedRoles: ['manager'],
		cooldown: 10000,
	},

	/**
	 * @param {DiscordBot} client
	 * @param {ChatInputCommandInteraction} interaction
	 */
	run: async (client, interaction) => {
		await interaction.deferReply({ ephemeral: true });

		try {
			const guildId = interaction.guild.id;
			const managerId = interaction.user.id;

			// Ambil role manager dari database
			const settings = await GuildSettings.findOne({ guildId });
			if (!settings || !settings.roles.manager?.length) {
				return interaction.editReply(
					'⚠️ Role manager belum diset di guild settings.',
				);
			}

			const member = interaction.guild.members.cache.get(managerId);
			const isManager = member.roles.cache.some((r) =>
				settings.roles.manager.includes(r.id),
			);

			if (!isManager) {
				return interaction.editReply(
					'❌ Kamu tidak memiliki izin untuk mendaftarkan driver.',
				);
			}

			const targetUser = interaction.options.getUser('user');
			const truckyNameInput = normalize(
				interaction.options.getString('truckyname'),
			);

			// Cek apakah user sudah terdaftar
			const exists = await DriverRegistry.findOne({
				guildId,
				userId: targetUser.id,
			});
			if (exists) {
				const existingUser = await Users.findOne({
					$or: [{ discordId: targetUser.id }, { id: targetUser.id }],
				});
				if (existingUser?.accountHold?.status === true) {
					return interaction.editReply(
						'⚠️ User ini masih memiliki data driver dalam status **Hold 90 Hari**. Pulihkan akunnya melalui panel **Account Hold** di dashboard website agar seluruh data lamanya kembali aktif.',
					);
				}
				return interaction.editReply(
					'⚠️ User ini sudah terdaftar sebagai driver.',
				);
			}

			// Fetch semua driver dari Trucky (SEMUA PAGE)
			const members = await fetchAllTruckyMembers();

			// Matching nama Trucky
			const driver =
				members.find((m) => normalize(m.name) === truckyNameInput) ||
				members.find((m) =>
					normalize(m.name).startsWith(truckyNameInput),
				) ||
				members.find((m) =>
					normalize(m.name).includes(truckyNameInput),
				);

			if (!driver) {
				return interaction.editReply(
					`❌ Nama **${truckyNameInput}** tidak ditemukan di Trucky Members.`,
				);
			}

			// Simpan ke database driverlinks
			await DriverRegistry.create({
				guildId,
				userId: targetUser.id,
				truckyName: driver.name,
				truckyId: driver.id,
			});

			// Cek apakah user sudah ada di koleksi users (website); jika ada langsung sinkronkan isDriver = true
			const existingWebUser = await Users.findOne({
				$or: [{ discordId: targetUser.id }, { id: targetUser.id }],
			});
			let webSyncStatus = 'Belum pernah login web (otomatis aktif saat login pertama)';
			if (existingWebUser) {
				const roleName =
					driver.role && typeof driver.role === 'object'
						? driver.role.name
						: driver.role || null;
				const userUpdate = {
					discordId: targetUser.id,
					truckyId: String(driver.id),
					isDriver: true,
				};
				if (roleName) userUpdate.truckyRole = String(roleName);
				if (driver.steam_id) userUpdate.steamId = String(driver.steam_id);

				await Users.updateOne(
					{ _id: existingWebUser._id },
					{ $set: userUpdate },
				);
				webSyncStatus = '✅ Ditemukan di website & status driver langsung aktif';
			}

			const magangRoles = settings.roles?.magang || [];
			if (magangRoles.length > 0) {
				const targetMember =
					interaction.options.getMember('user') ||
					(await interaction.guild.members
						.fetch(targetUser.id)
						.catch(() => null));
				if (targetMember) {
					for (const roleId of magangRoles) {
						if (!targetMember.roles.cache.has(roleId)) {
							await targetMember.roles
								.add(roleId)
								.catch((err) => {
									console.error(
										`⚠️ Gagal menambahkan role magang (${roleId}) ke ${targetMember.user.tag}:`,
										err,
									);
								});
						}
					}
				}
			}

			const embed = new EmbedBuilder()
				.setTitle('✅ Driver Berhasil Didaftarkan')
				.setColor('Green')
				.setThumbnail(targetUser.displayAvatarURL())
				.addFields(
					{
						name: 'Discord User',
						value: `<@${targetUser.id}>`,
						inline: true,
					},
					{ name: 'Trucky Name', value: driver.name, inline: true },
					{
						name: 'Trucky ID',
						value: String(driver.id),
						inline: true,
					},
					{
						name: 'Sinkronisasi Akun Web',
						value: webSyncStatus,
						inline: false,
					},
				)
				.setTimestamp();

			return interaction.editReply({ embeds: [embed] });
		} catch (err) {
			console.error('❌ Error registerdriver:', err);
			return interaction.editReply(
				'⚠️ Terjadi kesalahan saat memproses permintaan.',
			);
		}
	},
}).toJSON();
