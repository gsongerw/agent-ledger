import { buildApp } from './app';
import { loadConfig } from './config';

const config = loadConfig();
const app = await buildApp({ config, logger: true });

try {
  await app.listen({ port: config.port, host: config.host });
  app.log.info(`Agent Ledger API listening on :${config.port} (AUTH_MODE=${config.authMode})`);
  if (config.demoMode) {
    app.log.warn(
      '!!! DEMO MODE: production build running with ' +
        (config.authMode === 'dev' ? 'AUTH_MODE=dev (anyone can sign in as any user)' : 'a default SESSION_SECRET') +
        ' because ALLOW_DEV_AUTH_IN_PRODUCTION=true. Never expose this instance to real data. !!!',
    );
  }
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
