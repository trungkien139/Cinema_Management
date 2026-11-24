const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
test('SIGTERM drains active HTTP and worker work before closing resources', {timeout:8000}, async () => {
  const child = spawn(process.execPath, ['-e', `
    const http=require('node:http');
    const {installShutdown}=require('./shared/lifecycle');
    const {startWorker}=require('./shared/outbox');
    const stop=startWorker(async()=>{await new Promise(r=>setTimeout(r,300));console.log('WORK_DONE');},10000);
    const server=http.createServer(async(_req,res)=>{console.log('IN_FLIGHT');await new Promise(r=>setTimeout(r,180));res.end('completed');});
    installShutdown({server,stop:[stop],close:[()=>console.log('RESOURCES_CLOSED')],timeoutMs:3000});
    server.listen(0,'127.0.0.1',()=>console.log('READY:'+server.address().port));
  `], {cwd:path.resolve(__dirname,'..'),stdio:['ignore','pipe','pipe']});
  let output='', errors='';
  child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>errors+=chunk);
  const exited=once(child,'exit');
  try {
    while(!output.includes('READY:')) await new Promise(r=>setTimeout(r,10));
    const port=Number(output.match(/READY:(\d+)/)[1]);
    const response=fetch(`http://127.0.0.1:${port}`);
    while(!output.includes('IN_FLIGHT')) await new Promise(r=>setTimeout(r,10));
    child.kill('SIGTERM');
    assert.equal(await(await response).text(),'completed');
    const [code,signal]=await exited;
    assert.equal(code,0,errors);assert.equal(signal,null);
    assert.ok(output.indexOf('WORK_DONE')<output.indexOf('RESOURCES_CLOSED'),output);
    assert.match(output,/Graceful shutdown complete/);
  } finally { if(child.exitCode===null)child.kill('SIGKILL'); }
});
test('a failed stop hook still closes remaining resources and exits with an error', {timeout:8000}, async()=>{
  const child=spawn(process.execPath,['-e',`
    const http=require('node:http');const {installShutdown}=require('./shared/lifecycle');
    const server=http.createServer((_req,res)=>res.end('ok'));
    installShutdown({server,stop:[()=>{throw new Error('stop failed');}],close:[()=>console.log('CLEANED')],timeoutMs:2000});
    server.listen(0,'127.0.0.1',()=>{console.log('READY');process.kill(process.pid,'SIGTERM');});
  `],{cwd:path.resolve(__dirname,'..'),stdio:['ignore','pipe','pipe']});
  let output='',errors='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>errors+=b);
  const [code,signal]=await once(child,'exit');assert.equal(code,1);assert.equal(signal,null);assert.match(output,/CLEANED/);assert.match(errors,/stop failed/);
});
