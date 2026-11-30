import { createGameServer, parseAllowedOrigins } from './server';

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '127.0.0.1';
const allowedOrigins = parseAllowedOrigins(process.env.ALLOWED_ORIGINS);

const server = await createGameServer({ port, host, allowedOrigins });
console.log(`grainfall server listening on ${server.url}`);

const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
