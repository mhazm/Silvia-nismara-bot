const { createClient } = require('redis');

let cacheRedisClient = null;
let connectingPromise = null;

async function getRedisClient() {
	if (cacheRedisClient && cacheRedisClient.isOpen) {
		return cacheRedisClient;
	}
	if (connectingPromise) {
		return connectingPromise;
	}

	const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
	const client = createClient({ url: redisUrl });
	client.on('error', (err) => {
		console.warn('[WebCache] Redis error:', err.message);
	});

	connectingPromise = client
		.connect()
		.then(() => {
			cacheRedisClient = client;
			return client;
		})
		.catch((err) => {
			console.warn('[WebCache] Redis connect failed:', err.message);
			return null;
		})
		.finally(() => {
			connectingPromise = null;
		});

	return connectingPromise;
}

/**
 * Invalidate NextAuth session profile cache on Website (nismara-logistics)
 * after Silvia mutates the shared `users` collection directly.
 */
async function invalidateWebSessionCache(userIdObj, discordId) {
	try {
		const keys = [];
		if (userIdObj) keys.push(`session:profile:${String(userIdObj)}`);
		if (discordId) keys.push(`session:profile:${String(discordId)}`);
		if (!keys.length) return;

		const redis = await getRedisClient();
		if (!redis) return;

		await redis.del(keys);
	} catch (err) {
		console.warn('[WebCache] Failed to invalidate session cache:', err.message);
	}
}

module.exports = { invalidateWebSessionCache };
