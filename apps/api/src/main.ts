import 'reflect-metadata';
import { createApp } from './app.factory';
import { APP_CONFIG } from './config/config.module';
import type { AppConfig } from './config/env.schema';

async function bootstrap() {
  const app = await createApp();
  const cfg = app.get<AppConfig>(APP_CONFIG);
  await app.listen(cfg.PORT, '0.0.0.0');
}

bootstrap().catch((err) => {
  // Config errors are intentionally loud: a misconfigured deployment must not start.
  // eslint-disable-next-line no-console
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
