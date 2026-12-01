const nodemailer = require('nodemailer');

function smtpEnvironment(source=process.env) {
  return {
    // Preserve the previous Gmail-only setup when only SMTP_USER/PASS exist.
    smtpHost: source.SMTP_HOST || (source.SMTP_USER ? 'smtp.gmail.com' : ''),
    smtpPort: Number(source.SMTP_PORT || 587),
    smtpUser: source.SMTP_USER || '', smtpPass: source.SMTP_PASS || '',
    smtpFrom: source.SMTP_FROM || source.SMTP_USER || '',
    smtpSecure: source.SMTP_SECURE === undefined ? Number(source.SMTP_PORT || 587) === 465 : source.SMTP_SECURE === 'true',
    smtpRequireTls: source.SMTP_REQUIRE_TLS === undefined ? true : source.SMTP_REQUIRE_TLS === 'true',
    smtpServername: source.SMTP_TLS_SERVERNAME || undefined,
  };
}

function transportOptions(env) {
  if (!env.smtpHost || !env.smtpFrom) return null;
  if (!Number.isInteger(env.smtpPort) || env.smtpPort < 1 || env.smtpPort > 65535)
    throw new Error('SMTP_PORT_INVALID');
  if (Boolean(env.smtpUser) !== Boolean(env.smtpPass)) throw new Error('SMTP_AUTH_INCOMPLETE');
  return {
    host:env.smtpHost,port:env.smtpPort,
    secure:env.smtpSecure ?? env.smtpPort === 465,
    requireTLS:env.smtpRequireTls ?? false,
    tls:{rejectUnauthorized:true,minVersion:'TLSv1.2',...(env.smtpServername?{servername:env.smtpServername}:{})},
    connectionTimeout:5000,greetingTimeout:5000,socketTimeout:10000,
    ...(env.smtpUser?{auth:{user:env.smtpUser,pass:env.smtpPass}}:{}),
  };
}

function createSmtpTransport(env) {
  const options=transportOptions(env);
  return options ? nodemailer.createTransport(options) : null;
}

module.exports={smtpEnvironment,transportOptions,createSmtpTransport};
