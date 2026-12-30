import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve, sep, extname } from 'node:path'
import { chromium } from 'playwright'
const base=resolve('site')
const folder=resolve('.test-artifacts/phantom-v2/site')
await mkdir(folder,{recursive:true})
const browser=await chromium.launch({channel:'chromium',executablePath:process.env.PHANTOM_CHROMIUM})
try{
  const page=await browser.newPage()
  const errors=[]
  page.on('pageerror',(e)=>errors.push(e.message))
  page.on('console',(message)=>{if(message.type()==='error') errors.push(message.text().slice(0,200))})
  const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.woff2':'font/woff2','.svg':'image/svg+xml','.webp':'image/webp'}
  const origin = 'https://ai.bodhin.org'
  const requests=[]
  await page.route('**/*',async(route)=>{
    const u=new URL(route.request().url())
    requests.push(u.pathname)
    if(u.origin!==origin) {errors.push('Unexpected origin');return route.abort()}
    const file=resolve(base,'.'+u.pathname+(u.pathname.endsWith('/')?'index.html':''))
    if(!file.startsWith(base+sep))return route.abort()
    try{await route.fulfill({body:await readFile(file),contentType:types[extname(file)]})}
    catch {errors.push('Missing '+u.pathname);await route.abort()}
  })
  for(const width of [1440,960,768,390,320]) {
    await page.setViewportSize({width,height:width>800?950:880})
    for(const path of ['/','/hub/','/phantom/']){
      await page.goto(origin+path)
      await page.evaluate(()=>document.fonts.ready)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'Overflow '+path+' '+width)
      if(path!=='/phantom/') {
        assert.ok(await page.locator('a[href^="/phantom/"]').count())
        continue
      }
      if([1440,390].includes(width))await page.screenshot({path:join(folder,'phantom-'+width+'.png')})
      const count=requests.length
      for(const topic of ['agent','record','math']){
        await page.locator('[data-example='+topic+']').click()
        assert.match(await page.locator('#status').innerText(),/High risk/,topic)
        await page.locator('#correct').click()
        assert.match(await page.locator('#status').innerText(),/Low risk/,topic)
      }
      await page.locator('#reply').fill('I do not know.')
      assert.match(await page.locator('#status').innerText(),/Unchecked/)
      assert.equal(count,requests.length)
      assert.equal(await page.locator('a[href$="Phantom-Browser.zip"]').count(),1)
      assert.equal(await page.locator('a[href$=".tgz"]').count(),1)
    }
    console.log('Layout and local interaction OK at',width)
  }
  assert.deepEqual(errors,[])
} finally {await browser.close()}
