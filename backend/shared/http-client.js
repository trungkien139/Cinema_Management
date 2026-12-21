const {context,log,increment}=require('./observability');
const axios = require('axios');
const http = require('node:http');
const https = require('node:https');

// Bound both active and idle connections. Each service process owns its agents.
const sockets = Math.max(1, Number(process.env.INTERNAL_HTTP_MAX_SOCKETS) || 32);
const agentOptions = { keepAlive: true, maxSockets: sockets, maxTotalSockets: sockets, maxFreeSockets: 8 };
const httpAgent = new http.Agent(agentOptions);
const httpsAgent = new https.Agent(agentOptions);
// Container-name gateways of the single-host live profile. Multi-host profiles list their
// equivalent gateway endpoints (host:port) in INTERNAL_HTTP_FAILOVER_HOSTS instead.
const LEGACY_GATEWAY_HOSTNAMES = ['gateway', 'db-primary', 'db-primary-2'];
function failoverEligible(target, failoverHosts) {
  return LEGACY_GATEWAY_HOSTNAMES.includes(target.hostname) || failoverHosts.includes(target.host);
}
function internalConfig(env, timeoutMs = 8000) {
  return { headers: { 'X-Internal-Service-Secret': env.internalServiceSecret },
    timeout: timeoutMs, httpAgent, httpsAgent, maxRedirects: 0 };
}
async function postInternal(env, url, body, options = {}) {
  // A relayed multihost request crosses several HTTP/SQL hops. Scale the finite
  // deadline for that deployment without increasing retries or replaying writes.
  const multiplier = Math.min(5, Math.max(1, Number(process.env.INTERNAL_HTTP_TIMEOUT_MULTIPLIER) || 1));
  const deadlineMs = (options.timeoutMs || 8000) * multiplier;
  const deadline = Date.now() + deadlineMs;
  const retryCount = options.retries || 0;
  const failoverHosts = (process.env.INTERNAL_HTTP_FAILOVER_HOSTS || '').split(',').map(host => host.trim()).filter(Boolean);
  const attemptedHosts = new Set([new URL(url).host]);
  // A transport retry is opt-in and must reuse a durable business identity.
  if (retryCount && !options.idempotencyKey) throw new Error('RETRY_REQUIRES_IDEMPOTENCY_KEY');
  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - Date.now();
    const config = internalConfig(env, Math.max(1, Math.min(remaining, options.attemptTimeoutMs ? options.attemptTimeoutMs * multiplier : deadlineMs)));
    if(context.getStore()?.correlationId)config.headers['X-Correlation-Id']=context.getStore().correlationId;
    if(context.getStore()?.bookingId)config.headers['X-Booking-Id']=context.getStore().bookingId;
    if (options.idempotencyKey) config.headers['Idempotency-Key'] = options.idempotencyKey;
    // Abort also bounds time queued for a socket; axios timeout alone does not.
    config.signal = AbortSignal.timeout(Math.max(1, remaining));
    try {
      const started=performance.now();
      const result=await axios.post(url, body, config);
      log('internal.http',{targetService:options.service,bookingId:body?.bookingId,durationMs:Math.round(performance.now()-started),outcome:result.status});
      return result;
    } catch (error) {
      // A refused connection / failed DNS lookup has not delivered an HTTP request.
      // Do not fail over on reset or timeout, whose business outcome is ambiguous.
      if (!error.response && ['ECONNREFUSED','ENOTFOUND','EAI_AGAIN','EHOSTUNREACH','ENETUNREACH'].includes(error.code)
          && failoverEligible(new URL(url), failoverHosts)) {
        const alternate = new URL(url);
        const next = failoverHosts.find(host => !attemptedHosts.has(host));
        if (next && deadline-Date.now()>50) {
          attemptedHosts.add(next);
          const [host,port] = next.split(':'); alternate.hostname=host;alternate.port=port || '8080';url=alternate.toString();continue;
        }
      }
      const retryable = !error.response && ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNABORTED', 'ERR_CANCELED'].includes(error.code);
      if (retryable && attempt < Math.min(retryCount, 1) && deadline - Date.now() > 50) {
        increment('cinema_internal_retries_total',{targetService:options.service||'INTERNAL'});
        await new Promise(resolve => setTimeout(resolve, 25));
        continue;
      }
      if (!error.response) {
        error.message = `${options.service || 'INTERNAL'}_SERVICE_UNAVAILABLE`;
        error.statusCode = 503;
      }
      throw error;
    }
  }
}
function closeHttpClients() { httpAgent.destroy(); httpsAgent.destroy(); }
module.exports = { internalConfig, postInternal, closeHttpClients };
