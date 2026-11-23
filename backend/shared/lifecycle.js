const { closeHttpClients } = require('./http-client');

function installShutdown({ server, stop = [], close = [], timeoutMs = Number(process.env.SHUTDOWN_TIMEOUT_MS) || 30000 }) {
  let draining;
  server.on('request', (_req, res) => {
    res.once('finish', () => { if (draining) setImmediate(() => server.closeIdleConnections?.()); });
  });
  const shutdown = () => {
    if (draining) return draining;
    draining = (async () => {
      const deadline = setTimeout(() => {
        console.error('Shutdown deadline exceeded; in-flight work requires reconciliation.');
        process.exit(1);
      }, timeoutMs);
      try {
        // Stop accepting first; Node closes idle keep-alive connections as well.
        const httpDrained = new Promise((resolve, reject) => server.close(error =>
          error && error.code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve()));
        // Stop scheduling and drain active work before any dependency is closed.
        const errors = [];
        const stopped = await Promise.allSettled(stop.map(work => Promise.resolve().then(work)));
        for (const result of stopped) if (result.status === 'rejected') errors.push(result.reason);
        await httpDrained.catch(error => errors.push(error));
        closeHttpClients();
        for (const work of close) {
          try { await work(); } catch (error) { errors.push(error); }
        }
        if (errors.length) throw new AggregateError(errors, errors.map(error => error.message).join('; '));
        console.log('Graceful shutdown complete');
      } catch (error) {
        console.error('Shutdown failed:', error.message);
        process.exitCode = 1;
        server.closeAllConnections?.();
        // Cleanup was attempted for every resource. Do not hang on a failed closer.
        setTimeout(() => process.exit(1), 100).unref();
      } finally {
        clearTimeout(deadline);
      }
    })();
    return draining;
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return shutdown;
}
module.exports = { installShutdown };
