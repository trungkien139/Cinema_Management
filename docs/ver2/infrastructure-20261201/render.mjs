import puppeteer from '/Users/trungkien/.npm/_npx/bb964472b4759b27/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
import fs from 'node:fs/promises';
const dir=new URL('.',import.meta.url);
const browser=await puppeteer.launch({executablePath:'/Users/trungkien/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',args:['--no-sandbox'],headless:true});
try {
 for(const name of ['infrastructure-overview','node-protocols']){
  const page=await browser.newPage();await page.setViewport({width:2100,height:1400,deviceScaleFactor:2});
  await page.setContent('<html><body style="margin:0">'+await fs.readFile(new URL(name+'.svg',dir),'utf8')+'</body></html>');
  await page.evaluate(()=>document.fonts.ready);await (await page.$('svg')).screenshot({path:new URL(name+'.png',dir).pathname});await page.close();
 }
}finally{await browser.close();}
