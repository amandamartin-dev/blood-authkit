// Exercise the script shipped by pages.blood with a controlled clock and HTTP responses.
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
const source = readFileSync(new URL('../pages.blood', import.meta.url),'utf8')
const script = source.split('priv const SCRIPT: str = r###"')[1].split('"###')[0]

function dashboard() {
  let time = 0, status = 200, stamps = '', destination
  const calls = [], elements = {}
  const el = name => elements[name] ??= {textContent:'',getContext:()=>null}
  const data = () => ({left:'300',life:'300',refreshed:stamps})
  el('#donor').dataset = data()
  el('#sid').textContent = 'session_demo'
  const context = {
    document:{querySelector:el}, performance:{now:()=>time}, URL,
    matchMedia:()=>({matches:true}),requestAnimationFrame:()=>{},
    location:{assign:url=>{destination=url}, reload:()=>{destination='reload'}},
    DOMParser:class { parseFromString(){return {querySelector:s=>s==='#donor'?{dataset:data()}:el(s)}} },
    fetch:async (url,opts)=>{
      calls.push([url,opts.method])
      if(status===0)throw Error('offline')
      if(status===200)stamps+='123 '
      return {ok:status===200,status,url:'http://localhost:8000/dashboard',text:async()=>''}
    }
  }
  runInNewContext(script,context)
  const tick=async ms=>{
    time+=ms
    runInNewContext('stepBag(.1)',context)
    await new Promise(resolve=>setImmediate(resolve))
  }
  return {el,tick,calls,fail:code=>{status=code},destination:()=>destination,
    click:()=>el('#refresh').onsubmit({preventDefault(){}})}
}
test('manual refresh posts once for double click and stamps once',async()=>{
  const d=dashboard()
  d.click();d.click()
  await d.tick(10)
  assert.deepEqual(d.calls,[['/refresh','POST']])
  assert.equal(d.el('#tx').textContent,'1 transfusion')
  assert.equal(d.el('#refresh button').disabled,false)
})
test('outages keep the page, back off, stop polling and allow manual recovery',async()=>{
  const d=dashboard()
  d.fail(503)
  await d.tick(300000)
  assert.equal(d.el('#tx').textContent,'0 transfusions')
  await d.tick(4999)
  assert.equal(d.calls.length,1)
  d.fail(0)
  await d.tick(1);await d.tick(10000);await d.tick(30000)
  assert.equal(d.calls.length,3)
  assert.equal(d.destination(),undefined)
  d.fail(200);d.click();await d.tick(5)
  assert.equal(d.el('#tx').textContent,'1 transfusion')
})
test('expired session requests the dashboard and follows logout home',async()=>{
  const d=dashboard()
  d.fail(401);await d.tick(300001)
  assert.deepEqual(d.calls,[['/dashboard','GET']])
  assert.equal(d.destination(),'/')
})
