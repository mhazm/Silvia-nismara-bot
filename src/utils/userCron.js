module.exports = async function startUserCron(client) {
	console.log('🔄 User Expiry Cron started...');
	const url = process.env.WEB_URL || 'https://transport.nismara.web.id';
	let isRunning = false;

	const checkUserExpirations = async () => {
		if (isRunning) return;
		isRunning = true;

		try {
			const response = await fetch(`${url}/api/cron/users`, {
				method: 'GET',
				headers: {
					Authorization: `Bearer ${process.env.CRON_SECRET}`,
				},
			});

			if (!response.ok) {
				const text = await response.text();
				console.error(
					`[User Cron] Server responded with status ${response.status}:`,
					text,
				);
				return;
			}

			const data = await response.json();
			if (data.success && data.processed) {
				const {
					nismaraPlusExpiring = 0,
					insuranceExpiring = 0,
					galleryBanLifting = 0,
					topManagerExpiring = 0,
					accountHoldReminders = 0,
					accountHoldPurged = 0,
				} = data.processed;

				if (
					nismaraPlusExpiring ||
					insuranceExpiring ||
					galleryBanLifting ||
					topManagerExpiring ||
					accountHoldReminders ||
					accountHoldPurged
				) {
					console.log(
						`[User Cron] Processed — Nismara+: ${nismaraPlusExpiring}, Insurance: ${insuranceExpiring}, GalleryUnban: ${galleryBanLifting}, TopManager: ${topManagerExpiring}, HoldH-7: ${accountHoldReminders}, HoldPurged: ${accountHoldPurged}`,
					);
				}
			} else if (!data.success) {
				console.error('[User Cron] Error:', data);
			}
		} catch (error) {
			console.error('[User Cron] Failed to fetch:', error.message);
		} finally {
			isRunning = false;
		}
	};

	// Jalankan sekali saat bot menyala, lalu rutin setiap 5 menit
	await checkUserExpirations();
	setInterval(checkUserExpirations, 1000 * 60 * 5);
};
