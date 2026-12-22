const Redis = require("ioredis");

async function test() {
    const url = process.env.REDIS_URL;

    if (!url) {
        console.error("REDIS_URL is missing from .env");
        process.exitCode = 1;
        return;
    }

    const redis = new Redis(url, {
        lazyConnect: true,
        connectTimeout: 10000,
        maxRetriesPerRequest: 1,
        retryStrategy: null
    });

    try {
        await redis.connect();
        const result = await redis.ping();
        console.log("Redis connection successful:", result);
    } catch (error) {
        console.error("Redis connection failed:", error.message);
        process.exitCode = 1;
    } finally {
        redis.disconnect();
    }
}

test();
// '@ | Set-Content -Path .\test-redis.cjs -Encoding utf8