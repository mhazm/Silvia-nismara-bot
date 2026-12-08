const {
	EmbedBuilder,
	ActionRowBuilder,
	StringSelectMenuBuilder,
	AttachmentBuilder,
} = require('discord.js');
const Event = require('../../structure/Event');
const DriverRegistry = require('../../models/driverlink');
const GuildSettings = require('../../models/guildsetting');
const JobHistory = require('../../models/jobHistory');
const Contract = require('../../models/contract');
const Cargo = require('../../models/cargo');
const {
	applyCancelPenalty,
} = require('../../services/cancelJobPenalty.service');
const { notifyPointResult } = require('../../services/cancelJobNotify.service');
const { buildDeliveryOrder } = require('../../utils/generateDeliveryOrder');
const {
	isCoachJob,
	getCoachCargoKey,
	getCoachMarketDisplayName,
	mapJobStops,
	calcTotalPassengers,
} = require('../../utils/coachHelper');

const PENALTY_POINTS = 5;

module.exports = new Event({
	event: 'messageCreate',
	once: false,
	run: async (__client__, message) => {
		try {
			if (!message.guild) return;

			const settings = await GuildSettings.findOne({
				guildId: message.guild.id,
			});
			if (!settings || !settings.truckyWebhookChannel) return;
			if (message.channel.id !== settings.truckyWebhookChannel) return;

			// Izinkan jika pesan dari webhook ATAU dari bot itu sendiri
			if (!message.webhookId && message.author.id !== __client__.user.id)
				return;
			if (!message.embeds?.length) return;

			const embed = message.embeds[0];
			if (!embed.title || !embed.title.includes('Job Started')) return;

			const match = embed.title.match(/#(\d+)/);
			if (!match) return;

			const jobId = match[1];
			const guildId = message.guild.id;

			console.log(`🔍 Detect Guild ID: ${guildId}`);
			console.log(`🚛 Detected job started: ${jobId}`);

			const res = await fetch(
				`https://e.truckyapp.com/api/v1/job/${jobId}`,
				{
					headers: {
						'x-access-token': process.env.TRUCKY_API_KEY,
						Accept: 'application/json',
						'User-Agent':
							'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
						Referer: 'https://nismara.web.id/',
						Origin: 'https://nismara.web.id',
					},
				},
			);

			if (!res.ok) {
				console.log('❌ API request failed with status:', res.status);
				return;
			}

			const job = await res.json();

			const truckyName = job.driver?.name;
			if (!truckyName) return;

			const truckyId = job.driver?.id;
			if (!truckyId) return;

			const gameId = job.game_id || 'unknown';

			// Cek special contract channel
			const notifyChannel = message.guild.channels.cache.get(
				settings.contractChannel,
			);
			if (!notifyChannel) {
				console.log(
					'❌ Channel kontrak tidak ditemukan atau belum diatur.',
				);
			}

			const manajerLogChannel = message.guild.channels.cache.get(
				settings.channelLog,
			);

			if (!manajerLogChannel) {
				console.log(
					'❌ Channel log manajer tidak ditemukan atau belum diatur.',
				);
			}

			const managerRoles = settings.roles?.manager || [];
			if (!managerRoles.length) return;

			const roleMentions = managerRoles
				.map((id) => `<@&${id}>`)
				.join(' ');

			const driver = await DriverRegistry.findOne({
				guildId,
				truckyId: truckyId,
			});

			if (!driver) {
				console.log('⚠️ Driver belum ter-register, skip counting.');
				// 📢 Log ke channel
				if (manajerLogChannel) {
					manajerLogChannel.send({
						content:
							`${roleMentions}\n` +
							`⚠️ Driver **${truckyName}** (Trucky ID: ${truckyId}) memulai job, namun belum terdaftar di sistem. Mohon untuk didaftarkan.`,
					});
				}
				return;
			}

			const discordId = driver.userId;
			const gameName = mapGame(job.game_id);
			const marketType = formatMarketType(job.market);

			if (job.driver.id !== driver.truckyId) {
				console.log(
					'⚠️ Driver ID dari job tidak sesuai dengan driver terdaftar, skip counting.',
				);
				return;
			}

			// Cek terlebih dahulu apakah jobId ini sudah ada (atau sudah pernah digabung sebagai previousJobIds)
			const alreadyExists = await JobHistory.findOne({
				guildId,
				gameId: gameId,
				driverId: discordId,
				$or: [{ jobId }, { previousJobIds: jobId }],
			});

			if (alreadyExists) {
				console.log(`[JOB START IGNORED] Job ${jobId} already exists`);
				return;
			}

			const isCoach = isCoachJob(job);
			const jobCategory = isCoach ? 'coach' : 'truck';
			const mappedStops = mapJobStops(job.stops);
			const totalPassengers = calcTotalPassengers(mappedStops);

			// Cek apakah ada job ongoing lain untuk driver ini di game yang sama
			const existingJob = await JobHistory.findOne({
				guildId,
				driverId: discordId,
				gameId: String(gameId),
				jobStatus: 'ONGOING',
			});

			// Jika driver sedang aktif menggunakan Nismara Companion, tahan (skip) webhook Trucky
			// agar tidak men-cancel job Nismara, tidak menulis duplikat ke DB, dan tidak kirim DM ganda.
			if (existingJob && existingJob.tracker === 'Nismara') {
				console.log(
					`[TRUCKY HELD] Driver ${truckyName} sedang aktif memakai Nismara Companion (Job #${existingJob.jobId}). Melewati Trucky Job #${jobId}.`,
				);
				return;
			}

			if (existingJob && existingJob.jobId !== jobId) {
				// Auto-deteksi duplikat job akibat bug reconnect Trucky (tanpa batas 24 jam agar rute multi-hari tetap aman)
				if (isSameOngoingJob(existingJob, job, jobCategory)) {
					const oldJobId = existingJob.jobId;
					const mergedJob = await JobHistory.findOneAndUpdate(
						{
							_id: existingJob._id,
							jobStatus: 'ONGOING',
							jobId: oldJobId,
						},
						{
							$set: {
								jobId: jobId,
								gameMode: (
									job.game_mode ||
									existingJob.gameMode ||
									'sp'
								).toLowerCase(),
								...(isCoach && mappedStops.length > 0
									? { stops: mappedStops, totalPassengers }
									: {}),
							},
							$addToSet: { previousJobIds: oldJobId },
							$inc: { reconnectCount: 1 },
						},
						{ new: true },
					);

					if (mergedJob) {
						console.log(
							`🔄 [JOB RECONNECT MERGED] ${truckyName}: #${oldJobId} -> #${jobId} (${job.source_city_name} -> ${job.destination_city_name}, reconnect #${mergedJob.reconnectCount})`,
						);

						const reconnectEmbed = new EmbedBuilder()
							.setTitle(
								`${isCoach ? '🚌' : '🚛'} Pengiriman Disambung Otomatis - Job #${jobId}`,
							)
							.setColor('#3B82F6')
							.setDescription(
								`Kami mendeteksi pengiriman Anda sebelumnya (**#${oldJobId}**) berlanjut dengan ID baru (**#${jobId}**) pada rute dan muatan yang sama.\n\n` +
									`Data pengiriman langsung disambung otomatis **tanpa penalti pembatalan**. Selamat melanjutkan perjalanan!`,
							)
							.addFields(
								{
									name: '🗺️ Rute',
									value: `${job.source_city_name || existingJob.sourceCity || '-'} → ${job.destination_city_name || existingJob.destinationCity || '-'}`,
									inline: true,
								},
								{
									name: isCoach ? '🚌 Layanan' : '🧾 Kargo',
									value: isCoach
										? marketType || 'Coach Job'
										: job.cargo_name || existingJob.cargoName || '-',
									inline: true,
								},
							)
							.setTimestamp();

						__client__.users
							.send(discordId, { embeds: [reconnectEmbed] })
							.catch(() => {});

						return;
					}
				}

				// Jika rute / kargo berbeda, jalankan aturan pembatalan & penalti normal
				// Atomic cancel + penalty gate (mencegah double penalty jika onJobCanceled terpanggil bersamaan)
				const canceledJob = await JobHistory.findOneAndUpdate(
					{
						_id: existingJob._id,
						jobStatus: 'ONGOING',
						cancelPenaltyApplied: { $ne: true },
					},
					{
						$set: {
							jobStatus: 'CANCELED',
							completedAt: new Date(),
							error: 'START_NEW_JOB',
							cancelPenaltyApplied: true,
							status: 'completed',
						},
					},
					{ new: true },
				);

				if (canceledJob) {
					// 🔥 APPLY PENALTY
					await applyCancelPenalty({
						guildId,
						userId: discordId,
						jobId: canceledJob.jobId,
						managerId: __client__.user.id,
					});

					await notifyPointResult({
						client: __client__,
						guildId,
						userId: discordId,
						type: 'penalty',
						points: PENALTY_POINTS,
						// PERBAIKAN 3: Gunakan canceledJob.jobId agar pinalti masuk ke ID lama yang dibatalkan
						jobId: canceledJob.jobId,
						reason: `Pinalti Pembatalan Pekerjaan: Memulai Pekerjaan baru (#${jobId}) sebelum menyelesaikan pekerjaan sebelumnya (#${canceledJob.jobId})`,
					});
				}
			}

			const cargoLookupId = isCoach
				? getCoachCargoKey(job)
				: job.cargo_id;

			let cargo = await Cargo.findOne({
				in_game_id: cargoLookupId,
				game_id: job.game_id,
			}).lean();

			if (!cargo) {
				console.log(
					`Cargo ${cargoLookupId} not found for game ${job.game_id}. Mendaftarkan cargo baru...`,
				);
				try {
					let finalId = isCoach ? null : job.cargo_definition_id;
					if (!finalId) {
						const lastCargo = await Cargo.findOne()
							.sort({ id: -1 })
							.select('id')
							.collation({
								locale: 'en_US',
								numericOrdering: true,
							})
							.lean();

						let nextId = 6000;
						if (lastCargo && !isNaN(parseInt(lastCargo.id))) {
							const maxId = parseInt(lastCargo.id);
							if (maxId >= 6000) {
								nextId = maxId + 1;
							}
						}
						finalId = String(nextId);
					} else {
						finalId = String(finalId);
					}

					const defaultBasePrice = isCoach ? 2.0 : 1.5;
					const createdCargo = await Cargo.create({
						id: finalId,
						name: isCoach
							? getCoachMarketDisplayName(cargoLookupId)
							: job.cargo_name || 'Unknown Cargo',
						in_game_id: cargoLookupId || 'unknown_cargo_id',
						game_id: job.game_id || 1,
						mass: isCoach ? 0 : (job.cargo_mass_t || 0) * 1000,
						volume: job.cargo_unit_count || 1,
						price_per_km: defaultBasePrice,
						price_per_km_with_market_change: defaultBasePrice,
						market_demand: 0,
						job_count: 0,
						enabled: !isCoach,
						category: isCoach ? 'coach' : 'cargo',
					});
					cargo = createdCargo.toObject();
				} catch (err) {
					console.error('❌ Gagal membuat auto-cargo:', err);
				}
			}

			const initialPrice =
				cargo?.price_per_km_with_market_change ||
				cargo?.price_per_km ||
				(isCoach ? 2.0 : 1);

			// Simpan ke JobHistory (sekalian menyimpan lockedCargoPrice, jobCategory, stops dalam 1x write ke Atlas)
			await JobHistory.create({
				guildId,
				jobId,
				driverId: discordId,
				truckyId,
				gameId: gameId,
				game: gameName,
				gameMode: (job.game_mode || 'sp').toLowerCase(),
				marketType: marketType,
				jobCategory: jobCategory,
				totalPassengers: totalPassengers,
				stops: mappedStops,
				sourceCity: job.source_city_name,
				destinationCity: job.destination_city_name,
				sourceCompany: job.source_company_name,
				destinationCompany: job.destination_company_name,
				vehicle: {
					brand:
						job.vehicle_brand_name ||
						job.vehicle?.model?.brand?.name ||
						'Rental / Unknown',
					model:
						job.vehicle_model_name ||
						job.vehicle?.vehicle_name ||
						'Rental Vehicle',
				},
				vehicleId: job.vehicle_id || null,
				cargoId: job.cargo_id || null,
				cargoName: job.cargo_name,
				cargoMass: job.cargo_mass_t ?? 0,
				plannedDistanceKm: job.planned_distance_km,
				lockedCargoPrice: initialPrice,
				jobStatus: 'ONGOING',
				status: 'ongoing',
				startedAt: new Date(),
			});

			if (cargo?._id) {
				await Cargo.updateOne(
					{ _id: cargo._id },
					{ $inc: { job_count: 1 } },
				);
			}

			// PERBAIKAN 2: Pindahkan waktu ke luar scope agar aman digunakan oleh Embed User reguler maupun spesial
			const actualCreatedAt = Math.floor(
				new Date(job.created_at).getTime() / 1000,
			);

			// ==========================================================
			//  ⭐ SPECIAL CONTRACT LOGIC (Truck & Coaches)
			// ==========================================================
			const contractCategoryQuery = isCoach
				? { contractCategory: 'coach' }
				: {
						$or: [
							{ contractCategory: 'truck' },
							{ contractCategory: { $exists: false } },
						],
					};

			const contract = await Contract.findOne({
				guildId,
				gameId: gameId,
				isActive: true,
				...contractCategoryQuery,
			});

			let isSpecialContract = false;

			if (contract) {
				let matched = false;
				let matchedCoachCity = null;

				if (isCoach) {
					const { matchesCoachContract } = require('../../utils/coachHelper');
					const res = matchesCoachContract(job, mappedStops, contract);
					matched = res.matched;
					matchedCoachCity = res.matchedCity;
				} else {
					const source = job.source_company_name || '';
					const destination = job.destination_company_name || '';
					const contractName = (contract.companyName || '').toLowerCase();
					matched =
						Boolean(contractName) &&
						(source.toLowerCase() === contractName ||
							destination.toLowerCase() === contractName);
				}

				if (matched) {
					isSpecialContract = true;
					await JobHistory.findOneAndUpdate(
						{ guildId, jobId, gameId: gameId, driverId: discordId },
						{ $set: { isSpecialContract: true } },
						{ new: true },
					);

					const embedReport = new EmbedBuilder()
						.setTitle(
							`${isCoach ? '🚌' : '🚛'} Special Contract Started! - Job ${jobId}`,
						)
						.setColor(isCoach ? '#10B981' : 'Yellow')
						.setAuthor({
							name: job.driver.name,
							iconURL: job.driver.avatar_url,
							url: job.driver.public_url,
						})
						.addFields(
							{
								name: isCoach ? '🚌 Driver' : '🚛 Driver',
								value: `<@${discordId}>`,
								inline: true,
							},
							...(isCoach
								? [
										{
											name: '📍 Kota Kontrak Cocok',
											value: matchedCoachCity || (contract.targetCities || []).join(', '),
											inline: true,
										},
										{
											name: '🎫 Layanan Bus',
											value: marketType || 'Coach Job',
											inline: true,
										},
									]
								: [
										{
											name: '🏢 Perusahaan Awal',
											value: job.source_company_name || '-',
											inline: true,
										},
										{
											name: '🏭 Perusahaan Tujuan',
											value: job.destination_company_name || '-',
											inline: true,
										},
									]),
							{
								name: '🗺️ Rute',
								value: `${job.source_city_name} → ${job.destination_city_name} (${job.planned_distance_km} Km)`,
							},
							{
								name: isCoach ? '👥 Penumpang & Stops' : '🧾 Kargo',
								value: isCoach
									? `${totalPassengers} penumpang (${mappedStops.length} pemberhentian)`
									: `${job.cargo_name} (${job.cargo_mass_t} t)`,
								inline: true,
							},
							{
								name: '📆 Dimulai Pada',
								value: `<t:${actualCreatedAt}:F>`,
								inline: true,
							},
							{ name: '🌐 World', value: mapGame(gameId) },
						)
						.setURL(job.public_url)
						.setThumbnail(job.driver.avatar_url)
						.setTimestamp();

					// Menggunakan Optional Chaining yang lebih aman untuk proteksi truk rental (null crash)
					const footerBrand =
						job.vehicle_brand_name ||
						job.vehicle?.model?.brand?.name ||
						'Rental Vehicle';
					const footerModel =
						job.vehicle_model_name ||
						job.vehicle?.vehicle_name ||
						'Quick Job';
					const footerIcon =
						job.vehicle?.model?.brand?.logo_url ||
						'https://i.imgur.com/FljyDVl.png';

					embedReport.setFooter({
						text: `${footerBrand} - ${footerModel}`,
						iconURL: footerIcon,
					});

					if (notifyChannel) {
						await notifyChannel.send({ embeds: [embedReport] });
					}
				}
			}

			// Ambil URL logo jika ada (kalau tidak ada, parameter akan diabaikan)
			const companyLogoUrl = job.company?.avatar
				? `https://cdn.truckyapp.com/${job.company.avatar}`
				: null;

			// Generate Buffer Surat Jalan
			const pdfBuffer = await buildDeliveryOrder(
				job,
				truckyName,
				companyLogoUrl,
			);

			// Siapkan attachment Discord
			const doAttachment = new AttachmentBuilder(pdfBuffer, {
				name: `Delivery-Order-${jobId}-${truckyName}.pdf`,
			});

			// Send embed to User
			const cargoFieldValue = isCoach
				? `${job.cargo_name || 'Passengers'}${totalPassengers > 0 ? ` (${totalPassengers} Pax)` : ''}`
				: `${job.cargo_name} (${job.cargo_mass_t} t)`;

			const userFields = [
				{
					name: isCoach ? '🚏 Terminal Awal' : '🏢 Perusahaan Awal',
					value: job.source_company_name || '-',
					inline: true,
				},
				{
					name: isCoach
						? '🚏 Terminal Tujuan'
						: '🏭 Perusahaan Tujuan',
					value: job.destination_company_name || '-',
					inline: true,
				},
				{
					name: '🗺️ Rute',
					value: `${job.source_city_name} → ${job.destination_city_name} (${job.planned_distance_km} Km)`,
				},
				{
					name: isCoach ? '👥 Penumpang' : '🧾 Kargo',
					value: cargoFieldValue,
					inline: true,
				},
			];

			if (isCoach && mappedStops.length > 0) {
				userFields.push({
					name: '🛑 Pemberhentian (Stops)',
					value: `${mappedStops.length} Titik (${mappedStops.map((s) => s.name).join(' → ')})`,
					inline: false,
				});
			}

			userFields.push(
				{
					name: '📆 Dimulai Pada',
					value: `<t:${actualCreatedAt}:F>`,
				},
				{
					name: '🌐 World',
					value: mapGame(gameId),
				},
			);

			const embedUser = new EmbedBuilder()
				.setTitle(
					`${isCoach ? '🚌' : '🚛'} ${isSpecialContract ? 'Special Contract' : isCoach ? marketType : 'Regular'} Job Started! - Job #${jobId}`,
				)
				.setColor('Green')
				.setDescription(
					`Kami mencatat bahwa Anda telah memulai job ${isSpecialContract ? 'kontrak spesial' : isCoach ? `bus (${marketType})` : 'reguler'}.\n` +
						`Pastikan untuk menyelesaikan job ini untuk mendapatkan reward dan menjaga reputasi Anda!` +
						`\n\n**Detail Job:**`,
				)
				.addFields(userFields)
				.setTimestamp()
				.setThumbnail(message.guild.iconURL({ forceStatic: false }));

			__client__.users
				.send(discordId, { embeds: [embedUser], files: [doAttachment] })
				.catch(() => {});
		} catch (err) {
			console.error('❌ Detect Start Job error:', err);
		}
	},
}).toJSON();

function mapGame(game) {
	if (game === 1 || game === '1') return 'Euro Truck Simulator 2';
	if (game === 2 || game === '2') return 'American Truck Simulator';
	return 'Unknown';
}

function formatMarketType(type) {
	if (!type) return 'Unknown';

	return type
		.split('_')
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1)) // ["External", "Market"]
		.join(' ');
}

function normField(val) {
	return String(val || '')
		.trim()
		.toLowerCase();
}

function isSameOngoingJob(existingJob, incomingJob, incomingCategory) {
	if (!existingJob || !incomingJob) return false;

	const existingCategory =
		existingJob.jobCategory ||
		(normField(existingJob.marketType).startsWith('bus') ? 'coach' : 'truck');

	if (existingCategory !== incomingCategory) return false;

	const oldSrc = normField(existingJob.sourceCity);
	const oldDst = normField(existingJob.destinationCity);
	const newSrc = normField(incomingJob.source_city_name);
	const newDst = normField(incomingJob.destination_city_name);

	if (!oldSrc || !oldDst || !newSrc || !newDst) return false;
	if (oldSrc !== newSrc || oldDst !== newDst) return false;

	if (incomingCategory === 'coach') {
		return true;
	}

	const oldCargo = normField(existingJob.cargoName);
	const newCargo = normField(incomingJob.cargo_name);
	if (!oldCargo || !newCargo || oldCargo !== newCargo) return false;

	const oldSrcComp = normField(existingJob.sourceCompany);
	const newSrcComp = normField(incomingJob.source_company_name);
	if (oldSrcComp && newSrcComp && oldSrcComp !== newSrcComp) return false;

	const oldDstComp = normField(existingJob.destinationCompany);
	const newDstComp = normField(incomingJob.destination_company_name);
	if (oldDstComp && newDstComp && oldDstComp !== newDstComp) return false;

	return true;
}
