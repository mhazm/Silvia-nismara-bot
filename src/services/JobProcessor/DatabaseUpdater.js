const Currency = require('../../models/currency');
const CurrencyHistory = require('../../models/currencyHistory');
const jobHistory = require('../../models/jobHistory');
const Contract = require('../../models/contract');
const Users = require('../../models/Users');
const { invalidateWebSessionCache } = require('../../utils/webCache');
const { recalculateAndSaveDrivingScore } = require('../../utils/drivingScore');
const {
	isCoachJob,
	mapJobStops,
	calcTotalPassengers,
} = require('../../utils/coachHelper');

/**
 * Updates all database records after a job is completed (Currency, JobHistory, Contracts, Users XP).
 */
async function updateDatabase(context, client) {
	const {
		job,
		jobId,
		guildId,
		discordId,
		gameId,
		driver,
		rewardTotal,
		reward,
		cost,
		discount,
		xp,
		penalty,
		finesEvents,
		vehicleStatus,
		fleetDataObj,
		rentPricePerKm,
		rentShareRate,
		marketFuelPricePerL,
		maintenancePenaltyAmount,
		isSpecialContract,
		specialContractMeta,
		eventBoostMeta,
	} = context;

	// 1. UPDATE CURRENCY
	const updatedCurrency = await Currency.findOneAndUpdate(
		{ guildId, userId: discordId },
		{
			$inc: {
				totalNC: rewardTotal,
			},
		},
		{ upsert: true, new: true },
	);
	context.totalCurrency = updatedCurrency ? updatedCurrency.totalNC : 0;

	// 2. CURRENCY HISTORY
	const historyRecords = [];

	if (reward.base > 0 || reward.special > 0) {
		let primaryReason = `Standard Job #${jobId}`;
		if (isSpecialContract) {
			if (specialContractMeta?.forfeitedByRaceMiles) {
				primaryReason = `Special Contract (2x, Bonus Driving Score Grade ${specialContractMeta.forfeitedGrade} tidak aktif: Race Miles) - Job #${jobId}`;
			} else {
				primaryReason = `Special Contract (2x) - Job #${jobId}`;
			}
		}
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: isSpecialContract ? reward.special : reward.base,
			managerId: client.user.id,
			type: 'earn',
			reason: primaryReason,
		});
	}
	if (reward.specialDrivingScore > 0) {
		const scGrade = specialContractMeta?.appliedGrade || '';
		const scExtraPct = Math.round(
			(specialContractMeta?.extraMultiplier || 0) * 100,
		);
		const scGradeLabel = scGrade ? `Grade ${scGrade} (+${scExtraPct}%) ` : '';
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.specialDrivingScore,
			managerId: client.user.id,
			type: 'earn',
			reason: `Bonus Driving Score ${scGradeLabel}Special Contract - Job #${jobId}`,
		});
	}
	if (reward.hardcore > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.hardcore,
			managerId: client.user.id,
			type: 'earn',
			reason: `Hardcore mode bonus - Job #${jobId}`,
		});
	}
	if (reward.event > 0) {
		let eventReason = `NC Boost Event bonus - Job #${jobId}`;
		if (eventBoostMeta) {
			const basePct = Math.round(eventBoostMeta.baseMultiplier * 100);
			if (eventBoostMeta.forfeitedByRaceMiles) {
				eventReason = `NC Boost Event (+${basePct}%, Bonus Driving Score Grade ${eventBoostMeta.forfeitedGrade} tidak aktif: Race Miles) - Job #${jobId}`;
			} else {
				eventReason = `NC Boost Event (+${basePct}%) - Job #${jobId}`;
			}
		}
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.event,
			managerId: client.user.id,
			type: 'earn',
			reason: eventReason,
		});
	}
	if (reward.eventDrivingScore > 0) {
		const evGrade = eventBoostMeta?.appliedGrade || '';
		const evExtraPct = Math.round(
			(eventBoostMeta?.extraMultiplier || 0) * 100,
		);
		const evGradeLabel = evGrade ? `Grade ${evGrade} (+${evExtraPct}%) ` : '';
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.eventDrivingScore,
			managerId: client.user.id,
			type: 'earn',
			reason: `Bonus Driving Score ${evGradeLabel}NC Boost Event - Job #${jobId}`,
		});
	}
	if (reward.userBoost > 0) {
		const multiplierText = reward.userBoostMultiplier
			? ` (x${reward.userBoostMultiplier})`
			: '';
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.userBoost,
			managerId: client.user.id,
			type: 'earn',
			reason: `Personal NC Boost bonus${multiplierText} - Job #${jobId}`,
		});
	}
	if (reward.booster > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.booster,
			managerId: client.user.id,
			type: 'earn',
			reason: `Server Booster bonus - Job #${jobId}`,
		});
	}
	if (reward.nismaraplus > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.nismaraplus,
			managerId: client.user.id,
			type: 'earn',
			reason: `Nismara Plus bonus - Job #${jobId}`,
		});
	}
	if (reward.truckersmp > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.truckersmp,
			managerId: client.user.id,
			type: 'earn',
			reason: `TruckersMP bonus - Job #${jobId}`,
		});
	}
	if (reward.haulmp > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.haulmp,
			managerId: client.user.id,
			type: 'earn',
			reason: `HaulMP bonus - Job #${jobId}`,
		});
	}
	if (cost.rent > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: cost.rent,
			managerId: client.user.id,
			type: 'spend',
			reason: `Vehicle Rental Cost - Job #${jobId}`,
		});
	}
	if (cost.rentShare > 0) {
		const sharePct = Math.round((rentShareRate || 0.25) * 100);
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: cost.rentShare,
			managerId: client.user.id,
			type: 'spend',
			reason: `Vehicle Owner Revenue Share (${sharePct}%) - Job #${jobId}`,
		});
	}
	if (cost.service > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: cost.service,
			managerId: client.user.id,
			type: 'spend',
			reason: `Vehicle Service Cost - Job #${jobId}`,
		});
	}
	if (cost.fuel > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: cost.fuel,
			managerId: client.user.id,
			type: 'spend',
			reason: `Fuel Cost - Job #${jobId}`,
		});
	}
	if (cost.fines > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: cost.fines,
			managerId: client.user.id,
			type: 'spend',
			reason: `Traffic Fines Cost - Job #${jobId}`,
		});
	}
	if (maintenancePenaltyAmount > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: maintenancePenaltyAmount,
			managerId: client.user.id,
			type: 'spend',
			reason: `Vehicle Maintenance Penalty - Job #${jobId}`,
		});
	}
	if (reward.taxAmount > 0) {
		historyRecords.push({
			guildId,
			userId: discordId,
			amount: reward.taxAmount,
			managerId: client.user.id,
			type: 'spend',
			reason: `Income Tax (${(reward.taxRate * 100).toFixed(0)}%) - Job #${jobId}`,
		});
	}

	if (historyRecords.length > 0) {
		await CurrencyHistory.insertMany(historyRecords);
	}

	// 3. JOB HISTORY UPDATE
	const isCoach = isCoachJob(job);
	const mappedStops = mapJobStops(job.stops);
	const totalPassengers = calcTotalPassengers(mappedStops);

	const result = await jobHistory.updateOne(
		{ guildId, jobId: String(jobId), gameId: gameId },
		{
			$set: {
				jobCategory: isCoach ? 'coach' : 'truck',
				stops: mappedStops,
				totalPassengers: totalPassengers,
				statsType: context.formatStatsType(job.stats_type),
				jobStatus: 'COMPLETED',
				distanceKm: job.driven_distance_km ?? 0,
				durationSeconds: job.real_driving_time_seconds ?? 0,
				fuelUsedL: Math.round(Number(job.fuel_used_l || 0) * 10) / 10,
				revenue: rewardTotal ?? 0,
				damage: {
					vehicle: job.vehicle_damage ?? 0,
					trailer: job.trailers_damage ?? 0,
					cargo: job.cargo_damage ?? 0,
				},
				vehicleStatus: vehicleStatus,
				fleet_data: fleetDataObj,
				rentPricePerKm: rentPricePerKm,
				rentShareRate: rentShareRate || 0,
				marketFuelPricePerL: marketFuelPricePerL,
				nc: reward,
				drivingScoreBonusMeta: {
					specialGrade: specialContractMeta?.appliedGrade || null,
					specialPercent: specialContractMeta?.extraMultiplier
						? Math.round(specialContractMeta.extraMultiplier * 100)
						: 0,
					specialForfeitedGrade: specialContractMeta?.forfeitedByRaceMiles
						? specialContractMeta.forfeitedGrade || null
						: null,
					eventGrade: eventBoostMeta?.appliedGrade || null,
					eventPercent: eventBoostMeta?.extraMultiplier
						? Math.round(eventBoostMeta.extraMultiplier * 100)
						: 0,
					eventForfeitedGrade: eventBoostMeta?.forfeitedByRaceMiles
						? eventBoostMeta.forfeitedGrade || null
						: null,
				},
				ncCost: cost,
				tax: {
					rate: reward.taxRate || 0,
					amount: reward.taxAmount || 0,
				},
				fines_events: finesEvents,
				discount: discount,
				xp: xp,
				maintenance_penalty: maintenancePenaltyAmount || 0,
				penalty: penalty,
				lateDelivery: Boolean(job.late_delivery),
				maxSpeedKmh: Number(job.max_speed_kmh || 0),
				averageSpeedKmh: Number(job.average_speed_kmh || 0),
				speeding: Boolean(job.speeding),
				totalSpeedingTime: Number(job.total_speeding_time || 0),
				autoPark: Boolean(job.auto_park),
				status: 'completed',
				completedAt: new Date(job.completed_at),
				updatedAt: new Date(),
			},
			$unset: { lockId: '', lockedAt: '' },
		},
	);

	if (result.matchedCount === 0) {
		console.error('❌ Final update FAILED - No document matched');
	} else {
		console.log(
			'Job history updated:',
			result.modifiedCount > 0 || result.nModified === 1,
		);
	}

	// 4. CONTRACT COMPLETION (Special Contract — Truck & Coaches terpisah per contractCategory)
	// Gunakan murni NC Special Contract (Base 2x + Bonus Driving Score Kontrak) agar ranking adil
	// tanpa dipengaruhi bonus Nismara+, Server Booster, Hardcore, Event Boost, atau Personal Boost.
	if (isSpecialContract === true) {
		const nc =
			Number(reward.special || 0) + Number(reward.specialDrivingScore || 0);
		const distance = job.driven_distance_km ?? 0;
		const mass = isCoach ? 0 : (job.cargo_mass_t ?? 0);
		const pax = isCoach ? totalPassengers : 0;
		const targetGameId = String(gameId);
		const driverId = driver?.userId || discordId;
		const categoryFilter = isCoach
			? { contractCategory: 'coach' }
			: {
					$or: [
						{ contractCategory: 'truck' },
						{ contractCategory: { $exists: false } },
					],
				};

		await Contract.updateOne(
			{ guildId, gameId: targetGameId, isActive: true, ...categoryFilter },
			{
				$inc: {
					completedContracts: 1,
					totalNCEarned: nc,
					totalDistance: distance,
					totalMass: mass,
					totalPassengers: pax,
				},
			},
		);

		const contributorUpdate = await Contract.updateOne(
			{
				guildId,
				gameId: targetGameId,
				isActive: true,
				...categoryFilter,
				'contributors.driverId': driverId,
			},
			{
				$inc: {
					'contributors.$.jobs': 1,
					'contributors.$.totalNC': nc,
					'contributors.$.totalDistance': distance,
					'contributors.$.totalMass': mass,
					'contributors.$.totalPassengers': pax,
				},
			},
		);

		if (contributorUpdate.modifiedCount === 0) {
			await Contract.updateOne(
				{ guildId, gameId: targetGameId, isActive: true, ...categoryFilter },
				{
					$push: {
						contributors: {
							driverId: driverId,
							jobs: 1,
							totalNC: nc,
							totalDistance: distance,
							totalMass: mass,
							totalPassengers: pax,
						},
					},
				},
			);
		}
	}

	// 5. USER XP & LEVEL
	const updatedUser = await Users.findOneAndUpdate(
		{ discordId: discordId },
		{ $inc: { xp: xp.total } },
		{ new: true },
	);

	if (!updatedUser) {
		console.log(`User ${discordId} belum terdaftar di website`);
	} else {
		const xpMultiplier = 500;
		const newLevel =
			Math.floor(Math.sqrt((updatedUser.xp || 0) / xpMultiplier)) + 1;

		if (updatedUser.level !== newLevel) {
			await Users.updateOne(
				{ _id: updatedUser._id },
				{ $set: { level: newLevel } },
			);
			console.log(`Selamat! ${discordId} naik ke level ${newLevel}`);
			context.levelUp = newLevel;
		}
		await invalidateWebSessionCache(updatedUser._id, discordId);
		console.log(
			`✨ Driver ${context.truckyName} mendapatkan ${xp.total} XP!`,
		);
	}

	// 5b. AUTO-RECALCULATE DRIVING SCORE (Opsi B Hybrid)
	try {
		const scoreResult = await recalculateAndSaveDrivingScore(discordId);
		if (scoreResult) {
			context.drivingScore = scoreResult;
		}
	} catch (dsErr) {
		console.error('❌ Gagal memperbarui Driving Score:', dsErr.message);
	}

	try {
		const webUrl =
			process.env.WEB_URL || 'https://transport.nismara.web.id';
		const secret = process.env.NISMARA_SECRET_API;
		const passRes = await fetch(`${webUrl}/api/season-pass/add-xp`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'x-bot-secret': secret,
			},
			body: JSON.stringify({
				discordId: discordId,
				xpAmount: xp.total, // Menggunakan total XP dari kalkulasi job
				reason: `Job #${jobId} (${job.driven_distance_km || 0} km)`,
			}),
		});
		const passData = await passRes.json();
		if (passData.success && passData.data) {
			context.seasonPass = passData.data; // Menyimpan info level & XP untuk embed
			console.log(
				`🏆 Season Pass XP added for ${discordId}: +${passData.data.xpAdded} XP (Level ${passData.data.currentLevel})`,
			);
		}
	} catch (err) {
		console.error('❌ Gagal menambahkan Season Pass XP:', err.message);
	}

	// 7. STORING UNIT DM REMINDER (Non-blocking): jika jobId terdaftar pada order Storing in_transit
	try {
		const mongoose = require('mongoose');
		const storingOrder = await mongoose.connection.db
			.collection('fleetmaintenanceorders')
			.findOne({
				'storing.truckyJobId': String(jobId),
				status: 'storing_in_transit',
			});

		if (storingOrder && storingOrder.storing?.claimedByDiscordId && client?.users) {
			const crewDiscordId = String(storingOrder.storing.claimedByDiscordId);
			const spk = storingOrder.storing.spkNumber || String(storingOrder._id);
			const webUrl =
				process.env.WEB_URL || 'https://transport.nismara.web.id';
			const dest = storingOrder.storing.dispatchToCity || job.destination_city_name || '-';
			const crewUser = await client.users.fetch(crewDiscordId).catch(() => null);
			if (crewUser) {
				await crewUser
					.send(
						`Pengiriman Storing **${spk}** (Job \`#${jobId}\` tujuan **${dest}**) telah selesai di Trucky!\n` +
							`Silakan buka Portal Divisi Storing Unit untuk menekan tombol **Konfirmasi Sudah Sampai**, mencairkan upah Anda, dan memulai pengerjaan servis armada:\n` +
							`${webUrl}/dashboard/storing`,
					)
					.catch(() => null);
			}
		}
	} catch (storingErr) {
		console.error('❌ Gagal mengirim DM pengingat Storing:', storingErr.message);
	}

	return context;
}

module.exports = { updateDatabase };
