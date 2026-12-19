import cron from 'node-cron';
import { createApp } from './app.js';
import { config, db, log } from './core.js';
import { runBatch } from './modules/queue.js';

if (process.argv.includes('--queue-once')) {
  try { await runBatch(); }
  catch { log.error('Queue batch failed'); process.exitCode = 1; }
  finally { await db.$disconnect(); }
} else {
  let stopping = false;
  let active: Promise<void> | undefined;
  function tick() {
    if (active || stopping) return;
    active = runBatch(() => !stopping).catch(error => log.error({ code: error.code }, 'Queue batch failed'))
      .finally(() => { active = undefined; });
  }
  const task = config.WORKER_ENABLED === 'true' ? cron.schedule('*/5 * * * * *', tick) : undefined;
  const server = createApp().listen(config.PORT, '0.0.0.0', () => {
    log.info({ port: config.PORT, mail: config.MAIL_MODE }, 'Publications started');
    if (task) tick();
  });
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    task?.stop();
    const deadline = setTimeout(() => process.exit(1), 45000);
    deadline.unref();
    await Promise.all([new Promise<void>(done => server.close(() => done())), active]);
    await db.$disconnect();
    clearTimeout(deadline);
  }
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}
