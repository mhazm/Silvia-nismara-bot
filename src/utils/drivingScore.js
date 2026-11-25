const jobHistory = require('../models/jobHistory');
const Users = require('../models/Users');

const MIN_JOBS_FOR_RANK = 5;
const ROLLING_WINDOW_DAYS = 30;
const ACTIVE_SAMPLE_LIMIT = 30;
const FALLBACK_SAMPLE_LIMIT = 25;

function round1(n) {
	return Math.round((Number(n) || 0) * 10) / 10;
}

function round2(n) {
	return Math.round((Number(n) || 0) * 100) / 100;
}

function scoreToGrade(score) {
	if (score >= 97) return 'S';
	if (score >= 88) return 'A';
	if (score >= 76) return 'B';
	if (score >= 60) return 'C';
	return 'D';
}

/**
 * Pure Driving Score calculator (Opsi B — setara Truck & Coaches, bebas bug ghost cancel, anti-exploit Traffic Offence).
 * 4 Pilar Utama (100%):
 *  - Safety & Damage Control (40%) — toleransi SP (10%) vs TMP/HaulMP (20%); Coaches fokus ke vehicle damage
 *  - Speed Discipline (30%) — statsType (Real Miles vs Race Miles vs Invalid) + penalty.speed
 *  - Clean & On-Time Delivery (25%) — zero system penalty, zero cargo damage, & lateDelivery === false
 *  - Traffic Compliance (5%) — fines_events per 1.000 km (bobot ringan agar tidak mudah dicurangi via setting Traffic Offence)
 *  + Hardcore Skill Bonus (maks +2.5 poin, cap total 100)
 */
function computeDrivingScoreFromJobs(jobs) {
	const n = Array.isArray(jobs) ? jobs.length : 0;
	if (n === 0) return null;

	let safetySum = 0;
	let speedSum = 0;
	let cleanSum = 0;
	let totalFines = 0;
	let totalKm = 0;
	let hcCount = 0;
	let hcRatingSum = 0;
	let dmgVehSum = 0;
	let dmgCargoSum = 0;
	let truckJobsCount = 0;
	let realMilesCount = 0;
	let onTimeTracked = 0;
	let onTimePassed = 0;

	for (const j of jobs) {
		const isCoach =
			j.jobCategory === 'coach' ||
			String(j.marketType || '').toLowerCase().startsWith('bus') ||
			String(j.statsType || '').toLowerCase().startsWith('coaches');
		const isMp = /tmp|truckersmp|haulmp/i.test(String(j.gameMode || ''));
		const tolFactor = isMp ? 0.65 : 1.0;

		const dmgV = Number(j.damage?.vehicle || 0);
		const dmgT = Number(j.damage?.trailer || 0);
		const dmgC = Number(j.damage?.cargo || 0);

		dmgVehSum += dmgV;
		if (!isCoach) {
			dmgCargoSum += dmgC;
			truckJobsCount++;
		}

		// 1. Safety & Damage (40%)
		const jobDmgPenalty = isCoach
			? dmgV * 3.5 * tolFactor
			: (dmgV * 2.0 + dmgT * 2.0 + dmgC * 6.0) * tolFactor;
		safetySum += Math.max(0, 100 - jobDmgPenalty);

		// 2. Speed Discipline (25%)
		const st = String(j.statsType || '').toLowerCase();
		let jobSpeed = 100;
		if (st.includes('invalid')) {
			jobSpeed = 0;
		} else if (st.includes('race')) {
			jobSpeed = 35;
		} else {
			realMilesCount++;
			if (Number(j.penalty?.speed || 0) > 0) {
				jobSpeed = 65;
			}
		}
		speedSum += jobSpeed;

		// 3. Traffic Compliance (20%)
		totalFines += Array.isArray(j.fines_events) ? j.fines_events.length : 0;
		totalKm += Math.max(50, Number(j.distanceKm || 0));

		// 4. Clean & On-Time Delivery (15%)
		let jobClean = 100;
		if (Number(j.penalty?.total || 0) > 0) jobClean -= 60;
		if (!isCoach && dmgC > 0) jobClean -= 40;
		if (isCoach && dmgV > (isMp ? 12 : 6)) jobClean -= 40;
		if (typeof j.lateDelivery === 'boolean') {
			onTimeTracked++;
			if (j.lateDelivery) {
				jobClean -= 30;
			} else {
				onTimePassed++;
			}
		}
		cleanSum += Math.max(0, jobClean);

		// Hardcore Bonus tracker
		if (j.isHardcore === true) {
			hcCount++;
			hcRatingSum += Number(j.hardcoreRating || 0);
		}
	}

	const safety = safetySum / n;
	const speed = speedSum / n;
	const finesPer1000Km = (totalFines / Math.max(1000, totalKm)) * 1000;
	const traffic = Math.max(0, Math.min(100, 100 - finesPer1000Km * 22));
	const clean = cleanSum / n;

	const hcRatio = hcCount / n;
	const avgHcRating = hcCount > 0 ? hcRatingSum / hcCount : 0;
	const hardcoreBonus = Math.min(
		2.5,
		hcRatio * 1.5 + (avgHcRating / 5) * 1.0 * Math.min(1, hcRatio * 2),
	);

	const rawScore =
		safety * 0.4 +
		speed * 0.3 +
		clean * 0.25 +
		traffic * 0.05 +
		hardcoreBonus;
	const score = round1(Math.max(0, Math.min(100, rawScore)));
	const grade = scoreToGrade(score);

	return {
		score,
		grade,
		sampleSize: n,
		breakdown: {
			safety: round1(safety),
			speed: round1(speed),
			traffic: round1(traffic),
			clean: round1(clean),
			hardcoreBonus: round1(hardcoreBonus),
			avgDamageVehicle: round2(dmgVehSum / n),
			avgDamageCargo: truckJobsCount > 0 ? round2(dmgCargoSum / truckJobsCount) : 0,
			realMilesRate: round1((realMilesCount / n) * 100),
			finesPer1000Km: round2(finesPer1000Km),
			onTimeRate:
				onTimeTracked > 0 ? round1((onTimePassed / onTimeTracked) * 100) : 100,
		},
	};
}

/**
 * Recalculates a driver's Driving Score (Opsi B Hybrid) and persists it to Users.drivingScore.
 */
async function recalculateAndSaveDrivingScore(discordId) {
	if (!discordId) return null;
	const idStr = String(discordId);
	const cutoff30d = new Date(
		Date.now() - ROLLING_WINDOW_DAYS * 24 * 60 * 60 * 1000,
	);

	const completedJobs = await jobHistory
		.find({
			driverId: idStr,
			jobStatus: 'COMPLETED',
		})
		.sort({ completedAt: -1, createdAt: -1 })
		.limit(ACTIVE_SAMPLE_LIMIT)
		.lean();

	const recent30dJobs = completedJobs.filter(
		(j) => new Date(j.completedAt || j.createdAt) >= cutoff30d,
	);

	let drivingScoreDoc;

	if (recent30dJobs.length >= MIN_JOBS_FOR_RANK) {
		const res = computeDrivingScoreFromJobs(
			recent30dJobs.slice(0, ACTIVE_SAMPLE_LIMIT),
		);
		drivingScoreDoc = {
			score: res.score,
			grade: res.grade,
			status: 'active',
			sampleSize: res.sampleSize,
			recent30dJobs: recent30dJobs.length,
			breakdown: res.breakdown,
			updatedAt: new Date(),
		};
	} else if (completedJobs.length >= MIN_JOBS_FOR_RANK) {
		const res = computeDrivingScoreFromJobs(
			completedJobs.slice(0, FALLBACK_SAMPLE_LIMIT),
		);
		drivingScoreDoc = {
			score: res.score,
			grade: res.grade,
			status: 'inactive',
			sampleSize: res.sampleSize,
			recent30dJobs: recent30dJobs.length,
			breakdown: res.breakdown,
			updatedAt: new Date(),
		};
	} else {
		drivingScoreDoc = {
			score: null,
			grade: 'UNRANKED',
			status: 'calibrating',
			sampleSize: completedJobs.length,
			recent30dJobs: recent30dJobs.length,
			breakdown: {
				safety: 0,
				speed: 0,
				traffic: 0,
				clean: 0,
				hardcoreBonus: 0,
				avgDamageVehicle: 0,
				avgDamageCargo: 0,
				realMilesRate: 0,
				finesPer1000Km: 0,
				onTimeRate: 100,
			},
			updatedAt: new Date(),
		};
	}

	await Users.updateOne(
		{ discordId: idStr },
		{ $set: { drivingScore: drivingScoreDoc } },
	);

	return drivingScoreDoc;
}

module.exports = {
	computeDrivingScoreFromJobs,
	recalculateAndSaveDrivingScore,
};
