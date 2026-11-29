const { setTimeout: sleep } = require('node:timers/promises');
const { log } = require('./observability');

function transient(error) {
  const code = error.code || error.cause?.code || '';
  return /^(DATABASE_NOT_WRITABLE|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EPIPE|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|57P0[123]|57014|53300|53400|08\w+)$/.test(code)
    || /connection terminated|connection timeout|connect timeout|query read timeout|timeout exceeded when trying to connect|database system is starting|all sentinels are unreachable|max retries per request|connection is closed|stream isn't writeable/i.test(error.message || '')
    || error.name === 'MaxRetriesPerRequestError'
    || Number(error.response?.status || error.statusCode) >= 500;
}

function createStartup(service, { initialDelayMs = 1000, maxDelayMs = 10000 } = {}) {
  const state = { ready: false, status: 'waiting_for_database', attempts: 0, errorCode: null };
  const abort = new AbortController();
  let task;
  function run(initialize, onReady = () => {}) {
    if (task) return task;
    task = (async () => {
      while (!abort.signal.aborted) {
        state.attempts++;
        try {
          await initialize();
        } catch (error) {
          if (abort.signal.aborted) return;
          state.errorCode = error.code || error.cause?.code || (transient(error) ? 'DEPENDENCY_UNAVAILABLE' : 'CONFIGURATION_ERROR');
          if (!transient(error)) {
            state.status = 'failed';
            log('startup.failed', { service, attempt: state.attempts, outcome: state.errorCode });
            return;
          }
          const delay = Math.min(maxDelayMs, initialDelayMs * 2 ** Math.min(state.attempts - 1, 10));
          log('startup.waiting', { service, attempt: state.attempts, outcome: state.errorCode, retryAfterMs: delay });
          await sleep(delay, undefined, { signal: abort.signal }).catch(error => {
            if (error.name !== 'AbortError') throw error;
          });
          continue;
        }
        if (abort.signal.aborted) return;
        // Start workers once. Never repeat a partially started consumer/worker set.
        try {
          await onReady();
          if (abort.signal.aborted) return;
          state.ready = true; state.status = 'ready'; state.errorCode = null;
          log('startup.ready', { service, attempts: state.attempts });
        } catch (error) {
          state.status = 'failed'; state.errorCode = error.code || 'INITIALIZATION_ERROR';
          log('startup.failed', { service, outcome: state.errorCode });
        }
        return;
      }
    })();
    return task;
  }
  async function stop() {
    state.ready = false; state.status = 'stopping'; abort.abort();
    await task;
  }
  return { state, run, stop };
}

module.exports = { createStartup, transient };
