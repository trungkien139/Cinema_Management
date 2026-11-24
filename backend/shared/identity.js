const os = require('node:os');
const instanceId = process.env.INSTANCE_ID || `${os.hostname()}-${process.pid}`;
function identity(service) {
  return (_req,res,next) => { res.setHeader('X-Instance-Id',instanceId);res.setHeader('X-Service-Name',service);require('./observability').requestContext(service,instanceId)( _req,res,next); };
}
module.exports={identity,instanceId};
