/**
 * Pure helper untuk evaluasi Currency Boost / NC Boost Event:
 * - Mendukung filter divisi (all / truck / coach)
 * - Mendukung multiple active events bersamaan (memilih boost tertinggi yang eligible)
 * - Mendukung Tiered Driving Score Extra Boost (Grade A & Grade S, status wajib 'active')
 * - Mendukung Real Miles Gate (Race Miles / Invalid tetap dapat Base Boost, tetapi kehilangan Extra Grade Boost)
 */

function isRealMilesStatsType(statsType) {
	if (!statsType || typeof statsType !== 'string') return false;
	const normalized = statsType.toLowerCase().trim();
	if (!normalized) return false;
	if (normalized.includes('invalid') || normalized.includes('race')) {
		return false;
	}
	return normalized.includes('real');
}

function matchesEventGameMode(eventType, rawGameMode) {
	if (!eventType || eventType === 'all') return true;

	const evType = String(eventType).toLowerCase().replace(/\s+/g, '');
	const gm = String(rawGameMode || 'sp')
		.toLowerCase()
		.replace(/\s+/g, '');

	if (evType === 'truckersmp' || evType === 'tmp') {
		return gm === 'truckersmp' || gm === 'tmp';
	}
	if (evType === 'haulmp') {
		return gm === 'haulmp';
	}
	if (evType === 'singleplayer' || evType === 'sp') {
		return gm === 'sp' || gm === 'singleplayer';
	}
	if (evType === 'convoy') {
		return gm === 'convoy';
	}
	return evType === gm;
}

function matchesEventCategory(eventCategory, isCoach) {
	const cat = String(eventCategory || 'all').toLowerCase();
	if (cat === 'all') return true;
	if (cat === 'coach') return Boolean(isCoach);
	if (cat === 'truck') return !isCoach;
	return true;
}

function formatEventCategoryLabel(jobCategory) {
	if (jobCategory === 'truck') return 'Logistics (Truck)';
	if (jobCategory === 'coach') return 'Coaches (Bus)';
	return 'Semua Divisi (Truck & Coaches)';
}

/**
 * Mengevaluasi daftar active NCEvents untuk satu job yang selesai.
 * @param {Array<Object>} events - Daftar dokumen NCEvent yang sedang aktif
 * @param {Object} params
 * @param {string|number} params.gameId - '1' (ETS2) atau '2' (ATS)
 * @param {string} params.gameMode - driverJob.gameMode ('sp', 'truckersmp', 'haulmp', 'convoy')
 * @param {boolean} params.isCoach - true jika job Coaches
 * @param {string} params.statsType - job.stats_type dari Trucky ('real_miles', 'race_miles', 'coaches_real_miles', dll)
 * @param {Object|null} params.drivingScore - userData.drivingScore ({ status, grade, score })
 */
function evaluateNcEventForJob(
	events,
	{ gameId, gameMode, isCoach, statsType, drivingScore },
) {
	if (!Array.isArray(events) || events.length === 0) return null;

	const isRealMiles = isRealMilesStatsType(statsType);
	const isRankedActive = drivingScore?.status === 'active';
	const driverGrade = isRankedActive
		? String(drivingScore?.grade || '').toUpperCase()
		: null;

	let best = null;

	for (const ev of events) {
		if (!ev) continue;

		// 1. Cek Game ID
		if (ev.gameId && ev.gameId !== 'all' && String(ev.gameId) !== String(gameId)) {
			continue;
		}

		// 2. Cek Mode / Server
		if (!matchesEventGameMode(ev.type, gameMode)) {
			continue;
		}

		// 3. Cek Divisi (All / Truck / Coach)
		if (!matchesEventCategory(ev.jobCategory, isCoach)) {
			continue;
		}

		const baseMultiplier = Math.max(0, Number(ev.multiplier || 0));
		const dsBonus = ev.drivingScoreBonus || {};
		const bonusEnabled = Boolean(dsBonus.enabled);
		const requireRealMiles =
			dsBonus.requireRealMiles !== undefined
				? Boolean(dsBonus.requireRealMiles)
				: true;
		const gradeABonus = Math.max(0, Number(dsBonus.gradeABonus ?? 0.1));
		const gradeSBonus = Math.max(0, Number(dsBonus.gradeSBonus ?? 0.2));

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

		const totalMultiplier = Number(
			(baseMultiplier + extraMultiplier).toFixed(4),
		);

		if (
			!best ||
			totalMultiplier > best.totalMultiplier ||
			(totalMultiplier === best.totalMultiplier &&
				baseMultiplier > best.baseMultiplier)
		) {
			best = {
				event: ev,
				baseMultiplier,
				extraMultiplier,
				totalMultiplier,
				appliedGrade,
				forfeitedByRaceMiles,
				forfeitedGrade,
				isRealMiles,
			};
		}
	}

	return best;
}

module.exports = {
	isRealMilesStatsType,
	matchesEventGameMode,
	matchesEventCategory,
	formatEventCategoryLabel,
	evaluateNcEventForJob,
};
