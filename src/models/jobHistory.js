const mongoose = require('mongoose');

const jobHistorySchema = new mongoose.Schema(
	{
		guildId: { type: String, required: true },
		jobId: { type: String, required: true },
		driverId: { type: String, required: true },
		truckyId: { type: String, required: true },
		gameId: { type: String },
		tracker: { type: String, default: null },

		// 🔐 Distributed Lock
		status: {
			type: String,
			enum: ['processing', 'completed', 'failed', 'ongoing'],
			default: 'ongoing',
			index: true,
		},
		lockId: { type: String },
		lockedAt: { type: Date },

		jobStatus: {
			type: String,
			enum: ['ONGOING', 'COMPLETED', 'CANCELED', 'TIMEOUT'],
			default: 'ONGOING',
			index: true,
		},

		// Game info
		game: String, // ETS2 / ATS
		gameMode: String, // truckersmp / sp / haulmp
		statsType: String,
		marketType: String, // cargo market / freight market / Bus Company Job / Bus Tourist Job
		jobCategory: {
			type: String,
			enum: ['truck', 'coach', 'car'],
			default: 'truck',
			index: true,
		},

		// Coaches / Bus stops & passenger info (empty array / 0 for truck jobs)
		totalPassengers: { type: Number, default: 0 },
		stops: {
			type: [
				new mongoose.Schema(
					{
						progressive: { type: Number, default: 0 },
						isLastStop: { type: Boolean, default: false },
						inGameId: { type: String, default: null },
						name: { type: String, default: null },
						type: { type: String, default: 'city' }, // 'city' | 'viewpoints'
						typeName: { type: String, default: 'City' }, // 'City' | 'Viewpoints'
						passengersIn: { type: Number, default: 0 },
						passengersOut: { type: Number, default: 0 },
						drivenDistanceKm: { type: Number, default: 0 },
						plannedDistanceKm: { type: Number, default: 0 },
						inGameTimeEnd: { type: Number, default: null },
						realTimeEnd: { type: String, default: null },
					},
					{ _id: false },
				),
			],
			default: [],
		},

		// Job info
		sourceCity: String,
		destinationCity: String,
		sourceCompany: String,
		destinationCompany: String,
		cargoId: String,
		cargoName: String,
		cargoMass: Number,
		plannedDistanceKm: Number,
		distanceKm: Number,
		durationSeconds: Number,
		fuelUsedL: { type: Number, default: 0 },
		revenue: Number,
		startedAt: Date,
		completedAt: Date,

		// Locked Price
		lockedCargoPrice: { type: Number },

		// vehicle info
		vehicle: {
			brand: String,
			model: String,
		},

		vehicleStatus: {
			type: String,
			enum: ['Owned', 'Rental', 'Company'],
		},

		// Data armada perusahaan (jika menggunakan Company Fleet)
		fleet_data: {
			fleet_id: {
				type: mongoose.Schema.Types.ObjectId,
				ref: 'Fleet',
				default: null,
			}, // Referensi ke database Fleet
			fleet_number: { type: String, default: null }, // Nomor lambung (e.g., "01")
			fleet_name: { type: String, default: null }, // Nama armada (e.g., "Scania S")
			in_game_id: { type: String, default: null }, // Trucky in_game_id
		},

		vehicleId: { type: String, default: null },
		vehicleRentCost: { type: Number, default: 0 },
		rentPricePerKm: { type: Number, default: 0 },
		rentShareRate: { type: Number, default: 0 },
		marketFuelPricePerL: { type: Number, default: 0 },

		// hardcore
		isHardcore: { type: Boolean, default: false },
		hardcoreRating: { type: Number, default: 0 },

		// Telematika tambahan dari Trucky API (Driving Score)
		lateDelivery: { type: Boolean, default: false },
		maxSpeedKmh: { type: Number, default: 0 },
		averageSpeedKmh: { type: Number, default: 0 },
		speeding: { type: Boolean, default: false },
		totalSpeedingTime: { type: Number, default: 0 },
		autoPark: { type: Boolean, default: false },

		// Damage
		damage: {
			vehicle: Number,
			trailer: Number,
			cargo: Number,
		},

		// Reward
		nc: {
			base: Number,
			special: Number,
			specialDrivingScore: { type: Number, default: 0 },
			hardcore: Number,
			event: Number,
			eventDrivingScore: { type: Number, default: 0 },
			userBoost: Number,
			booster: Number,
			nismaraplus: Number,
			truckersmp: Number,
			haulmp: Number,
			total: Number,
		},

		drivingScoreBonusMeta: {
			specialGrade: { type: String, default: null },
			specialPercent: { type: Number, default: 0 },
			specialForfeitedGrade: { type: String, default: null },
			eventGrade: { type: String, default: null },
			eventPercent: { type: Number, default: 0 },
			eventForfeitedGrade: { type: String, default: null },
		},

		ncCost: {
			rent: Number,
			rentShare: { type: Number, default: 0 },
			service: Number,
			fuel: Number,
			fines: Number,
			total: Number,
		},

		tax: {
			rate: Number,
			amount: Number,
		},

		fines_events: [
			{
				offenceName: String,
				amount: Number,
			},
		],

		discount: {
			nismaraplus: { type: Number, default: 0 },
			insurance: { type: Number, default: 0 },
			total: { type: Number, default: 0 },
		},

		maintenance_penalty: { type: Number, default: 0 },

		// Penalty
		penalty: {
			vehicle: Number,
			trailer: Number,
			cargo: Number,
			speed: Number,
			distance: Number,
			total: Number,
		},

		xp: {
			base: Number,
			special: Number,
			hardcore: Number,
			event: Number,
			booster: Number,
			nismaraplus: Number,
			total: Number,
		},

		isSpecialContract: { type: Boolean, default: false },
		previousJobIds: {
			type: [String],
			default: [],
			index: true,
		},
		reconnectCount: {
			type: Number,
			default: 0,
		},
		cancelPenaltyApplied: {
			type: Boolean,
			default: false,
			index: true,
		},

		error: String,
	},
	{
		timestamps: true, // createdAt, updatedAt
	},
);

// 🔒 Anti duplikasi & Optimasi Index MongoDB Atlas
jobHistorySchema.index({ guildId: 1, jobId: 1 }, { unique: true });
jobHistorySchema.index({ jobCategory: 1, jobStatus: 1, createdAt: -1 });

module.exports =
	mongoose.models.JobHistory ||
	mongoose.model('JobHistory', jobHistorySchema);
