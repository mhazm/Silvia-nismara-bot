const Cargo = require('../../models/cargo');
const Contract = require('../../models/contract');
const jobHistory = require('../../models/jobHistory');
const SpecialContractHistory = require('../../models/specialContractHistory');
const NCEvent = require('../../models/ncevent');
const {
	isCoachJob,
	getCoachCargoKey,
	mapJobStops,
	calcTotalPassengers,
	matchesCoachContract,
} = require('../../utils/coachHelper');
const {
	evaluateNcEventForJob,
	isRealMilesStatsType,
} = require('../../utils/ncEventHelper');

/**
 * Calculates all rewards (NC) for the completed job.
 */
async function calculateRewards(context, client, message) {
	const {
		job,
		userData,
		discordId,
		guildId,
		jobId,
		gameId,
		gameName,
		driverJob,
		cost,
	} = context;
	const km = Number(job.driven_distance_km || 0);
	const now = new Date();
	const isCoach = isCoachJob(job);
	const cargoLookupId = isCoach ? getCoachCargoKey(job) : job.cargo_id;

	const cargoData = await Cargo.findOne({
		in_game_id: cargoLookupId,
		game_id: job.game_id,
	})
		.select('name price_per_km price_per_km_with_market_change')
		.lean();

	const cargoPrice =
		driverJob.lockedCargoPrice ||
		cargoData?.price_per_km_with_market_change ||
		(isCoach ? 2.0 : 1);
	const cargoRevenue = Math.round(km * cargoPrice);

	console.log(
		`📦 Cargo Data: ${cargoData?.name} | Price per km: ${cargoPrice} | Cargo Revenue: ${cargoRevenue}`,
	);

	const rewardKm = Math.round(km * 0.2);
	const rewardJob = Math.round(rewardKm + cargoRevenue);

	console.log(
		`💰 Reward Job: +${rewardJob} | Reward Km: ${rewardKm} | Cargo Revenue: ${cargoRevenue}`,
	);

	// 1. SPECIAL CONTRACT CHECK (Truck & Coaches)
	const activeSC = await jobHistory.findOne({
		guildId,
		driverId: discordId,
		jobId: String(jobId),
		gameId: gameId,
		isSpecialContract: true,
	});

	const mappedStops = isCoach ? mapJobStops(job.stops) : [];
	const totalPassengers = isCoach
		? calcTotalPassengers(mappedStops) || Number(driverJob?.totalPassengers || 0)
		: 0;

	const categoryFilter = isCoach
		? { contractCategory: 'coach' }
		: {
				$or: [
					{ contractCategory: 'truck' },
					{ contractCategory: { $exists: false } },
				],
			};

	const activeContractDoc = await Contract.findOne({
		guildId,
		gameId: String(gameId),
		isActive: true,
		...categoryFilter,
	}).lean();

	let qualifiesForSC = Boolean(activeSC && activeSC.jobId === String(jobId));

	// Untuk Coach: jika belum ditandai di start (atau ada minPassengers), cek kontrak coach aktif di saat selesai
	if (isCoach && activeContractDoc) {
		if (!qualifiesForSC) {
			const check = matchesCoachContract(job, mappedStops, activeContractDoc);
			if (check.matched) {
				qualifiesForSC = true;
			}
		}
		const minPax = Number(activeContractDoc.minPassengers || 0);
		if (qualifiesForSC && minPax > 0 && totalPassengers < minPax) {
			qualifiesForSC = false;
			console.log(
				`🚌 Coach job #${jobId} tidak memenuhi minPassengers (${totalPassengers}/${minPax}) untuk Special Contract.`,
			);
		}
	}

	if (qualifiesForSC) {
		context.isSpecialContract = true;

		// Evaluasi Extra Bonus Driving Score Grade A (+10%) & Grade S (+20%) pada Special Contract
		const dsBonus = activeContractDoc?.drivingScoreBonus || {};
		const bonusEnabled =
			dsBonus.enabled !== undefined ? Boolean(dsBonus.enabled) : true;
		const requireRealMiles =
			dsBonus.requireRealMiles !== undefined
				? Boolean(dsBonus.requireRealMiles)
				: true;
		const gradeABonus = Math.max(0, Number(dsBonus.gradeABonus ?? 0.1));
		const gradeSBonus = Math.max(0, Number(dsBonus.gradeSBonus ?? 0.2));

		const isRealMiles = isRealMilesStatsType(job.stats_type);
		const isRankedActive = userData?.drivingScore?.status === 'active';
		const driverGrade = isRankedActive
			? String(userData?.drivingScore?.grade || '').toUpperCase()
			: null;

		let extraMultiplier = 0;
		let appliedGrade = null;
		let forfeitedByRaceMiles = false;
		let forfeitedGrade = null;

		const potentialBonus =
			driverGrade === 'S'
				? gradeSBonus
				: driverGrade === 'A'
					? gradeABonus
					: 0;

		if (bonusEnabled && potentialBonus > 0) {
			if (requireRealMiles && !isRealMiles) {
				forfeitedByRaceMiles = true;
				forfeitedGrade = driverGrade;
			} else {
				extraMultiplier = potentialBonus;
				appliedGrade = driverGrade;
			}
		}

		const baseMultiplier = 2;
		const totalMultiplier = Number((baseMultiplier + extraMultiplier).toFixed(4));
		const baseSpecialAmount = Math.round(rewardJob * baseMultiplier);
		const totalSpecialAmount = Math.round(rewardJob * totalMultiplier);
		const gradeBonusAmount = Math.max(0, totalSpecialAmount - baseSpecialAmount);

		context.reward.special = baseSpecialAmount;
		context.reward.specialDrivingScore = gradeBonusAmount;
		context.specialContractMeta = {
			contractName: activeContractDoc?.contractName || null,
			baseMultiplier,
			extraMultiplier,
			totalMultiplier,
			appliedGrade,
			forfeitedByRaceMiles,
			forfeitedGrade,
			baseSpecialAmount,
			gradeBonusAmount,
		};

		if (activeSC) {
			activeSC.active = false;
			await activeSC.save();
		} else {
			await jobHistory.updateOne(
				{ guildId, driverId: discordId, jobId: String(jobId), gameId: gameId },
				{ $set: { isSpecialContract: true } },
			);
		}

		await SpecialContractHistory.create({
			guildId,
			driverId: discordId,
			jobId,
			gameId: gameId,
			contractCategory: isCoach ? 'coach' : 'truck',
			destination: isCoach
				? job.destination_city_name || ''
				: job.destination_company_name || '',
			source: isCoach
				? job.source_city_name || ''
				: job.source_company_name || '',
			distanceKm: km,
			ncEarned: totalSpecialAmount,
			revenue: job.revenue ?? 0,
			cargoName: isCoach ? job.market || 'Coach Job' : job.cargo_name,
			cargoMass: isCoach ? 0 : (job.cargo_mass_t ?? 0),
			totalPassengers: isCoach ? totalPassengers : 0,
			rating: job.delivery_rating_details?.rating ?? 0,
			completedAt: new Date(),
		});

		const scGradeLog = appliedGrade
			? ` (Base 2x: +${baseSpecialAmount} NC | Driving Score Grade ${appliedGrade} +${Math.round(extraMultiplier * 100)}%: +${gradeBonusAmount} NC)`
			: forfeitedByRaceMiles
				? ` (2x: +${baseSpecialAmount} NC • Extra Grade ${forfeitedGrade} hangus: Race Miles)`
				: ` (2x: +${baseSpecialAmount} NC)`;
		console.log(
			`⭐ Special Contract ${isCoach ? 'Coaches' : 'Truck'} ${gameName} Detected${scGradeLog}`,
		);
	}

	// 2. BASE NC
	if (!context.isSpecialContract) {
		context.reward.base = Math.round(rewardJob);
		console.log(`💰 Base NC Earned: +${context.reward.base}`);
	}

	// 3. HARDCORE BONUS
	const isHardcore =
		(job.realistic_ldb_points && job.realistic_ldb_points > 0) ||
		(job.realistic_leaderboard && job.realistic_leaderboard == true);

	if (isHardcore) {
		let bonusMultiplier = 0;
		const rating = job.delivery_rating_details?.rating ?? 0;

		if (rating >= 4) {
			bonusMultiplier = 1.0;
		} else if (rating >= 3) {
			bonusMultiplier = 0.6;
		} else if (rating >= 2) {
			bonusMultiplier = 0.4;
		} else {
			bonusMultiplier = 0.2;
		}

		context.reward.hardcore = Math.round(rewardJob * bonusMultiplier);
		await jobHistory.findOneAndUpdate(
			{ guildId, jobId, gameId },
			{
				$set: {
					isHardcore: true,
					hardcoreRating: rating,
				},
			},
		);
		console.log(
			`🔥 Hardcore Bonus (Rating: ${rating}, x${bonusMultiplier}): +${context.reward.hardcore}`,
		);
	}

	// 4. EVENT MULTIPLIER (mendukung multi-event, filter divisi Truck/Coaches, & Tiered Driving Score Grade A/S)
	const activeEvents = await NCEvent.find({
		guildId,
		isActive: true,
		endAt: { $gt: now },
	}).lean();

	if (activeEvents.length > 0) {
		const evaluation = evaluateNcEventForJob(activeEvents, {
			gameId,
			gameMode: driverJob.gameMode || 'sp',
			isCoach,
			statsType: job.stats_type,
			drivingScore: userData?.drivingScore || null,
		});

		if (evaluation) {
			const {
				event: matchedEvent,
				baseMultiplier,
				extraMultiplier,
				totalMultiplier,
				appliedGrade,
				forfeitedByRaceMiles,
				forfeitedGrade,
			} = evaluation;

			context.isActiveEvent = true;
			const baseEventAmount = Math.round(rewardJob * baseMultiplier);
			const totalEventAmount = Math.round(rewardJob * totalMultiplier);
			const gradeBonusAmount = Math.max(0, totalEventAmount - baseEventAmount);

			context.reward.event = baseEventAmount;
			context.reward.eventDrivingScore = gradeBonusAmount;
			context.eventBoostMeta = {
				eventId: matchedEvent._id,
				eventName: matchedEvent.nameEvent,
				jobCategory: matchedEvent.jobCategory || 'all',
				baseMultiplier,
				extraMultiplier,
				totalMultiplier,
				appliedGrade,
				forfeitedByRaceMiles,
				forfeitedGrade,
				baseEventAmount,
				gradeBonusAmount,
			};

			// 🔹 Tambahkan / Update Partisipan di Database secara atomik (anti race-condition)
			const participantUpdate = await NCEvent.updateOne(
				{ _id: matchedEvent._id, 'participants.discordId': discordId },
				{
					$inc: {
						'participants.$.totalEarned': totalEventAmount,
						'participants.$.jobsCount': 1,
						'participants.$.gradeBonusEarned': gradeBonusAmount,
					},
				},
			);

			if (participantUpdate.matchedCount === 0) {
				const pushRes = await NCEvent.updateOne(
					{
						_id: matchedEvent._id,
						'participants.discordId': { $ne: discordId },
					},
					{
						$push: {
							participants: {
								discordId: discordId,
								totalEarned: totalEventAmount,
								jobsCount: 1,
								gradeBonusEarned: gradeBonusAmount,
								joinedAt: new Date(),
							},
						},
					},
				);

				// Fallback jika concurrent job lain baru saja melakukan $push untuk discordId yang sama
				if (pushRes.modifiedCount === 0) {
					await NCEvent.updateOne(
						{ _id: matchedEvent._id, 'participants.discordId': discordId },
						{
							$inc: {
								'participants.$.totalEarned': totalEventAmount,
								'participants.$.jobsCount': 1,
								'participants.$.gradeBonusEarned': gradeBonusAmount,
							},
						},
					);
				}
			}

			const gradeLog = appliedGrade
				? ` | Driving Score Grade ${appliedGrade} (+${Math.round(extraMultiplier * 100)}%): +${gradeBonusAmount} NC`
				: forfeitedByRaceMiles
					? ` (Extra Grade ${forfeitedGrade} hangus: bukan Real Miles)`
					: '';
			console.log(
				`🎉 Event NC Boost "${matchedEvent.nameEvent}" aktif → Base +${Math.round(baseMultiplier * 100)}%: +${baseEventAmount} NC${gradeLog}`,
			);
		} else {
			console.log(
				'NC event active but job not eligible (Game/Type/Category mismatch).',
			);
		}
	} else {
		console.log('No NC event active.');
	}

	// 5. INDIVIDUAL USER NC BOOST
	context.reward.userBoost = 0;
	if (
		userData &&
		userData.ncBoost?.active &&
		userData.ncBoost.expiredAt &&
		userData.ncBoost.expiredAt > now
	) {
		const boostMultiplier = Number(userData.ncBoost.multiplier || 0);
		if (boostMultiplier > 0) {
			context.reward.userBoost = Math.round(rewardJob * boostMultiplier);
			context.reward.userBoostMultiplier = boostMultiplier;
			context.isDriverUserBoost = true;
			const voucherName =
				userData.ncBoost.voucherTitle ||
				userData.ncBoost.voucherCode ||
				'Personal Boost';
			console.log(
				`🚀 Individual NC Boost Detected (${voucherName}, x${boostMultiplier}) → +${context.reward.userBoost} NC`,
			);
		}
	}

	// 6. BOOSTER NC BONUS
	try {
		const member = await message.guild.members.fetch(discordId);
		const isBoosting = member.premiumSinceTimestamp !== null;
		let bonusBooster = 0;

		if (km > 5000) bonusBooster = 600;
		else if (km > 4000) bonusBooster = 500;
		else if (km > 3000) bonusBooster = 400;
		else if (km > 2000) bonusBooster = 300;
		else if (km > 1000) bonusBooster = 200;
		else if (km > 150) bonusBooster = 100;

		if (isBoosting) {
			context.isDriverBooster = true;
			context.reward.booster = Math.round(rewardJob * 0.3 + bonusBooster);
			console.log(
				`💎 Server Booster Detected → +${context.reward.booster} NC`,
			);
		}
	} catch (error) {
		console.log(`⚠️ Gagal mengecek status booster untuk user ${discordId}`);
	}

	// 7. NISMARA PLUS BONUS
	if (
		userData &&
		userData.nismaraplus?.status &&
		userData.nismaraplus.expiredAt > now
	) {
		let bonusPlus = 0;
		if (km > 5000) bonusPlus = 600;
		else if (km > 4000) bonusPlus = 500;
		else if (km > 3000) bonusPlus = 400;
		else if (km > 2000) bonusPlus = 300;
		else if (km > 1000) bonusPlus = 200;
		else if (km > 150) bonusPlus = 100;

		context.reward.nismaraplus = Math.round(rewardJob * 0.3 + bonusPlus);
		context.isDriverNismaraPlus = true; // Just setting it loosely
		console.log(
			`💜 Nismara Plus Detected → +${context.reward.nismaraplus} NC`,
		);
	}

	// 8. BONUS TRUCKERSMP PLAYERS
	context.reward.truckersmp = 0;
	if (
		userData &&
		userData.isTmpDriver &&
		job.game_mode?.toLowerCase() === 'truckersmp'
	) {
		const vehicleDmg = job.vehicle_damage ?? 0;
		const trailerDmg = job.trailers_damage ?? 0;
		const cargoDmg = job.cargo_damage ?? 0;

		let bonusMultiplier = 0.5; // Default 50%
		if (vehicleDmg < 11 && trailerDmg < 8 && cargoDmg < 6) {
			bonusMultiplier = 1.0; // 100%
		}

		context.reward.truckersmp = Math.round(rewardJob * bonusMultiplier);
		context.isDriverTruckersmp = true;
		console.log(
			`🌐 TruckersMP Bonus Detected (${bonusMultiplier * 100}%) → +${context.reward.truckersmp} NC`,
		);
	}

	// 8b. BONUS HAULMP PLAYERS (Proteksi: Hanya jika isHaulmpDriver terverifikasi)
	context.reward.haulmp = 0;
	if (
		userData &&
		userData.isHaulmpDriver &&
		job.game_mode?.toLowerCase() === 'haulmp'
	) {
		const vehicleDmg = job.vehicle_damage ?? 0;
		const trailerDmg = job.trailers_damage ?? 0;
		const cargoDmg = job.cargo_damage ?? 0;

		let bonusMultiplier = 0.5; // Default 50%
		if (vehicleDmg < 11 && trailerDmg < 8 && cargoDmg < 6) {
			bonusMultiplier = 1.0; // 100%
		}

		context.reward.haulmp = Math.round(rewardJob * bonusMultiplier);
		context.isDriverHaulmp = true;
		console.log(
			`🚛 HaulMP Bonus Detected (${bonusMultiplier * 100}%) → +${context.reward.haulmp} NC`,
		);
	}

	// 9. TOTAL NC CALCULATION & TAXES
	const subTotal = Math.round(
		context.reward.base +
			context.reward.special +
			(context.reward.specialDrivingScore || 0) +
			context.reward.hardcore +
			context.reward.event +
			(context.reward.eventDrivingScore || 0) +
			(context.reward.userBoost || 0) +
			context.reward.truckersmp +
			(context.reward.haulmp || 0),
	);

	let taxRate = 0.05;
	if (subTotal >= 30000) taxRate = 0.2;
	else if (subTotal >= 20000) taxRate = 0.15;
	else if (subTotal >= 10000) taxRate = 0.1;
	else if (subTotal >= 5000) taxRate = 0.07;

	context.reward.taxRate = taxRate;
	context.reward.taxAmount = Math.round(subTotal * taxRate);
	const afterTax = subTotal - context.reward.taxAmount;

	// 9b. BAGI HASIL PEMILIK ARMADA (Rental 25%, Company 20% dari afterTax; tidak memotong Nismara+ / Server Booster)
	let rentShareRate = 0;
	if (context.vehicleStatus === 'Rental') {
		rentShareRate = 0.25;
	} else if (context.vehicleStatus === 'Company') {
		rentShareRate = 0.2;
	}
	context.rentShareRate = rentShareRate;
	context.cost.rentShare =
		rentShareRate > 0 ? Math.round(afterTax * rentShareRate) : 0;
	if (context.cost.rentShare > 0) {
		context.cost.total = Math.round(
			(context.cost.rent || 0) +
				context.cost.rentShare +
				(context.cost.service || 0) +
				(context.cost.fuel || 0) +
				(context.cost.fines || 0) -
				(context.discount?.total || 0),
		);
	}

	context.reward.total = Math.round(
		afterTax + context.reward.booster + context.reward.nismaraplus,
	);

	if (context.isFleetMaintenancePenalty) {
		context.maintenancePenaltyAmount = Math.round(
			context.reward.total * 0.5,
		);
		context.reward.total -= context.maintenancePenaltyAmount;
	}

	const rewardTotal = Math.round(context.reward.total - cost.total);
	context.rewardTotal = rewardTotal; // store for further usage

	console.log('--------------------------------------');
	console.log(`🏦 FINAL NC FOR JOB #${jobId} | ${gameName}`);
	console.log(`Cargo Name : ${cargoData?.name ? cargoData.name : 'N/A'}`);
	console.log(`Cargo Price : ${cargoPrice}`);
	console.log(`Cargo Earned : ${cargoRevenue}`);
	console.log('--------------------------------------');
	console.log(`Base     : ${context.reward.base}`);
	console.log(`Special  : ${context.reward.special}`);
	console.log(`Special Driving Score : ${context.reward.specialDrivingScore || 0}`);
	console.log(`Hardcore : ${context.reward.hardcore}`);
	console.log(`Event    : ${context.reward.event}`);
	console.log(`Event Driving Score   : ${context.reward.eventDrivingScore || 0}`);
	console.log(`User Boost : ${context.reward.userBoost}`);
	console.log(`TruckersMP  : ${context.reward.truckersmp}`);
	console.log(`HaulMP      : ${context.reward.haulmp}`);
	console.log(`Booster  : ${context.reward.booster}`);
	console.log(`Nismara Plus  : ${context.reward.nismaraplus}`);
	console.log(`TOTAL EARNED : ${context.reward.total}`);
	console.log(`--------------------------------------`);
	console.log(`Diskon Insurance  : ${context.discount.insurance}`);
	console.log(`Diskon Nismara Plus  : ${context.discount.nismaraplus}`);
	console.log(`TOTAL DISCOUNT : ${context.discount.total}`);
	console.log(`--------------------------------------`);
	console.log(`Rental   : ${cost.rent}`);
	console.log(
		`Rent Share (${((context.rentShareRate || 0) * 100).toFixed(0)}%) : ${cost.rentShare || 0}`,
	);
	console.log(`Service  : ${cost.service}`);
	console.log(`Fuel     : ${cost.fuel}`);
	console.log(`Fines    : ${cost.fines}`);
	console.log(`TOTAL COST : ${cost.total}`);
	console.log(`--------------------------------------`);
	console.log(
		`Maintenance Penalty : ${context.maintenancePenaltyAmount || 0}`,
	);
	console.log(
		`Tax (${(context.reward.taxRate * 100).toFixed(0)}%) : ${context.reward.taxAmount}`,
	);
	console.log(`TOTAL NC : ${rewardTotal}`);
	console.log(`--------------------------------------`);

	return context;
}

module.exports = { calculateRewards };
