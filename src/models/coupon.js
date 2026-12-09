const mongoose = require('mongoose');

const couponClaimedSchema = new mongoose.Schema(
	{
		discordId: { type: String }, // Discord ID user
		driverId: { type: String, required: true }, // Trucky ID atau Discord ID fallback
		amount: { type: Number, default: 0 }, // Jumlah NC, BBM, Tiket, atau Nilai Diskon Voucher
		rewardType: {
			type: String,
			enum: ['NC', 'FUEL', 'PENALTY_TICKET', 'VOUCHER'],
			default: 'NC',
		},
		rewardLabel: { type: String, default: '' },
		voucherCode: { type: String, default: null },
		claimedAt: { type: Date, default: Date.now },
	},
	{ _id: false },
);

const couponSchema = new mongoose.Schema(
	{
		guildId: { type: String, required: true },
		nameCoupon: { type: String, required: true },
		slug: { type: String, unique: true, sparse: true, index: true },
		codeCoupon: { type: String, required: true },
		description: { type: String, default: '' },
		type: {
			type: String,
			enum: ['NC', 'PENALTY_TICKET', 'VOUCHER', 'REWARD_POOL'],
			default: 'NC',
		},
		minAmount: { type: Number, default: 0 }, // minimum amount
		maxAmount: { type: Number, default: 0 }, // maximum amount
		voucherConfig: { type: mongoose.Schema.Types.Mixed, default: null },
		rewardPool: { type: [mongoose.Schema.Types.Mixed], default: [] },
		enableQuests: { type: Boolean, default: false },
		quests: { type: [mongoose.Schema.Types.Mixed], default: [] },
		maxClaims: { type: Number, default: 0 },
		totalNcClaimed: { type: Number, default: 0 }, // total reward yang sudah diklaim
		imageUrl: { type: String, default: null }, // optional image URL
		startDate: { type: Date, default: Date.now }, // kapan kupon dimulai
		endDate: { type: Date }, // expiration date for the coupon
		durationDays: { type: Number }, // durasi kupon
		isActive: { type: Boolean, default: true }, // status aktif kupon
		isScheduled: { type: Boolean, default: false }, // status kupon terjadwal
		setBy: { type: String }, // siapa yang set
		driverClaims: [couponClaimedSchema], // array untuk menyimpan klaim driver
	},
	{ timestamps: true },
);

module.exports =
	mongoose.models.Coupon || mongoose.model('Coupon', couponSchema);
