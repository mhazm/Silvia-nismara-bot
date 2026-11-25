const mongoose = require('mongoose');

const ncEventSchema = new mongoose.Schema(
	{
		guildId: { type: String, required: true },
		slug: { type: String, unique: true, required: true },
		nameEvent: { type: String, required: true },
		multiplier: { type: Number, default: 1 },
		imageUrl: { type: String },
		type: {
			type: String,
			enum: [
				'Singleplayer',
				'Single Player',
				'TruckersMP',
				'HaulMP',
				'Convoy',
				'all',
			],
			default: 'all',
		},
		gameId: { type: String, enum: ['1', '2', 'all'], default: 'all' },
		jobCategory: {
			type: String,
			enum: ['all', 'truck', 'coach'],
			default: 'all',
		},
		drivingScoreBonus: {
			enabled: { type: Boolean, default: false },
			gradeABonus: { type: Number, default: 0.1 },
			gradeSBonus: { type: Number, default: 0.2 },
			requireRealMiles: { type: Boolean, default: true },
		},
		participants: [
			{
				discordId: { type: String, required: true },
				totalEarned: { type: Number, default: 0 },
				jobsCount: { type: Number, default: 0 },
				gradeBonusEarned: { type: Number, default: 0 },
				joinedAt: { type: Date, default: Date.now },
			},
		],
		isActive: { type: Boolean, default: true },
		isScheduled: { type: Boolean, default: false },
		setBy: { type: String, required: true },
		setAt: { type: Date, default: Date.now },
		startDate: { type: Date, default: Date.now }, // event mulai kapan
		endAt: { type: Date }, // event berakhir kapan
	},
	{ timestamps: true },
);

module.exports =
	mongoose.models.NCEvent || mongoose.model('NCEvent', ncEventSchema);
