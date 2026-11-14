/**
 * Helper utilities for ETS2 DLC Coaches (Bus Company Job & Bus Tourist Job)
 */

const COACH_MARKETS = ['bus_company_job', 'bus_tourist_job'];
const COACH_CARGO_IDS = ['Passengers', 'bus_company_job', 'bus_tourist_job'];

/**
 * Determines whether a Trucky API job object or JobHistory DB document is a Coach/Bus job.
 * @param {Object} job
 * @returns {boolean}
 */
function isCoachJob(job) {
	if (!job) return false;
	if (job.jobCategory === 'coach') return true;

	const market = String(job.market || job.marketType || '').toLowerCase();
	const statsType = String(job.stats_type || job.statsType || '').toLowerCase();
	const cargoId = String(job.cargo_id || job.cargoId || '');

	return (
		market.startsWith('bus_') ||
		market.startsWith('bus ') ||
		market.includes('coach') ||
		statsType.startsWith('coaches_') ||
		statsType.startsWith('coaches ') ||
		COACH_CARGO_IDS.includes(cargoId)
	);
}

/**
 * Resolves the Cargo collection `in_game_id` key for Coach jobs so that
 * `bus_company_job` (Intercity Transit) and `bus_tourist_job` (Tourist Charter)
 * have independent fluctuating fares in `/coach-terminal`.
 * @param {Object} job
 * @returns {string}
 */
function getCoachCargoKey(job) {
	const market = String(job?.market || job?.marketType || '').toLowerCase();
	if (market === 'bus_tourist_job' || market === 'bus tourist job') {
		return 'bus_tourist_job';
	}
	return 'bus_company_job';
}

/**
 * Formats a human-readable label for the Coach market type.
 * @param {string} key
 * @returns {string}
 */
function getCoachMarketDisplayName(key) {
	if (key === 'bus_tourist_job') return 'Tourist Charter (Bus Tourist Job)';
	return 'Intercity Transit (Bus Company Job)';
}

/**
 * Maps the `stops` array from Trucky API into a normalized schema-safe array for MongoDB.
 * @param {Array} stops
 * @returns {Array}
 */
function mapJobStops(stops) {
	if (!Array.isArray(stops) || stops.length === 0) return [];

	return stops.map((s, index) => ({
		progressive: typeof s.progressive === 'number' ? s.progressive : index,
		isLastStop: Boolean(s.is_last_stop ?? s.isLastStop),
		inGameId: s.in_game_id || s.inGameId || null,
		name: s.name || 'Unknown Stop',
		type: s.type || 'city',
		typeName: s.type_name || s.typeName || 'City',
		passengersIn: Number(s.passengers_in ?? s.passengersIn ?? 0),
		passengersOut: Number(s.passengers_out ?? s.passengersOut ?? 0),
		drivenDistanceKm: Number(
			s.driven_distance_km ?? s.driven_distance ?? s.drivenDistanceKm ?? 0,
		),
		plannedDistanceKm: Number(
			s.planned_distance_km ?? s.planned_distance ?? s.plannedDistanceKm ?? 0,
		),
		inGameTimeEnd: s.in_game_time_end ?? s.inGameTimeEnd ?? null,
		realTimeEnd: s.real_time_end || s.realTimeEnd || null,
	}));
}

/**
 * Calculates total passengers boarded across all stops.
 * @param {Array} stops
 * @returns {number}
 */
function calcTotalPassengers(stops) {
	if (!Array.isArray(stops) || stops.length === 0) return 0;
	return stops.reduce(
		(sum, s) => sum + Number(s.passengersIn ?? s.passengers_in ?? 0),
		0,
	);
}

module.exports = {
	COACH_MARKETS,
	COACH_CARGO_IDS,
	isCoachJob,
	getCoachCargoKey,
	getCoachMarketDisplayName,
	mapJobStops,
	calcTotalPassengers,
};

