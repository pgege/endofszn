export const redisConnection = {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6380),
    ...(process.env.REDIS_TLS === 'true' ? { tls: {} } : {}),
};
