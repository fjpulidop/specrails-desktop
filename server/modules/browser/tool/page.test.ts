import http from 'http'
import type { AddressInfo } from 'net'
import { afterEach, describe, expect, it } from 'vitest'

/** What a test does with a page: the driver is plain JavaScript, because it is copied as it is into other projects. */
interface Page {
  url: string; said: string[]; answer: boolean | string
  text(given?: { in?: string }): string; see(text: string | RegExp, given?: { in?: string }): Page; gone(text: string | RegExp, given?: { in?: string }): Page
  value(name: string): string | boolean; options(name: string): string[]; can(name: string, given?: { in?: string }): boolean; appears(text: string): Promise<Page>
  press(name: string, given?: { in?: string; times?: number; late?: boolean }): Promise<Page>; write(name: string, value: unknown, given?: { in?: string }): Promise<Page>; enter(name: string, given?: { times?: number; late?: boolean }): Promise<Page>
  choose(name: string, option: string): Promise<Page>; tick(name: string): Promise<Page>; untick(name: string): Promise<Page>
  go(to: string): Promise<Page>; reload(): Promise<Page>; back(given?: { kept?: boolean }): Promise<Page>; open(to: string): Promise<Page>
}
const { openPage } = await import('./page.mjs' as string) as { openPage(address: string, given?: { language?: string; storage?: Record<string, string>; headers?: Record<string, string>; cookies?: Record<string, string> }): Promise<Page> }

type Answer = string | { type?: string; status?: number; headers?: Record<string, string>; body?: string; after?: number }
interface Asked { method: string; url: string; body: string; headers: http.IncomingHttpHeaders }
const open: http.Server[] = []
afterEach(() => { for (const server of open.splice(0)) { server.closeAllConnections(); server.close() } })
/** A project's own server: what it answers at each address, and what it was asked. */
async function serve(pages: Record<string, Answer | ((asked: Asked) => Answer)>): Promise<{ url: string; asked: Asked[] }> {
  const asked: Asked[] = []
  const server = http.createServer(async (request, response) => {
    let body = ''
    for await (const part of request) body += part
    const one = { method: request.method!, url: request.url!, body, headers: request.headers }
    asked.push(one)
    const at = pages[`${one.method} ${one.url.split('?')[0]}`] ?? pages[one.url.split('?')[0]!], answer = typeof at === 'function' ? at(one) : at
    const { type, status = 200, headers = {}, body: text = '', after = 0 } = typeof answer === 'string' ? { body: answer } : answer ?? { status: 404, body: 'Not found', type: 'text/plain' }
    const kind = type ?? (/\.m?js$/.test(one.url.split('?')[0]!) ? 'text/javascript' : one.url.endsWith('.css') ? 'text/css' : /^\s*[[{]/.test(text) ? 'application/json' : 'text/html')
    setTimeout(() => { response.writeHead(status, { 'content-type': kind, ...headers }); response.end(text) }, after)
  })
  open.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked }
}

/** Bookings for a workshop: the page draws the list, and a form adds one. */
const BOOKINGS = {
  '/': `<!doctype html><html lang="en"><head><title>Bookings</title><link rel="stylesheet" href="/style.css"><script type="module" src="/js/main.js"></script></head>
    <body><h1>Bookings</h1><ul id="list"></ul><p class="note">Only for staff</p>
    <form id="add"><label>Name <input name="name" required></label><label for="mail">Email</label><input id="mail" name="email" type="email"><label>Day <select name="day"><option>Monday</option><option value="tue">Tuesday</option><option disabled>Sunday</option></select></label>
    <fieldset><legend>How</legend><label><input type="radio" name="how" value="here" checked> Here</label><label><input type="radio" name="how" value="away"> At home</label></fieldset>
    <label><input type="checkbox" name="news"> Send me news</label><button>Book</button></form></body></html>`,
  '/style.css': '.note { display: none } .box { display: flex } @media print { li { display: none } }',
  '/js/main.js': `import { ask } from './ask.js'
    const list = document.querySelector('#list'), form = document.querySelector('#add')
    const draw = bookings => { list.innerHTML = bookings.map(({ id, name, day }) => \`<li data-id="\${id}"><b>\${name}</b> <span>\${day}</span> <button data-cancel>Cancel</button></li>\`).join('') || '<li>Nobody yet</li>' }
    list.onclick = async event => { if (!('cancel' in event.target.dataset)) return; if (confirm('Cancel it?')) draw(await ask('DELETE', '/api/bookings/' + event.target.closest('li').dataset.id)) }
    form.addEventListener('submit', async event => { event.preventDefault(); draw(await ask('POST', '/api/bookings', Object.fromEntries(new FormData(form)))); form.reset(); localStorage.setItem('last', 'done') })
    draw(await ask('GET', '/api/bookings'))`,
  '/js/ask.js': `export const ask = async (method, url, body) => (await fetch(url, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })).json()`,
}
async function bookings(after = 0) {
  const all: Array<Record<string, string>> = []
  const answer = () => ({ body: JSON.stringify(all), after })
  const site = await serve({ ...BOOKINGS, 'GET /api/bookings': answer, 'POST /api/bookings': ({ body }: Asked) => { all.push({ id: String(all.length + 1), ...JSON.parse(body) as object }); return answer() }, 'DELETE /api/bookings/1': () => { all.shift(); return answer() } })
  return { ...site, all }
}

describe('opening a page in a test', () => {
  it('runs its scripts, with what they import, and waits for what they ask', async () => {
    const { url, all } = await bookings(60), page = await openPage(`${url}/`)
    page.see('Nobody yet').gone('Only for staff')
    await page.write('Name', 'Ana')
    await page.write('Email', 'ana@example.com')
    await page.choose('Day', 'Tuesday')
    await page.choose('How', 'At home')
    await page.tick('Send me news')
    await page.press('Book')
    expect(all).toEqual([{ id: '1', name: 'Ana', email: 'ana@example.com', day: 'tue', how: 'away', news: 'on' }])
    expect(page.see('tue', { in: 'Ana' }).text({ in: 'Ana' })).toBe('Ana tue Cancel')
    // What was sent is empty again.
    expect([page.value('Name'), page.value('Day'), page.value('Send me news'), page.value('Here')]).toEqual(['', 'Monday', false, true])
  })

  it('does only what a person could: what is hidden, disabled or not offered cannot be used', async () => {
    const { url } = await serve({ '/': `<style>.off{display:none}.on.off{display:block}</style><button hidden>Ghost</button><button class="off">Veiled</button><button class="off on">Back</button><button disabled>Later</button><p style="visibility:hidden">Secret</p>
      <label>Size <select><option>Small</option><option disabled>Large</option></select></label><label>Code <input readonly value="A1"></label><details><summary>More</summary><p>Inside</p></details><template><p>Never</p></template>` })
    const page = await openPage(url)
    expect(page.text()).toBe('Back Later Size Small Code More')
    for (const name of ['Ghost', 'Veiled']) await expect(page.press(name)).rejects.toThrow(`There is no button «${name}». There are: «Back», «Later»`)
    await expect(page.press('Later')).rejects.toThrow('«Later» cannot be pressed: it is disabled.')
    await expect(page.choose('Size', 'Large')).rejects.toThrow('«Size» does not offer «Large», but: «Small».')
    await expect(page.write('Code', 'B2')).rejects.toThrow('it is only to be read')
    expect([page.can('Back'), page.can('Later'), page.can('Ghost'), page.options('Size')]).toEqual([true, false, false, ['Small']])
    page.gone('Inside')
    ;(await page.press('More')).see('Inside')
  })

  it('says which of several, and what is there instead', async () => {
    const { url } = await serve({ '/': '<ul><li>Pan <button>Add</button></li><li>Board <button>Add</button></li></ul><p id="said"></p><script>document.querySelector("ul").onclick = event => { if (event.target.tagName === "BUTTON") said.textContent = "Added: " + event.target.parentElement.firstChild.data }; const said = document.getElementById("said")</script>' })
    const page = await openPage(url)
    await expect(page.press('Add')).rejects.toThrow('There are 2 buttons «Add»: say which with { in: a text of its row or card }. The page shows: Pan Add Board Add')
    ;(await page.press('Add', { in: 'Board' })).see('Added: Board')
    await expect(page.press('Add', { in: 'Knife' })).rejects.toThrow('There is no «Knife» on the page.')
    expect(() => page.see('Total')).toThrow('The page does not show «Total». The page shows: Pan Add Board Add Added: Board')
    expect(() => page.see('Board', { in: 'Pan' })).toThrow('The row or card with «Pan» does not show «Board», but: Pan Add.')
    expect(() => page.gone('Pan')).toThrow('«Pan» is still there.')
  })

  it('does not send what the browser would not, and says why', async () => {
    const { url, all } = await bookings(), page = await openPage(`${url}/`)
    await expect(page.press('Book')).rejects.toThrow('The browser does not send the form: «Name», it is required.')
    await page.write('Name', 'Ana'); await page.write('Email', 'ana')
    await expect(page.press('Book')).rejects.toThrow('«Email», it is not an email address')
    expect(all).toEqual([])
  })

  it('presses Enter as a browser does, and twice as somebody in a hurry does', async () => {
    const { url, all } = await bookings(20), page = await openPage(`${url}/`)
    await page.write('Name', 'Ana')
    await page.enter('Name')
    expect(all).toHaveLength(1)
    // The page does not take care of it: the second press books again, and so does the second Enter.
    await page.write('Name', 'Eva')
    await page.press('Book', { times: 2 })
    expect(all).toHaveLength(3)
    await page.write('Name', 'Leo')
    await page.enter('Name', { times: 2 })
    expect(all).toHaveLength(5)
    const once = await serve({ '/': '<form><input aria-label="Text"><button>Send</button></form><p>0</p><script>let sent = 0; document.forms[0].onsubmit = event => { event.preventDefault(); document.querySelector("button").disabled = true; document.querySelector("p").textContent = ++sent }</script>' })
    ;(await (await openPage(once.url)).press('Send', { times: 2 })).see(/^Send 1$/)
  })

  it('presses twice as a double click does: at once, or when the page has answered the first press by then', async () => {
    // The first press brings the total and the second one pays: nobody has read it yet in a double click.
    const shop = (guard: string): Record<string, string> => ({ '/price': '27', '/': `<main></main><script>
      const main = document.querySelector('main'); let total = '', paid = 0
      const draw = () => { main.innerHTML = '<p>' + total + '</p><button>Pay</button><p>paid ' + paid + '</p>' }
      main.onclick = async event => { if (event.target.localName !== 'button'${guard}) return; if (total) paid++; else total = await (await fetch('/price')).text(); draw() }
      draw()</script>` })
    const hasty = (await serve(shop(''))).url, careful = (await serve(shop(' || event.detail > 1'))).url
    ;(await (await openPage(hasty)).press('Pay', { times: 2 })).see('paid 0')
    ;(await (await openPage(hasty)).press('Pay', { times: 2, late: true })).see('paid 1')
    const page = await openPage(careful)
    ;(await page.press('Pay', { times: 2, late: true })).see('27 Pay paid 0')
    // Whoever read it and presses again pays; what a script presses by itself is no press of anybody.
    ;(await page.press('Pay')).see('paid 1')
    const { url } = await serve({ '/': `<button>One</button><p></p><script>const [one] = document.querySelectorAll('button'), all = []; for (const type of ['click', 'dblclick']) one.addEventListener(type, event => { all.push(type + event.detail); document.querySelector('p').textContent = all.join(' ') }); one.click()</script>` })
    ;(await (await openPage(url)).press('One', { times: 2 })).see('click0 click1 click2 dblclick2')
  })

  it('goes back to the page as it was left, when it is asked for: browsers often keep it', async () => {
    const { url } = await serve({ '/': '<p>free</p><button>Pay</button><script>const [said] = document.querySelectorAll("p"); document.querySelector("button").onclick = () => { said.textContent = "paying"; location.href = "/thanks" }; addEventListener("pageshow", event => { if (event.persisted) said.textContent += ", and back" })</script>', '/thanks': '<p>Thanks</p>' })
    const page = await openPage(url)
    ;(await page.press('Pay')).see('Thanks')
    ;(await page.back({ kept: true })).see('paying, and back')
    ;(await page.press('Pay')).see('Thanks')
    // Asked for again, it starts anew.
    ;(await page.back()).see(/^free/)
  })

  it('answers what the page asks, yes unless it is told otherwise', async () => {
    const { url, all } = await bookings(), page = await openPage(`${url}/`)
    await page.write('Name', 'Ana'); await page.press('Book')
    page.answer = false
    await page.press('Cancel', { in: 'Ana' })
    expect([all.length, page.said]).toEqual([1, ['Cancel it?']])
    page.answer = true
    ;(await page.press('Cancel', { in: 'Ana' })).see('Nobody yet')
  })

  it('fails with what a script of the page throws, and with what it asks for and is not there', async () => {
    const { url } = await serve({ '/': '<button onclick="broken.now()">Go</button>', '/without': '<script src="/missing.js"></script>', '/late': '<script type="module">await fetch("/x"); undefinedThing()</script>', '/x': '1', '/after': '<button>Go</button><script>document.querySelector("button").onclick = async () => { await fetch("/x"); lateThing() }</script>' })
    const page = await openPage(url)
    await expect(page.press('Go')).rejects.toThrow('broken is not defined')
    await expect(page.go('/without')).rejects.toThrow('The page asks for /missing.js, and it is not there.')
    await expect(page.go('/late')).rejects.toThrow('undefinedThing is not defined')
    await page.go('/after')
    await expect(page.press('Go')).rejects.toThrow('lateThing is not defined')
  })

  it('goes where links, forms and scripts send it, with what the browser keeps of the person', async () => {
    const { url, asked } = await serve({
      '/': '<a href="/login">Enter</a>', '/login': '<form method="post" action="/enter"><label>Key <input name="key"></label><button name="with" value="key">Go in</button></form>',
      'POST /enter': { status: 303, headers: { location: '/home', 'set-cookie': 'session=s1; HttpOnly; Path=/' } },
      '/home': ({ headers }: Asked) => `<h1>${headers.cookie?.includes('session=s1') ? 'Welcome' : 'Who are you?'}</h1><p id="seen"></p><script>seen.textContent = document.cookie || 'no cookie to read'; localStorage.setItem('was', 'here')</script><button onclick="location.href = '/other?a=1#part'">Other</button>`.replace('seen.textContent', 'document.getElementById("seen").textContent'),
      '/other': '<p id="p"></p><script>document.getElementById("p").textContent = location.search + location.hash + " " + localStorage.getItem("was") + " " + navigator.language</script>',
    })
    const page = await openPage(url, { language: 'es-ES' })
    await page.press('Enter'); await page.write('Key', 'k 1'); await page.press('Go in')
    expect(page.see('Welcome').see('no cookie to read').url).toBe(`${url}/home`)
    expect(asked.find(one => one.method === 'POST')).toMatchObject({ body: 'key=k+1&with=key', headers: { origin: url, 'content-type': expect.stringContaining('x-www-form-urlencoded') } })
    ;(await page.press('Other')).see('?a=1#part here es-ES')
    ;(await page.back()).see('Welcome')
    ;(await (await page.open('/other')).reload()).see('here')
    // Another person has nothing of theirs.
    ;(await openPage(`${url}/home`)).see('Who are you?')
  })

  it('waits for the timers of the page, but not for the ones that never end', async () => {
    const { url } = await serve({ '/': '<p>One</p><script>setTimeout(() => { document.querySelector("p").textContent = "Two" }, 80); const again = () => setTimeout(again, 30); again(); setInterval(() => {}, 10)</script>', '/news': '<p>Quiet</p><script>setInterval(async () => { document.querySelector("p").textContent = await (await fetch("/news.txt")).text() }, 40)</script>', '/news.txt': 'News!' })
    const page = await openPage(url)
    page.see('Two')
    ;(await (await page.go('/news')).appears('News!')).gone('Quiet')
  })

  it('has several pages open at once, and leaves the names of the test alone', async () => {
    const { url } = await bookings(20), was = globalThis.fetch
    const [one, other] = await Promise.all([openPage(`${url}/`), openPage(`${url}/`)])
    await Promise.all([one.write('Name', 'Ana').then(page => page.press('Book')), other.write('Name', 'Eva')])
    expect([one.text({ in: 'Ana' }), other.value('Name')]).toEqual(['Ana Monday Cancel', 'Eva'])
    expect([globalThis.fetch === was, typeof (globalThis as { document?: unknown }).document, typeof (globalThis as { window?: unknown }).window]).toEqual([true, 'undefined', 'undefined'])
  })

  it('asks several things at once, and hears what comes little by little', async () => {
    const { url } = await serve({
      '/': `<p>-</p><button>Again</button><script>const [said] = document.querySelectorAll('p'), all = async () => { const got = await Promise.all([1, 2, 3, 4].map(n => fetch('/n?' + n).then(answer => answer.json()))); said.textContent = 'sum ' + got.reduce((sum, { n }) => sum + n, 0) }; document.querySelector('button').onclick = () => { said.textContent = ''; return all() }; all()</script>`,
      '/n': ({ url }: Asked) => ({ body: JSON.stringify({ n: Number(url.split('?')[1]) }), after: 5 }),
    })
    const page = await openPage(url)
    page.see('sum 10')
    ;(await page.press('Again', { times: 2 })).see('sum 10')
    const news = http.createServer((request, response) => {
      if (request.url !== '/news') { response.writeHead(200, { 'content-type': 'text/html' }); return response.end('<p>-</p><script>(async () => { const reader = (await fetch("/news")).body.getReader(), read = new TextDecoder(); for (;;) { const { done, value } = await reader.read(); if (done) break; document.querySelector("p").textContent += read.decode(value) } })()</script>') }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('one ')
      setTimeout(() => response.write('two '), 30)
      setTimeout(() => response.end('three'), 60)
    })
    open.push(news)
    await new Promise<void>(resolve => news.listen(0, '127.0.0.1', resolve))
    ;(await (await openPage(`http://127.0.0.1:${(news.address() as AddressInfo).port}`)).appears('three')).see('-one two three')
  })

  it('puts what is open in front of the rest', async () => {
    const { url } = await serve({ '/': '<button id="open">Delete</button><dialog><p>Sure?</p><form method="dialog"><button value="yes">Yes</button><button value="no">No</button></form></dialog><p id="said"></p><script>const box = document.querySelector("dialog"); document.getElementById("open").onclick = () => box.showModal(); box.addEventListener("close", () => { document.getElementById("said").textContent = "Said " + box.returnValue })</script>' })
    const page = await openPage(url)
    page.gone('Sure?')
    ;(await page.press('Delete')).see('Sure?')
    await expect(page.press('Delete')).rejects.toThrow('There is no button «Delete» in the dialog that is open. There are: «Yes», «No».')
    ;(await page.press('No')).see('Said no').gone('Sure?')
  })

  it('understands what a small page is written with', async () => {
    const { url } = await serve({ '/': `<body><table><tr><td>A<td>1<tr><td>B<td>2</table><p>one<p>two &amp; caf&eacute; &#8364; <br>three<ul><li class="x first">a<li>b</ul><script>
      const $ = (selector, from = document) => [...from.querySelectorAll(selector)]
      const said = []
      const say = (...parts) => said.push(parts.join(' '))
      say($('tr').length, $('td:last-child').map(cell => cell.textContent).join(''), $('ul > li.x:not(.y)').length, $('li + li, p ~ ul').length, $('[class^="x"]')[0].className, $('li:nth-child(2)')[0].innerText)
      const box = document.createElement('div'); box.className = 'box wide'; box.dataset.orderId = 7; box.style.display = 'none'; box.classList.toggle('wide'); box.classList.add('new')
      box.append('text', document.createElement('b')); box.insertAdjacentHTML('afterbegin', '<i title="a &quot;b&quot;">x</i>'); document.body.append(box)
      say(box.outerHTML); say(Object.keys(box.dataset), box.closest('body') === document.body, box.contains(box.firstChild), box.children.length, box.firstElementChild.nextElementSibling.tagName)
      const copy = box.cloneNode(true); copy.removeAttribute('style'); box.replaceWith(copy); say(copy.isConnected, box.isConnected, new URLSearchParams({ a: 1 }).toString())
      copy.addEventListener('made', event => say(event.detail.n, event.target === copy.firstChild), { once: true }); for (const _ of [1, 2]) copy.firstChild.dispatchEvent(new CustomEvent('made', { bubbles: true, detail: { n: 3 } }))
      history.pushState({ n: 1 }, '', '/next'); addEventListener('popstate', event => say(event.state, location.pathname)); history.back()
      setTimeout(() => { document.querySelector('p').textContent = said.join(' | ') }, 30)
    </script>` })
    const page = await openPage(url)
    page.see('two & café € three')
    expect(page.text()).toContain('2 12 1 2 x first b | <div class="box new" data-order-id="7" style="display: none"><i title="a &quot;b&quot;">x</i>text<b></b></div> | orderId true true 2 B | true false a=1 | 3 true | /')
  })
})
