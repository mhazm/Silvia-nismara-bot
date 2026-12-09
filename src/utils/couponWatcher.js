const GuildSettings = require('../models/guildsetting');
const Coupon = require('../models/coupon');
const { EmbedBuilder } = require('discord.js');

function getRewardSummary(ev) {
    const type = ev.type || 'NC';
    if (type === 'PENALTY_TICKET') {
        const min = Number(ev.minAmount || 1);
        const max = Number(ev.maxAmount || min);
        return min === max ? `${min} Tiket Safebox` : `${min} - ${max} Tiket Safebox`;
    }
    if (type === 'VOUCHER') {
        return 'Voucher Hadiah Acak';
    }
    if (type === 'REWARD_POOL') {
        const count = Array.isArray(ev.rewardPool) ? ev.rewardPool.length : 0;
        return count > 0 ? `${count} Jenis Hadiah Acak` : 'Hadiah Acak';
    }
    const min = Number(ev.minAmount || 0);
    const max = Number(ev.maxAmount || min);
    return min === max
        ? `${min.toLocaleString('id-ID')} NC`
        : `${min.toLocaleString('id-ID')} - ${max.toLocaleString('id-ID')} NC`;
}

module.exports = async function startCouponWatcher(client) {
    console.log('🔄 Coupon Watcher started...');

    setInterval(async () => {
        try {
            const now = new Date();

            // 1. Cari kupon terjadwal yang sudah masuk waktu mulai (atomic update, bebas schema validation error)
            const scheduledEvents = await Coupon.find({
                startDate: { $lte: now },
                isScheduled: true,
            }).lean();

            for (const ev of scheduledEvents) {
                const isAlreadyEnded = ev.endDate && new Date(ev.endDate) <= now;
                const locked = await Coupon.findOneAndUpdate(
                    { _id: ev._id, isScheduled: true },
                    {
                        $set: {
                            isActive: !isAlreadyEnded,
                            isScheduled: false,
                            updatedAt: now,
                        },
                    },
                    { new: true }
                ).lean();

                if (!locked || isAlreadyEnded) continue;

                const guild = client.guilds.cache.get(ev.guildId);
                if (!guild) continue;

                const settings = await GuildSettings.findOne({
                    guildId: ev.guildId,
                });

                if (settings?.eventNotifyChannel) {
                    const channel = guild.channels.cache.get(
                        settings.eventNotifyChannel,
                    );

                    if (channel) {
                        const couponUrl = `https://transport.nismara.web.id/coupons/${ev.slug || ev.codeCoupon}`;
                        const detailLines = [
                            `Kupon terjadwal **${ev.nameCoupon}** sekarang sudah aktif dan dapat diklaim.`,
                            '',
                            `**Kode Kupon:** \`${ev.codeCoupon}\``,
                            `**Hadiah:** ${getRewardSummary(ev)}`,
                        ];

                        if (ev.enableQuests && Array.isArray(ev.quests) && ev.quests.length > 0) {
                            detailLines.push(`**Misi Syarat:** ${ev.quests.length} misi wajib diselesaikan sebelum klaim`);
                        }
                        if (Number(ev.maxClaims || 0) > 0) {
                            detailLines.push(`**Kuota Klaim:** ${ev.maxClaims} driver pertama`);
                        }
                        if (ev.endDate) {
                            detailLines.push(`**Berakhir:** <t:${Math.floor(new Date(ev.endDate).getTime() / 1000)}:F>`);
                        }
                        detailLines.push(`\n[Klik di sini untuk melihat & klaim kupon](${couponUrl})`);

                        const embed = new EmbedBuilder()
                            .setTitle(`Kupon ${ev.nameCoupon} Resmi Dimulai`)
                            .setColor('Green')
                            .setDescription(detailLines.join('\n'))
                            .setFooter({
                                text: 'Nismara Transport - Event System',
                            })
                            .setTimestamp();

                        if (ev.imageUrl) embed.setImage(ev.imageUrl);

                        await channel.send({ embeds: [embed] });
                    }
                }
                console.log(`✅ Scheduled Coupon ${ev.nameCoupon} started for guild ${ev.guildId}`);
            }

            // 2. Cari kupon aktif yang sudah berakhir
            const events = await Coupon.find({
                endDate: { $lte: now },
                isActive: true,
            }).lean();

            if (!events.length) return;

            for (const ev of events) {
                const locked = await Coupon.findOneAndUpdate(
                    { _id: ev._id, isActive: true },
                    {
                        $set: {
                            isActive: false,
                            isScheduled: false,
                            updatedAt: now,
                        },
                    },
                    { new: true }
                ).lean();

                if (!locked) continue;

                const claims = Array.isArray(ev.driverClaims) ? ev.driverClaims : [];
                const participantCount = claims.length;

                const guild = client.guilds.cache.get(ev.guildId);
                if (!guild) continue;

                const settings = await GuildSettings.findOne({
                    guildId: ev.guildId,
                });

                if (settings?.eventNotifyChannel) {
                    const channel = guild.channels.cache.get(
                        settings.eventNotifyChannel,
                    );

                    if (channel) {
                        const totalNc = claims
                            .filter((c) => !c.rewardType || c.rewardType === 'NC')
                            .reduce((sum, claim) => sum + Number(claim.amount || 0), 0);
                        const totalTicket = claims
                            .filter((c) => c.rewardType === 'PENALTY_TICKET' || (!c.rewardType && ev.type === 'PENALTY_TICKET'))
                            .reduce((sum, claim) => sum + Number(claim.amount || 0), 0);
                        const totalVoucher = claims.filter((c) => c.rewardType === 'VOUCHER').length;
                        const totalFuel = claims
                            .filter((c) => c.rewardType === 'FUEL')
                            .reduce((sum, claim) => sum + Number(claim.amount || 0), 0);

                        const statLines = [];
                        if (ev.type === 'PENALTY_TICKET') {
                            statLines.push(`• **Total Tiket Safebox diklaim**: ${totalTicket} Tiket`);
                        } else if (ev.type === 'VOUCHER') {
                            statLines.push(`• **Total Voucher diklaim**: ${totalVoucher} Voucher`);
                        } else if (ev.type === 'REWARD_POOL') {
                            if (totalNc > 0) statLines.push(`• **Total NC diklaim**: ${totalNc.toLocaleString('id-ID')} NC`);
                            if (totalFuel > 0) statLines.push(`• **Total BBM diklaim**: ${Math.floor(totalFuel).toLocaleString('id-ID')} L`);
                            if (totalTicket > 0) statLines.push(`• **Total Tiket Safebox diklaim**: ${totalTicket} Tiket`);
                            if (totalVoucher > 0) statLines.push(`• **Total Voucher diklaim**: ${totalVoucher} Voucher`);
                        } else {
                            statLines.push(`• **Total NC diklaim**: ${totalNc.toLocaleString('id-ID')} NC`);
                        }
                        statLines.push(`• **Total Partisipan**: ${participantCount} driver`);

                        const startUnix = ev.startDate
                            ? Math.floor(new Date(ev.startDate).getTime() / 1000)
                            : Math.floor(now.getTime() / 1000);

                        const embed = new EmbedBuilder()
                            .setTitle(`Kupon ${ev.nameCoupon} Telah Berakhir`)
                            .setColor('Red')
                            .setDescription(
                                `Kupon **${ev.nameCoupon}** dengan kode \`${ev.codeCoupon}\` yang berjalan sejak <t:${startUnix}:F> telah resmi berakhir.`,
                            )
                            .addFields(
                                {
                                    name: 'Statistik Akhir',
                                    value: statLines.join('\n'),
                                },
                            )
                            .setFooter({
                                text: 'Nismara Transport - Event System',
                            })
                            .setTimestamp();

                        await channel.send({ embeds: [embed] });
                    }
                }

                console.log(
                    `✅ Special Coupon ${ev.nameCoupon} expired & closed for guild ${ev.guildId}`,
                );
            }
        } catch (err) {
            console.error('❌ Event watcher error:', err);
        }
    }, 60_000); // cek tiap 1 menit
};
