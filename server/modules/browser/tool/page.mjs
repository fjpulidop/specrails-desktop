/* eslint-disable */
// @ts-nocheck
/**
 * Page driver: opens a page of this project in a test, as whoever uses it would. Its own server answers, its own
 * scripts run, and only what a person could read, press or fill in can be read, pressed or filled in. Nothing to
 * install, and no browser: Node 18 or later.
 *
 *   const page = await openPage(`${url}/`, { language: 'es-ES' })
 *   await page.press('Add', { in: 'Iron pan' })     // a button, link or tab by its name; `in`: a text of its row or card
 *   await page.press('Pay', { times: 2 })           // a double click: the second press comes at once, with event.detail 2
 *   await page.press('Pay', { times: 2, late: true })   // the same, when the page has answered the first press by then
 *   await page.write('Email', 'ana@example.com')    // in the field with that label, and leaves it
 *   await page.enter('Email')                       // presses Enter in it; times and late, as with press
 *   await page.choose('Delivery', 'Pick up')        // an option of a list, or of a group
 *   await page.tick('I agree')                      // and untick()
 *   page.see('Total 31.95 €')                       // fails saying what the page shows; gone() is the opposite
 *   page.see('Sent', { in: 'ana@example.com' })     // in the row or card with that text
 *   await page.appears('Ready')                     // waits for what arrives by itself
 *   page.text({ in: 'Ana' }), page.value('Email'), page.options('Delivery'), page.can('Pay'), page.url
 *   await page.go('/orders'), page.reload(), page.back(), page.open('/')   // open(): a second tab of the same person
 *   await page.back({ kept: true })                 // the page as it was left, which browsers often keep: `pageshow`, persisted
 *
 * Each step waits until the page has had the answers it asked for, and fails with what its scripts threw, or with why
 * the browser would not send a form. Nothing is drawn: sizes, colours and what covers what are for a real browser.
 */
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'

/** How long a page may take to be still, and how long the timers of its own that are waited for. */
const LIMIT = 10_000, SOON = 1_000
const { setTimeout, setInterval, clearTimeout, setImmediate, performance } = globalThis
/** The page whose script is running: what its scripts call `document` or `fetch` is its own, and the test keeps its own. */
const running = new AsyncLocalStorage()

// Reading what is written --------------------------------------------------------------------------------------------

const words = text => new Set(text.split(' ')), clean = text => String(text).replace(/\s+/g, ' ').trim()
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', euro: '€', copy: '©', times: '×', middot: '·', hellip: '…', ndash: '–', mdash: '—', laquo: '«', raquo: '»', rarr: '→', larr: '←' }
const ACCENTS = { acute: '\u0301', grave: '\u0300', circ: '\u0302', uml: '\u0308', tilde: '\u0303', cedil: '\u0327' }
const decode = text => text.replace(/&(?:#x([\da-f]+)|#(\d+)|([a-z])(acute|grave|circ|uml|tilde|cedil)|(\w+));/gi, (all, hex, code, letter, accent, name) =>
  hex || code ? String.fromCodePoint(hex ? parseInt(hex, 16) : code) : letter ? (letter + ACCENTS[accent]).normalize('NFC') : NAMED[name] ?? all)
const encode = text => text.replace(/[&<>"]/g, sign => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign])
const dashed = name => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)

const VOID = words('area base br col embed hr img input link meta source track wbr path circle rect line polyline polygon ellipse use')
const RAW = words('script style textarea title')
/** What an element ends when it starts, if it was left open. */
const ENDS = { li: 'li', option: 'option', optgroup: 'option optgroup', tr: 'td th tr', td: 'td th', th: 'td th', tbody: 'td th tr thead', tfoot: 'td th tr tbody', dt: 'dt dd', dd: 'dt dd' }
const ENDS_A_PARAGRAPH = words('address article aside blockquote details dialog div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul')
/** Reads `html` into `into`; `ran`: a script was read. */
function parse(html, into, ran = () => {}) {
  const document = into.ownerDocument ?? into, token = /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>|[^<]+|</gi
  let at = into
  for (let found; (found = token.exec(html));) {
    const [all, closing, name, rest] = found, tag = name?.toLowerCase()
    if (!tag) { if (!all.startsWith('<!')) at.append(decode(all)); continue }
    if (closing) { let up = at; while (up !== into && up.localName !== tag) up = up.parentNode; if (up !== into) at = up.parentNode; continue }
    while (at !== into && (ENDS[tag]?.split(' ').includes(at.localName) || (at.localName === 'p' && ENDS_A_PARAGRAPH.has(tag)))) at = at.parentNode
    if (tag === 'tr' && at.localName === 'table') at = at.appendChild(document.createElement('tbody'))
    const element = at.appendChild(document.createElement(tag))
    for (const [, key, a, b, c] of rest.matchAll(/([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) element.setAttribute(key, decode(a ?? b ?? c ?? ''))
    if (RAW.has(tag)) {
      const end = html.slice(token.lastIndex).search(new RegExp(`</${tag}`, 'i')), stop = end < 0 ? html.length : token.lastIndex + end
      element.append(/^[st][cy]/.test(tag) ? html.slice(token.lastIndex, stop) : decode(html.slice(token.lastIndex, stop)))
      token.lastIndex = html.indexOf('>', stop) + 1 || html.length
      if (tag === 'script') ran(element)
    } else if (!VOID.has(tag)) at = element
  }
}

const WORD = '(?:[\\w-]|[^\\x00-\\x7f]|\\\\.)+'
const PIECE = new RegExp(`\\s*([>+~])\\s*|(\\s+)|#(${WORD})|\\.(${WORD})|\\[\\s*([\\w-]+)\\s*(?:([~|^$*]?=)\\s*(?:"([^"]*)"|'([^']*)'|([^\\]\\s]+))\\s*i?\\s*)?\\]|:([\\w:-]+)(?:\\(((?:[^()]|\\([^()]*\\))*)\\))?|(\\*|${WORD})`, 'gy')
const ATTRIBUTE = { '=': (is, given) => is === given, '~=': (is, given) => is.split(/\s+/).includes(given), '|=': (is, given) => is === given || is.startsWith(`${given}-`), '^=': (is, given) => is.startsWith(given), '$=': (is, given) => is.endsWith(given), '*=': (is, given) => is.includes(given) }
const place = element => element.parentNode.children.indexOf(element) + 1
const PSEUDO = {
  not: (element, given, root) => !fits(element, given, root), is: (element, given, root) => fits(element, given, root), has: (element, given) => [...within(element)].some(one => fits(one, given, element)), scope: (element, _, root) => element === root,
  checked: element => element.localName === 'option' ? element.selected : !!element.checked, disabled: element => isDisabled(element), enabled: element => !isDisabled(element), empty: element => !element.childNodes.length,
  'first-child': element => place(element) === 1, 'last-child': element => !element.nextElementSibling, 'nth-child': (element, given) => given === 'odd' ? place(element) % 2 === 1 : given === 'even' ? place(element) % 2 === 0 : place(element) === Number(given),
}
const compiled = new Map()
/** A selector as its alternatives, each with its steps and how each joins the one before. */
function compile(selector) {
  if (!compiled.has(selector)) compiled.set(selector, (selector.match(/(?:[^,([]|\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])+/g) ?? ['']).map(one => {
    const steps = [{ tests: [] }], text = one.trim()
    for (PIECE.lastIndex = 0; PIECE.lastIndex < text.length || !text;) {
      const found = text && PIECE.exec(text)
      if (!found) throw new SyntaxError(`'${selector}' is not a valid selector`)
      const [, joint, space, id, name, attribute, how, a, b, c, pseudo, given, tag] = found, { tests } = steps.at(-1), plain = text => text.replace(/\\(.)/g, '$1')
      if (joint || space) steps.push({ joint: joint ?? ' ', tests: [] })
      else if (id) tests.push(element => element.id === plain(id))
      else if (name) tests.push(element => element.classList.contains(plain(name)))
      else if (attribute) tests.push(element => element.hasAttribute(attribute) && (!how || ATTRIBUTE[how](element.getAttribute(attribute), a ?? b ?? c)))
      else if (pseudo) tests.push((element, root) => !!PSEUDO[pseudo]?.(element, given, root))
      else if (tag !== '*') tests.push(element => element.localName === tag.toLowerCase())
    }
    return steps
  }))
  return compiled.get(selector)
}
function reaches(element, steps, at, root) {
  if (!element || !steps[at].tests.every(test => test(element, root))) return false
  const { joint } = steps[at], next = joint === '>' || joint === ' ' ? 'parentElement' : 'previousElementSibling'
  if (!at) return true
  for (let other = element[next]; other; other = other[next]) { if (reaches(other, steps, at - 1, root)) return true; if (joint === '>' || joint === '+') return false }
  return false
}
const fits = (element, selector, root = element) => compile(selector).some(steps => reaches(element, steps, steps.length - 1, root))
/** Every element inside, in the order they are read. What is in a template is not in the page. */
function* within(node) { for (const child of node.children) { yield child; if (child.localName !== 'template') yield* within(child) } }

// What can be seen ---------------------------------------------------------------------------------------------------

const declarations = text => Object.fromEntries(text.split(';').map(item => { const at = item.indexOf(':'); return [item.slice(0, at).trim(), item.slice(at + 1).replace(/!important/, '').trim()] }).filter(([name]) => name))
/** The rules of a style sheet that show or hide something, but for those of some screens only. */
const showing = css => [...css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{;]*(;|\{(?:[^{}]|\{[^{}]*\})*\})/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), ...declarations(body) })).filter(rule => rule.display || rule.visibility)
const UNSEEN = 'head, script, style, template, title, noscript, datalist, [hidden], dialog:not([open]), details:not([open]) > :not(summary)'
/** Whether the element by itself is out of sight, whatever holds it. */
function isHidden(element) {
  let { display, visibility } = { display: fits(element, UNSEEN) ? 'none' : '' }
  for (const rule of [...element.ownerDocument.rules(), { selector: '*', ...declarations(element.getAttribute('style') ?? '') }]) if ((rule.display || rule.visibility) && fits(element, rule.selector)) { display = rule.display ?? display; visibility = rule.visibility ?? visibility }
  return display === 'none' || visibility === 'hidden'
}
const isShown = element => { for (let at = element; at?.nodeType === 1; at = at.parentNode) if (isHidden(at)) return false; return true }

const INLINE = words('a abbr b bdi cite code data del dfn em i ins kbd mark q s samp small span strong sub sup time u var')
/** What a person reads in it, `skipping` one of the things it holds. */
function read(node, skipping) {
  if (node.nodeType === 3) return node.data
  if (node === skipping || (node.nodeType === 1 && (isHidden(node) || node.localName === 'textarea'))) return ''
  if (node.localName === 'input') return /^(submit|button|reset)$/.test(node.type) ? node.value : ''
  let text = '', isAfterElement = false
  for (const child of node.localName === 'select' ? node.selectedOptions : node.childNodes) {
    const isBlock = child.nodeType === 1 && !INLINE.has(child.localName)
    text += (isBlock || (isAfterElement && child.nodeType === 1) ? ' ' : '') + read(child, skipping) + (isBlock ? ' ' : '')
    isAfterElement = child.nodeType === 1
  }
  return text
}
/** What it is called by whoever uses it: its label, its own text, or what is said aloud. */
function namesOf(element) {
  const said = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(id => id && element.ownerDocument.getElementById(id)?.textContent).join(' ')
  const isField = element.matches(FIELDS)
  return [said, element.getAttribute('aria-label'), ...(isField ? element.labels.map(label => read(label, element)) : [read(element), element.querySelector('img')?.alt]), element.placeholder, element.title, element.alt, isField ? element.name : ''].map(name => clean(name ?? '')).filter(Boolean)
}

// The document -------------------------------------------------------------------------------------------------------

class PageEvent {
  constructor(type, given) { Object.assign(this, { bubbles: false, cancelable: false, detail: null }, given, { type, target: null, currentTarget: null, defaultPrevented: false }) }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true }
  stopPropagation() { this.isStopped = true }
  stopImmediatePropagation() { this.isStopped = this.isOver = true }
}
const fire = (target, type, given) => target.dispatchEvent(new PageEvent(type, { bubbles: true, ...given }))
/** What a script of the page throws, then or later, does not stop the rest: the step that made it run fails with it. */
function attempt(work) {
  const visit = running.getStore()?.visit, note = error => { if (!visit) throw error; visit.errors.push(error) }
  try { const given = work(); if (visit && typeof given?.catch === 'function') given.catch(note); return given } catch (error) { note(error) }
}

class Target {
  listeners = []
  addEventListener(type, handler, given) {
    const { capture = false, once = false, signal } = typeof given === 'object' && given ? given : { capture: !!given }
    if (!handler || this.listeners.some(other => other.type === type && other.handler === handler && other.capture === capture)) return
    this.listeners.push({ type, handler, capture, once })
    signal?.addEventListener('abort', () => this.removeEventListener(type, handler, capture))
  }
  removeEventListener(type, handler, given) { const capture = !!(given?.capture ?? given); this.listeners = this.listeners.filter(other => other.type !== type || other.handler !== handler || other.capture !== capture) }
  dispatchEvent(event) {
    const all = [this]
    for (let at = this.parentNode; at; at = at.parentNode) all.push(at)
    if (all.at(-1).defaultView) all.push(all.at(-1).defaultView)
    event.target = this
    event.composedPath = () => all
    const tell = (target, isFirst) => {
      event.currentTarget = target
      for (const { type, handler, capture, once } of [...target.listeners]) {
        if (type !== event.type || capture !== isFirst || event.isOver) continue
        if (once) target.removeEventListener(type, handler, capture)
        attempt(() => typeof handler === 'function' ? handler.call(target, event) : handler.handleEvent(event))
      }
      const written = target[`on${event.type}`] === undefined && target.getAttribute?.(`on${event.type}`)
      const own = written ? vm.compileFunction(`with (this) { ${written}\n}`, ['event'], { parsingContext: target.ownerDocument.defaultView }) : target[`on${event.type}`]
      if (!isFirst && !event.isOver && own && attempt(() => own.call(target, event)) === false) event.preventDefault()
    }
    for (const target of [...all].reverse()) if (!event.isStopped) tell(target, true)
    for (const target of all) if (!event.isStopped && (target === this || event.bubbles)) tell(target, false)
    return !event.defaultPrevented
  }
}

class Node extends Target {
  parentNode = null
  childNodes = []
  constructor(document) { super(); this.ownerDocument = document }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null }
  get children() { return this.childNodes.filter(child => child.nodeType === 1) }
  get firstChild() { return this.childNodes[0] ?? null }
  get lastChild() { return this.childNodes.at(-1) ?? null }
  get firstElementChild() { return this.children[0] ?? null }
  get lastElementChild() { return this.children.at(-1) ?? null }
  get childElementCount() { return this.children.length }
  beside(by, all = this.parentNode?.childNodes ?? []) { return all[all.indexOf(this) + by] ?? null }
  get nextSibling() { return this.beside(1) }
  get previousSibling() { return this.beside(-1) }
  get nextElementSibling() { return this.beside(1, this.parentNode?.children) }
  get previousElementSibling() { return this.beside(-1, this.parentNode?.children) }
  get isConnected() { return this.ownerDocument.contains(this) }
  get textContent() { return this.childNodes.map(child => child.textContent).join('') }
  set textContent(text) { this.replaceChildren(...(text === null || text === '' ? [] : [text])) }
  contains(node) { for (let at = node; at; at = at.parentNode) if (at === this) return true; return false }
  asNodes(items) { return items.flatMap(item => !(item instanceof Node) ? new Text(item, this.ownerDocument ?? this) : item.nodeType === 11 ? [...item.childNodes] : item) }
  insertBefore(node, before) { for (const item of this.asNodes([node])) { item.remove(); this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, item); item.parentNode = this } return node }
  appendChild(node) { return this.insertBefore(node) }
  removeChild(node) { node.remove(); return node }
  replaceChild(node, old) { this.insertBefore(node, old); old.remove(); return old }
  remove() { if (this.parentNode) this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1); this.parentNode = null }
  append(...items) { for (const item of this.asNodes(items)) this.insertBefore(item) }
  prepend(...items) { const { firstChild } = this; for (const item of this.asNodes(items)) this.insertBefore(item, firstChild) }
  before(...items) { for (const item of this.asNodes(items)) this.parentNode.insertBefore(item, this) }
  after(...items) { const { nextSibling, parentNode } = this; for (const item of this.asNodes(items)) parentNode.insertBefore(item, nextSibling) }
  replaceWith(...items) { this.before(...items); this.remove() }
  replaceChildren(...items) { for (const child of [...this.childNodes]) child.remove(); this.append(...items) }
  cloneNode(isDeep) { const copy = this.copy(); if (isDeep) copy.append(...this.childNodes.map(child => child.cloneNode(true))); return copy }
  querySelector(selector) { for (const element of within(this)) if (fits(element, selector, this)) return element; return null }
  querySelectorAll(selector) { return [...within(this)].filter(element => fits(element, selector, this)) }
  getElementsByTagName(tag) { return this.querySelectorAll(tag) }
  getElementsByClassName(names) { return this.querySelectorAll(names.trim().replace(/^|\s+/g, '.')) }
}
class Text extends Node {
  nodeType = 3
  constructor(data, document) { super(document); this.data = String(data) }
  get textContent() { return this.data }
  set textContent(data) { this.data = String(data) }
  copy() { return new Text(this.data, this.ownerDocument) }
}
class Fragment extends Node { nodeType = 11; copy() { return new Fragment(this.ownerDocument) } }

const isToggle = element => element.localName === 'input' && /^(checkbox|radio)$/.test(element.type)
const isDisabled = element => element.disabled || !!element.closest('fieldset[disabled]')
const groupOf = radio => radio.ownerDocument.querySelectorAll('input[type=radio]').filter(other => other.name === radio.name && other.form === radio.form)
class Element extends Node {
  nodeType = 1
  given = new Map()
  constructor(name, document) { super(document); this.localName = name; this.tagName = this.nodeName = name.toUpperCase() }
  copy() { const copy = this.ownerDocument.createElement(this.localName); for (const [name, value] of this.given) copy.given.set(name, value); return copy }
  getAttribute(name) { return this.given.get(name.toLowerCase()) ?? null }
  setAttribute(name, value) { this.given.set(name.toLowerCase(), String(value)) }
  hasAttribute(name) { return this.given.has(name.toLowerCase()) }
  removeAttribute(name) { this.given.delete(name.toLowerCase()) }
  toggleAttribute(name, isOn = !this.hasAttribute(name)) { if (isOn) this.setAttribute(name, ''); else this.removeAttribute(name); return isOn }
  get attributes() { return [...this.given].map(([name, value]) => ({ name, value })) }
  matches(selector) { return fits(this, selector) }
  closest(selector) { for (let at = this; at?.nodeType === 1; at = at.parentNode) if (fits(at, selector)) return at; return null }
  get classList() {
    const names = this.className.split(/\s+/).filter(Boolean), write = all => { this.className = [...new Set(all)].join(' ') }, contains = name => names.includes(name)
    const add = (...more) => write([...names, ...more]), remove = (...less) => write(names.filter(name => !less.includes(name)))
    return Object.assign(names, { contains, add, remove, toggle: (name, isOn = !contains(name)) => { (isOn ? add : remove)(name); return isOn }, replace: (old, name) => write(names.map(one => one === old ? name : one)) })
  }
  get dataset() {
    const key = name => `data-${dashed(String(name))}`, has = (_, name) => this.hasAttribute(key(name)), get = (_, name) => this.getAttribute(key(name)) ?? undefined
    return new Proxy({}, { has, get, set: (_, name, value) => { this.setAttribute(key(name), value); return true }, deleteProperty: (_, name) => { this.removeAttribute(key(name)); return true }, getOwnPropertyDescriptor: (_, name) => has(_, name) ? { value: get(_, name), enumerable: true, configurable: true } : undefined,
      ownKeys: () => [...this.given.keys()].filter(name => name.startsWith('data-')).map(name => name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())) })
  }
  get style() {
    const all = () => declarations(this.getAttribute('style') ?? ''), setProperty = (name, value) => this.setAttribute('style', Object.entries({ ...all(), [name]: value ?? '' }).filter(([, text]) => text !== '').map(pair => pair.join(': ')).join('; '))
    const known = { setProperty, removeProperty: name => setProperty(name, ''), getPropertyValue: name => all()[name] ?? '' }
    return new Proxy(known, { get: (_, name) => known[name] ?? all()[dashed(String(name))] ?? '', set: (_, name, value) => { if (name === 'cssText') this.setAttribute('style', value); else setProperty(dashed(name), value); return true } })
  }
  get innerHTML() { return this.childNodes.map(child => child.outerHTML ?? (RAW.has(this.localName) ? child.data : encode(child.data))).join('') }
  set innerHTML(html) { this.replaceChildren(); parse(String(html), this) }
  get outerHTML() { return `<${this.localName}${this.attributes.map(({ name, value }) => ` ${name}="${encode(value)}"`).join('')}>${VOID.has(this.localName) ? '' : `${this.innerHTML}</${this.localName}>`}` }
  get innerText() { return clean(read(this)) }
  set innerText(text) { this.textContent = text }
  /** What a template holds. */
  get content() { const all = new Fragment(this.ownerDocument); all.childNodes = this.childNodes; return all }
  insertAdjacentHTML(where, html) { const all = new Element('div', this.ownerDocument); parse(html, all); this.insertAdjacentElement(where, ...all.childNodes) }
  insertAdjacentElement(where, ...items) { this[{ beforebegin: 'before', afterbegin: 'prepend', beforeend: 'append', afterend: 'after' }[where]](...items) }

  get type() { return this.getAttribute('type')?.toLowerCase() ?? { input: 'text', button: 'submit', select: 'select-one' }[this.localName] ?? '' }
  set type(value) { this.setAttribute('type', value) }
  get value() { return this.localName === 'select' ? this.selectedOptions[0]?.value ?? '' : this.written ?? this.getAttribute('value') ?? (isToggle(this) ? 'on' : /^(option|textarea)$/.test(this.localName) ? this.textContent.trim() : '') }
  set value(value) { if (this.localName === 'select') for (const option of this.options) option.selected = option.value === String(value); else this.written = this.type === 'number' && Number.isNaN(Number(value)) ? '' : String(value ?? '') }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value) }
  get checked() { return isToggle(this) ? this.ticked ?? this.hasAttribute('checked') : undefined }
  set checked(is) { if (is && this.type === 'radio') for (const other of groupOf(this)) other.ticked = false; this.ticked = !!is }
  get options() { return this.querySelectorAll('option') }
  get selectedOptions() { const { options } = this, chosen = options.filter(option => option.selected); return chosen.length || this.multiple ? chosen : options.filter(option => !option.disabled).slice(0, 1) }
  get selectedIndex() { return this.options.indexOf(this.selectedOptions[0]) }
  set selectedIndex(at) { this.options.forEach((option, index) => { option.selected = index === at }) }
  get selected() { return this.chosen ?? this.hasAttribute('selected') }
  set selected(is) { const list = this.closest('select'); if (is && !list?.multiple) for (const other of list?.options ?? []) other.chosen = false; this.chosen = !!is }
  get form() { return this.hasAttribute('form') ? this.ownerDocument.getElementById(this.getAttribute('form')) : this.parentElement?.closest('form') ?? null }
  get control() { return this.htmlFor ? this.ownerDocument.getElementById(this.htmlFor) : this.querySelector(FIELDS) }
  get labels() { return this.ownerDocument.querySelectorAll('label').filter(label => label.control === this) }
  get elements() { const all = this.ownerDocument.querySelectorAll('button, input, select, textarea').filter(field => field.form === this); for (const field of all) for (const name of [field.id, field.name]) if (name && !(name in all)) all[name] = field.type === 'radio' ? Object.assign(groupOf(field), { value: groupOf(field).find(one => one.checked)?.value ?? '' }) : field; return all }
  /** Why the browser would not send a form with this field as it is. */
  get validationMessage() {
    const { value, type } = this, set = name => this.getAttribute(name), number = type === 'number' || type === 'range' ? Number : text => text
    if (!this.matches(FIELDS) || isDisabled(this) || this.readOnly) return ''
    if (this.refusal || (this.required && !(type === 'radio' ? groupOf(this).some(one => one.checked) : isToggle(this) ? this.checked : value))) return this.refusal || 'it is required'
    if (!value || isToggle(this)) return ''
    if (type === 'email' && !/^[^\s@]+@[^\s@]+$/.test(value)) return 'it is not an email address'
    if (set('pattern') && !new RegExp(`^(?:${set('pattern')})$`, 'u').test(value)) return 'it does not have the form that is asked for'
    if (set('min') && number(value) < number(set('min'))) return `the least is ${set('min')}`
    return set('max') && number(value) > number(set('max')) ? `the most is ${set('max')}` : type === 'number' && !set('step') && !Number.isInteger(Number(value)) ? 'it is not a whole number' : ''
  }
  setCustomValidity(text) { this.refusal = text }
  checkValidity() { return !(this.localName === 'form' ? this.elements : [this]).filter(field => field.validationMessage && (fire(field, 'invalid', { bubbles: false }), true)).length }
  reportValidity() { return this.checkValidity() }
  reset() { fire(this, 'reset'); for (const field of this.elements) { field.written = field.ticked = undefined; for (const option of field.options) option.chosen = undefined } }
  requestSubmit(button) {
    if (!this.hasAttribute('novalidate') && !button?.hasAttribute('formnovalidate') && !this.checkValidity()) { const field = this.elements.find(one => one.validationMessage); running.getStore().visit.refusal = `The browser does not send the form: «${namesOf(field)[0]}», ${field.validationMessage}.` } else if (fire(this, 'submit', { cancelable: true, submitter: button ?? null })) this.submit(button)
  }
  submit(button) {
    const { visit } = running.getStore(), from = name => button?.getAttribute(`form${name}`) ?? this.getAttribute(name), url = new URL(from('action') || visit.url, visit.url), data = new visit.window.FormData(this, button), method = (from('method') ?? 'get').toUpperCase()
    if (method === 'DIALOG') return this.closest('dialog').close(button?.value)
    if (method === 'GET') url.search = new URLSearchParams(data)
    visit.leave(url, method === 'GET' ? {} : { method, body: from('enctype') ? data : new URLSearchParams(data) })
  }
  /** What a click does, whoever gives it: what the page makes of it, and then what the browser does by itself. */
  click({ detail = 0 } = {}) {
    if (isDisabled(this)) return
    const isBox = isToggle(this), was = this.checked, other = isBox && groupOf(this).find(one => one.checked)
    if (isBox) this.checked = this.type === 'radio' || !was
    const isFree = fire(this, 'click', { cancelable: true, button: 0, detail })
    if (isBox) { if (!isFree) { this.checked = was; if (other) other.checked = true } else if (this.checked !== was) { fire(this, 'input'); fire(this, 'change') } return }
    const acts = isFree && this.closest('a[href], button, input, summary, label')
    if (!acts || isDisabled(acts)) return
    if (acts.localName === 'label') { if (acts.control && !acts.control.contains(this)) { acts.control.focus(); acts.control.click() } } else if (acts.localName === 'summary') { acts.parentElement.open = !acts.parentElement.open; fire(acts.parentElement, 'toggle') } else if (acts.localName === 'a') running.getStore().visit.leave(acts.getAttribute('href'))
    else if (acts.type === 'reset') acts.form?.reset()
    else if (/^(submit|image)$/.test(acts.type)) acts.form?.requestSubmit(acts)
  }
  focus() { const { ownerDocument: document } = this, before = document.activeElement; if (before === this) return; document.focused = this; fire(before, 'blur', { bubbles: false }); fire(before, 'focusout'); fire(this, 'focus', { bubbles: false }); fire(this, 'focusin') }
  blur() { this.ownerDocument.focused = null; fire(this, 'blur', { bubbles: false }); fire(this, 'focusout') }
  show() { this.open = true }
  showModal() { this.open = this.isModal = true }
  close(value) { if (!this.open) return; this.open = this.isModal = false; this.returnValue = value ?? this.returnValue ?? ''; fire(this, 'close', { bubbles: false }) }
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 } }
  scrollIntoView() {}
  select() {}
}
/** The properties that are an attribute with the same name, or almost. */
const reflect = (names, get, set) => { for (const name of names.split(' ')) { const own = { className: 'class', htmlFor: 'for' }[name] ?? name; Object.defineProperty(Element.prototype, name, { get() { return get(this, own) }, set(value) { set(this, own, value) } }) } }
reflect('id name title placeholder alt lang dir role min max step pattern className htmlFor method target rel', (element, name) => element.getAttribute(name) ?? '', (element, name, value) => element.setAttribute(name, value))
reflect('hidden disabled required multiple open readOnly', (element, name) => element.hasAttribute(name), (element, name, is) => element.toggleAttribute(name, !!is))
reflect('href src action', (element, name) => element.hasAttribute(name) ? new URL(element.getAttribute(name), running.getStore()?.visit.url).href : '', (element, name, value) => element.setAttribute(name, value))
reflect('maxLength tabIndex colSpan rowSpan', (element, name) => Number(element.getAttribute(name) ?? -1), (element, name, value) => element.setAttribute(name, value))

class Document extends Node {
  nodeType = 9
  sheets = []
  get documentElement() { return this.children[0] }
  get head() { return this.querySelector('head') }
  get body() { return this.querySelector('body') }
  createElement(name) {
    const element = new Element(name.toLowerCase(), this)
    // The fields of a form are also there by their name: `form.email`.
    return element.localName === 'form' ? new Proxy(element, { get: (form, name, self) => name in form || typeof name !== 'string' ? Reflect.get(form, name, self) : form.elements[name] }) : element
  }
  createElementNS(_, name) { return this.createElement(name) }
  createTextNode(text) { return new Text(text, this) }
  createDocumentFragment() { return new Fragment(this) }
  importNode(node, isDeep) { return node.cloneNode(isDeep) }
  getElementById(id) { for (const element of within(this)) if (element.id === id) return element; return null }
  getElementsByName(name) { return this.querySelectorAll(`[name="${name}"]`) }
  get forms() { return this.querySelectorAll('form') }
  get activeElement() { return this.focused?.isConnected ? this.focused : this.body }
  get title() { return clean(this.querySelector('title')?.textContent ?? '') }
  set title(text) { (this.querySelector('title') ?? this.head.appendChild(this.createElement('title'))).textContent = text }
  rules() { const css = [...this.sheets, ...this.querySelectorAll('style').map(style => style.textContent)].join('\n'); if (this.read?.css !== css) this.read = { css, all: showing(css) }; return this.read.all }
}

// The browser of one person --------------------------------------------------------------------------------------------

function storage(given = {}) {
  const kept = new Map(Object.entries(given)), known = { getItem: key => kept.get(String(key)) ?? null, setItem: (key, value) => { kept.set(String(key), String(value)) }, removeItem: key => { kept.delete(String(key)) }, clear: () => kept.clear(), key: at => [...kept.keys()][at] ?? null }
  return new Proxy({}, { get: (_, name) => name === 'length' ? kept.size : known[name] ?? kept.get(name), set: (_, name, value) => { kept.set(name, String(value)); return true }, deleteProperty: (_, name) => { kept.delete(name); return true }, ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (_, name) => kept.has(name) ? { value: kept.get(name), enumerable: true, configurable: true } : undefined })
}
/** What an import or an export takes from another file. */
const IMPORTS = /((?:^|[;}\s*/])(?:import|export)\b(?:[^'"`;()]*?\bfrom)?\s*|\bimport\(\s*)(["'])(\.{0,2}\/[^"'\n]+|https?:[^"'\n]+)\2/g
let folder, visits = 0
const shared = new Set()

/** One document in a tab, until the next one. */
class Visit {
  errors = []
  waiting = new Set()
  timers = new Map()
  document = new Document(null)
  constructor(tab, url) { this.tab = tab; this.url = url; this.window = this.document.defaultView = this.windowOf(); this.context = vm.createContext(this.window) }
  leave(to, given) { this.tab.next = { to: new URL(to, this.url).href, ...given } }
  /** Runs what belongs to the page. In a module `document` is nobody's by itself: each name is looked up for the page that runs. */
  run(work, since = 0) {
    for (const name of Object.keys(this.window)) {
      if (shared.has(name) || this.window[name] === globalThis[name]) continue
      shared.add(name)
      let own = Object.getOwnPropertyDescriptor(globalThis, name)
      Object.defineProperty(globalThis, name, { configurable: true, get() { const visit = running.getStore()?.visit; return visit ? visit.window[name] : own && 'value' in own ? own.value : own?.get?.call(globalThis) }, set(value) { const visit = running.getStore()?.visit; if (visit) visit.window[name] = value; else own = { value } } })
    }
    return running.run({ visit: this, since }, () => attempt(work))
  }
  /** Until it ends, the page is not still. */
  async wait(what, work) { const item = { what }; this.waiting.add(item); try { return await work() } finally { this.waiting.delete(item) } }

  windowOf() {
    const visit = this, { tab, document } = this, { person } = tab, window = new Target()
    const later = (work, wait = 0, ...given) => {
      const since = (running.getStore()?.since ?? 0) + Math.max(wait, 1), id = ++visits, item = { what: `a timer of ${wait} ms` }
      if (since <= SOON) visit.waiting.add(item) // one that comes again and again is not waited for: the page would never be still
      const start = wait => {
        // The time of the page only goes on while the test waits for it: nothing of it runs once the test has ended.
        const timer = setTimeout(() => { if (!tab.steps) return start(20); visit.waiting.delete(item); visit.run(() => work(...given), since) }, wait).unref()
        visit.timers.set(id, () => { clearTimeout(timer); visit.waiting.delete(item) })
      }
      start(wait)
      return id
    }
    const cancel = id => visit.timers.get(id)?.()
    const change = (state, to, isReplaced) => { visit.url = new URL(to ?? visit.url, visit.url).href; tab.note({ url: visit.url, state, visit }, isReplaced) }
    const location = { assign: to => visit.leave(to), replace: to => visit.leave(to, { isReplaced: true }), reload: () => visit.leave(visit.url, { isReplaced: true }), toString: () => visit.url }
    for (const name of ['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) Object.defineProperty(location, name, { get: () => new URL(visit.url)[name], set: value => { const url = new URL(visit.url); if (name === 'href') visit.leave(value); else { url[name] = value; visit.leave(url) } } })
    for (const where of [document, window]) Object.defineProperty(where, 'location', { enumerable: true, get: () => location, set: to => visit.leave(to) })
    Object.defineProperty(document, 'cookie', { get: () => [...person.cookies].filter(([, { isSecret }]) => !isSecret).map(([name, { value }]) => `${name}=${value}`).join('; '), set: line => person.take(line) })
    class Data extends FormData {
      constructor(form, button) {
        super()
        for (const field of form?.elements ?? []) if (field.name && !isDisabled(field) && (field === button || (!/^(submit|button|reset|image|file)$/.test(field.type) && (!isToggle(field) || field.checked)))) for (const { value } of field.localName === 'select' ? field.selectedOptions : [field]) this.append(field.name, value)
      }
    }
    class Observer { observe() {} unobserve() {} disconnect() {} }
    for (const name of ['addEventListener', 'removeEventListener', 'dispatchEvent']) window[name] = window[name].bind(window)
    for (const name of ['AbortController', 'Blob', 'Headers', 'Request', 'Response', 'TextDecoder', 'TextEncoder', 'URL', 'URLSearchParams', 'WebSocket', 'atob', 'btoa', 'console', 'crypto', 'performance', 'queueMicrotask', 'structuredClone']) window[name] = globalThis[name]
    return Object.assign(window, {
      window, self: window, document, Node, Element, HTMLElement: Element, Document, DocumentFragment: Fragment, FormData: Data, MutationObserver: Observer, ResizeObserver: Observer, IntersectionObserver: Observer,
      ...Object.fromEntries(['Button', 'Input', 'Form', 'Select', 'TextArea', 'Anchor', 'Dialog', 'Template'].map(name => [`HTML${name}Element`, Element])), ...Object.fromEntries(['', 'Custom', 'Mouse', 'Pointer', 'Keyboard', 'Input', 'Submit'].map(name => [`${name}Event`, PageEvent])),
      history: { pushState: (state, _, to) => change(state, to, false), replaceState: (state, _, to) => change(state, to, true), back: () => tab.move(-1), forward: () => tab.move(1), get state() { return tab.entries[tab.at]?.state ?? null } },
      navigator: { language: person.language, languages: [person.language], onLine: true, userAgent: 'Mozilla/5.0', clipboard: { writeText: async text => { tab.copied = text } } },
      localStorage: person.storage, sessionStorage: tab.session, innerWidth: 1280, innerHeight: 800, scrollY: 0, scrollTo() {}, print() {}, matchMedia: media => ({ media, matches: false, addEventListener() {} }), getComputedStyle: element => ({ display: isHidden(element) ? 'none' : 'block', getPropertyValue: () => '' }),
      setTimeout: later, clearTimeout: cancel, clearInterval: cancel, cancelAnimationFrame: cancel, requestAnimationFrame: work => later(() => work(performance.now()), 16), setInterval: (work, wait, ...given) => { const id = ++visits, timer = setInterval(() => { if (tab.steps) visit.run(() => work(...given), SOON) }, wait).unref(); visit.timers.set(id, () => clearTimeout(timer)); return id },
      alert: text => { tab.said.push(String(text)) }, confirm: text => { tab.said.push(String(text)); return tab.answer !== false }, prompt: (text, given = '') => { tab.said.push(String(text)); return tab.answer === true ? given : tab.answer || null },
      fetch: (to, given = {}) => {
        const url = new URL(to?.url ?? to, visit.url), method = given.method?.toUpperCase() ?? 'GET'
        return visit.wait(`${method} ${url.pathname}`, async () => (await tab.ask(url, { ...given, method })).answer)
      },
    })
  }

  /** Reads the page, and runs its scripts when a browser does. */
  async show(html) {
    if (!/<body/i.test(html)) html = /<\/head>/i.test(html) ? html.replace(/<\/head>/i, '$&<body>') : `<body>${html}`
    if (!/<head/i.test(html)) html = html.replace(/<body/i, '<head></head>$&')
    if (!/<html/i.test(html)) html = `<html>${html}`
    const { document, window, url } = this, draft = new Document(null), files = new Map(), after = [], isOurs = to => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(to, url).hostname) || new URL(to, url).origin === new URL(url).origin
    parse(html, draft)
    await Promise.all(draft.querySelectorAll('script[src], link[rel=stylesheet]').map(element => element.getAttribute('src') ?? element.getAttribute('href')).filter(isOurs).map(async to => { const { answer } = await this.tab.ask(new URL(to, url)); if (answer.ok) files.set(to, await answer.text()) }))
    document.sheets = draft.querySelectorAll('link[rel=stylesheet]').map(link => files.get(link.getAttribute('href')) ?? '')
    parse(html, document, element => {
      const type = element.type || 'text/javascript', src = element.getAttribute('src'), source = src ? files.get(src) : element.textContent
      if (!/^(module|(text|application)\/javascript)$/.test(type) || (src && !isOurs(src))) return
      if (source === undefined) this.errors.push(new Error(`The page asks for ${src}, and it is not there.`))
      else if (type === 'module') after.push(async () => { const file = await this.take(new URL(src ?? `inline-${++visits}.js`, url).href, source); await this.run(() => import(pathToFileURL(file).href).catch(error => { this.errors.push(error) })) })
      else { const run = () => this.run(() => vm.runInContext(source, this.context, { filename: src ?? `${new URL(url).pathname}<script>` })); if (src && element.hasAttribute('defer')) after.push(run); else run() }
    })
    for (const run of after) await run()
    this.run(() => { fire(document, 'DOMContentLoaded'); window.dispatchEvent(new PageEvent('load')); const { onload } = Object.fromEntries(document.body.given); if (onload) vm.runInContext(onload, this.context) })
  }
  /** Writes a module, and what it imports, where Node can run them: each visit has its own, so that all of it starts again. */
  async take(address, source, taken = new Map()) {
    const { pathname, search } = new URL(address)
    if (taken.has(address)) return taken.get(address)
    if (!folder) { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'page-')); process.once('exit', () => fs.rmSync(folder, { recursive: true, force: true })); fs.writeFileSync(path.join(folder, 'package.json'), '{"type":"module"}') }
    this.number ??= ++visits
    const file = path.join(folder, String(this.number), decodeURIComponent(pathname) + (search ? `${search.replace(/\W/g, '-')}.js` : ''))
    taken.set(address, file)
    source ??= await this.tab.ask(address).then(({ answer }) => answer.ok && !/html/.test(answer.headers.get('content-type')) ? answer.text() : undefined)
    if (source === undefined) { taken.set(address, undefined); return undefined }
    const found = new Map()
    for (const [, , , to] of source.matchAll(IMPORTS)) { const other = await this.take(new URL(to, address).href, undefined, taken); if (other) found.set(to, pathToFileURL(other).href) }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, source.replace(IMPORTS, (all, before, quote, to) => found.has(to) ? before + quote + found.get(to) + quote : all))
    return file
  }
}

// What a test does with it ---------------------------------------------------------------------------------------------

const PRESSED = 'button, a[href], input[type=submit], input[type=button], input[type=reset], input[type=image], summary, label, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=switch]'
const FIELDS = 'input:not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=hidden]), select, textarea'
const ITEM = 'tr, li, article, section, fieldset, form, dialog, aside, nav, header, footer, main, details, figure, dl, table, body, [role=row], [role=listitem], [role=group], [role=region], [role=tabpanel]'
const fold = text => clean(text).toLowerCase().replace(/\s*[:*]+$/, ''), quote = asked => asked instanceof RegExp ? String(asked) : `«${asked}»`
const says = (text, asked) => asked instanceof RegExp ? asked.test(clean(text)) : text.replace(/\s/g, '').includes(String(asked).replace(/\s/g, ''))
/** The row, card or part of the page that something is in. */
function itemOf(element) {
  const isOneOfSeveral = at => at.className && at.localName !== 'td' && !INLINE.has(at.localName) && at.parentElement.children.some(other => other !== at && other.localName === at.localName && other.className === at.className)
  let at = element
  while (!at.matches(ITEM) && !isOneOfSeveral(at)) at = at.parentElement
  return at
}

/** What a server answered, whole, or little by little when it comes so. It is asked and read outside of the page that asked: the sockets of Node, and their timers, are not the page's. */
async function taken(answer, url) {
  const isStream = answer.headers.get('content-type')?.includes('event-stream'), reader = isStream && answer.body?.getReader()
  const body = [204, 205, 304].includes(answer.status) ? null : reader ? new ReadableStream({ pull: async into => { const { done, value } = await running.exit(() => reader.read()); if (done) into.close(); else into.enqueue(value) } }) : await running.exit(() => answer.arrayBuffer())
  return Object.defineProperty(new Response(body, answer), 'url', { value: url })
}

class Page {
  entries = []
  at = -1
  /** What it said with `alert`, `confirm` and `prompt`, and what the person answers: yes, unless this is false or a text. */
  said = []
  answer = true
  /** How many of its steps are being waited for. */
  steps = 0
  constructor(person, session) { this.person = person; this.session = storage(session) }
  get url() { return this.visit.url }
  get document() { return this.visit.document }
  get body() { return this.document.body }

  /** Asks a server as the browser of this person: their cookies go and come, and where it sends them is followed. */
  async ask(address, { method = 'GET', body, headers: given, ...more } = {}) {
    const headers = new Headers({ 'accept-language': this.person.language, ...(this.visit ? { referer: this.url } : {}), ...(method !== 'GET' ? { origin: new URL(this.url).origin } : {}) })
    for (const [name, value] of new Headers({ ...this.person.headers, ...Object.fromEntries(new Headers(given)) })) headers.set(name, value)
    for (let url = new URL(address), turn = 0; ; turn++) {
      headers.set('cookie', [...this.person.cookies].map(([name, { value }]) => `${name}=${value}`).join('; '))
      const answer = await running.exit(() => fetch(url, { ...more, method, headers, body, redirect: 'manual' })), to = answer.headers.get('location')
      for (const line of answer.headers.getSetCookie?.() ?? []) this.person.take(line)
      if (!to || answer.status < 300 || answer.status > 399) return { answer: await taken(answer, url.href), url: url.href }
      if (turn === 20) throw new Error(`${address} sends from one place to another without end.`)
      url = new URL(to, url)
      if (answer.status < 304) { method = 'GET'; body = undefined; headers.delete('content-type') }
    }
  }
  note(entry, isReplaced) { if (!isReplaced || this.at < 0) this.entries.length = ++this.at; this.entries[this.at] = entry }
  move(by, isKept) { const entry = this.entries[this.at + by]; if (entry) { this.at += by; this.next = { to: entry.url, entry, isKept } } }
  async load({ to, entry, isKept, isReplaced, method, body }) {
    const { visit } = this, tell = type => { visit.url = to; visit.run(() => visit.window.dispatchEvent(new PageEvent(type, { state: entry?.state ?? null }))) }
    if (entry && entry.visit === visit) return tell('popstate')
    if (visit && !method && !isReplaced && !entry && to.includes('#') && to.split('#')[0] === visit.url.split('#')[0]) { this.note({ url: to, visit }); return tell('hashchange') }
    if (isKept && entry?.visit) { this.visit = entry.visit; return this.visit.run(() => this.visit.window.dispatchEvent(new PageEvent('pageshow', { persisted: true }))) }
    const { answer, url } = await this.ask(to, { method, body, headers: { accept: 'text/html' } }), text = await answer.text()
    for (const cancel of visit?.timers.values() ?? []) cancel()
    this.visit = new Visit(this, url.includes('#') ? url : url + new URL(to).hash)
    if (entry) entry.visit = this.visit; else this.note({ url: this.url, visit: this.visit }, isReplaced)
    await this.visit.show(/html/.test(answer.headers.get('content-type') ?? 'html') ? text : `<pre>${encode(text)}</pre>`)
  }
  /** Until the page has had every answer it asked for, drawn it, and gone where it was sent. */
  async settle() { this.steps++; try { return await this.still() } finally { this.steps-- } }
  async still() {
    for (let still = 0, limit = performance.now() + LIMIT; still < 4;) {
      if (this.next) { const { next } = this; this.next = undefined; await this.load(next); still = 0; continue }
      await new Promise(resolve => this.visit.waiting.size ? setTimeout(resolve, 1) : setImmediate(resolve))
      still = this.visit.waiting.size ? 0 : still + 1
      if (performance.now() > limit) assert.fail(`${this.url} is still waiting for ${[...this.visit.waiting].map(item => item.what).join(', ')}.`)
    }
    const { refusal, errors: [error] } = this.visit
    this.visit.refusal = undefined
    this.visit.errors = []
    if (error) throw error
    if (refusal) assert.fail(`${refusal} ${this.shows()}`)
    return this
  }
  async act(work) { await this.settle(); this.visit.run(work(this.visit)); return this.settle() }

  shows() { return `The page shows: ${this.text().slice(0, 1500) || 'nothing'}` }
  /** The rows, cards or parts of the page with that text, or the whole of it. */
  places(near) { const down = element => { const inside = element.children.filter(child => !isHidden(child) && says(read(child), near)); return inside.length ? inside.flatMap(down) : [element] }; return near === undefined ? [this.body] : says(read(this.body), near) ? [...new Set(down(this.body).map(itemOf))] : [] }
  /** What is open over the rest: nothing else can be used meanwhile. */
  get front() { return this.document.querySelectorAll('dialog[open]').filter(dialog => dialog.isModal).at(-1) ?? this.body }
  one(what, name, elements, near) {
    const all = elements.filter(element => this.front.contains(element) && isShown(element)), wanted = fold(name)
    let places = this.places(near)
    if (!places.length) assert.fail(`There is no ${quote(near)} on the page. ${this.shows()}`)
    for (; ; places = [...new Set(places.map(place => itemOf(place.parentElement)))]) {
      const here = all.filter(element => places.some(place => place.contains(element)))
      for (const isIt of name instanceof RegExp ? [other => name.test(other)] : [other => fold(other) === wanted, other => fold(other).startsWith(wanted), other => fold(other).includes(wanted)]) {
        const found = here.filter(element => namesOf(element).some(isIt)), inner = found.filter(element => !found.some(other => other !== element && element.contains(other)))
        if (inner.length === 1) return inner[0]
        if (inner.length) assert.fail(`There are ${inner.length} ${what}s ${quote(name)}: say which with { in: a text of its row or card }. ${this.shows()}`)
      }
      if (places.includes(this.body)) assert.fail(`There is no ${what} ${quote(name)}${this.front === this.body ? '' : ' in the dialog that is open'}. There are: ${[...new Set(all.map(element => namesOf(element)[0]).filter(Boolean))].map(quote).join(', ') || 'none'}. ${this.shows()}`)
    }
  }
  field(name, near, selector = FIELDS) { const field = this.one('field', name, this.document.querySelectorAll(selector), near); if (isDisabled(field) || field.readOnly) assert.fail(`${quote(name)} cannot be changed: it is ${field.readOnly ? 'only to be read' : 'disabled'}.`); return field }
  button(name, near) {
    const isCalled = text => name instanceof RegExp ? name.test(clean(text)) : fold(text) === fold(name)
    return this.one('button', name, [...within(this.body)].filter(element => element.matches(PRESSED) || (!element.closest('button, a[href]') && isCalled(read(element)))), near)
  }

  /** What can be read now, in a line: of the whole page, or of the row or card with a text. */
  text({ in: near } = {}) { return this.places(near).map(place => clean(read(place))).join(' | ') }
  see(asked, { in: near } = {}) { if (!this.places(near).some(place => says(read(place), asked))) assert.fail(`${near === undefined ? 'The page' : `The row or card with ${quote(near)}`} does not show ${quote(asked)}${near === undefined ? '' : `, but: ${this.text({ in: near }) || 'it is not there'}`}. ${this.shows()}`); return this }
  gone(asked, { in: near } = {}) { if (this.places(near).some(place => says(read(place), asked))) assert.fail(`${quote(asked)} is still there. ${this.shows()}`); return this }
  async appears(asked, given) {
    this.steps++
    try { for (const limit = performance.now() + LIMIT; ;) { await this.settle(); try { return this.see(asked, given) } catch (error) { if (performance.now() > limit) throw error } await new Promise(resolve => setTimeout(resolve, 20)) } } finally { this.steps-- }
  }
  /** What a field holds: its text, the option that is chosen, or whether it is ticked. */
  value(name, { in: near } = {}) { const field = this.one('field', name, this.document.querySelectorAll(FIELDS), near); return isToggle(field) ? field.checked : field.localName === 'select' ? clean(read(field)) : field.value }
  /** What a list lets choose. */
  options(name, { in: near } = {}) { return this.one('list', name, this.document.querySelectorAll('select'), near).options.filter(option => !option.disabled && !option.hidden).map(option => clean(option.textContent)) }
  /** Whether something with that name is there to be pressed. */
  can(name, { in: near } = {}) { try { return !isDisabled(this.button(name, near)) } catch { return false } }

  /** Does it as often as somebody in a hurry: each time on what is there by then, the same thing or the one that took its name and its place. */
  async hurry(find, work, { times = 1, late = false }) {
    await this.settle()
    const { visit } = this
    let item = find()
    for (let turn = 1; turn <= times; turn++) {
      visit.run(() => work(item, turn))
      await (late ? this.settle() : new Promise(resolve => setImmediate(resolve)))
      if (visit !== this.visit) break
      if (!item.isConnected) try { item = find() } catch { break }
      if (isDisabled(item) || !isShown(item)) break
    }
    return this.settle()
  }
  async press(name, { in: near, ...often } = {}) {
    const find = () => { const button = this.button(name, near); if (isDisabled(button)) assert.fail(`${quote(name)} cannot be pressed: it is disabled. ${this.shows()}`); return button }
    return this.hurry(find, (button, detail) => { fire(button, 'pointerdown'); fire(button, 'mousedown', { detail }); if (button.matches(`button, a[href], ${FIELDS}`)) button.focus(); fire(button, 'pointerup'); fire(button, 'mouseup', { detail }); button.click({ detail }); if (detail === 2) fire(button, 'dblclick', { detail }) }, often)
  }
  async write(name, value, { in: near } = {}) {
    return this.act(() => {
      const field = this.field(name, near), before = field.value, text = String(value).slice(0, field.maxLength < 0 ? undefined : field.maxLength), key = text.at(-1) ?? 'Backspace'
      return () => { field.focus(); fire(field, 'keydown', { key }); field.value = text; fire(field, 'input', { data: text }); fire(field, 'keyup', { key }); if (field.value !== before) fire(field, 'change'); field.blur() }
    })
  }
  async enter(name, { in: near, ...often } = {}) {
    const key = { key: 'Enter', code: 'Enter', cancelable: true }
    return this.hurry(() => this.field(name, near), field => {
      field.focus()
      const button = field.form?.elements.find(one => /^(submit|image)$/.test(one.type))
      if (fire(field, 'keydown', key) && field.localName === 'input' && field.form) { if (button) button.click(); else field.form.requestSubmit() }
      fire(field, 'keyup', key)
    }, often)
  }
  async choose(name, option, { in: near } = {}) {
    await this.settle()
    const group = this.document.querySelectorAll('fieldset, [role=radiogroup]').find(one => isShown(one) && one.querySelector('input[type=radio]') && namesOf(one).some(other => fold(other).startsWith(fold(name))))
    if (group) return this.tick(option, { in: group.querySelector('legend')?.textContent ?? name })
    return this.act(() => {
      const list = this.field(name, near, 'select'), all = list.options.filter(one => !one.disabled), found = [other => other === fold(option), other => other.startsWith(fold(option))].map(isIt => all.find(one => isIt(fold(one.textContent)))).find(Boolean) ?? all.find(one => one.value === String(option))
      if (!found) assert.fail(`${quote(name)} does not offer ${quote(option)}, but: ${all.map(one => quote(clean(one.textContent))).join(', ')}.`)
      return () => { list.focus(); if (list.selectedOptions[0] === found) return; found.selected = true; fire(list, 'input'); fire(list, 'change') }
    })
  }
  async tick(name, { in: near } = {}, is = true) { return this.act(() => { const box = this.field(name, near, 'input[type=checkbox], input[type=radio]'); return () => { if (box.checked !== is) { box.focus(); box.click() } } }) }
  async untick(name, given) { return this.tick(name, given, false) }

  async go(to) { this.next = { to: new URL(to, this.visit?.url).href }; return this.settle() }
  async reload() { this.next = { to: this.url, isReplaced: true }; return this.settle() }
  async back({ kept: isKept = false } = {}) { this.move(-1, isKept); return this.settle() }
  async open(to) { return new Page(this.person).go(new URL(to, this.url).href) }
}

/** Opens `address` in the browser of a person of its own: `storage` and `session` are what the page had kept there. */
export async function openPage(address, { language = 'en-US', storage: kept, session, cookies = {}, headers = {} } = {}) {
  const jar = new Map(), take = line => {
    const [, name, value, rest] = /^\s*([^=;]+)=([^;]*)(.*)$/s.exec(line)
    if (/max-age=(0|-)/i.test(rest) || Date.parse(/expires=([^;]+)/i.exec(rest)?.[1]) < Date.now()) jar.delete(name); else jar.set(name, { value, isSecret: /;\s*httponly/i.test(rest) })
  }
  for (const pair of Object.entries(cookies)) take(pair.join('='))
  return new Page({ language, headers, storage: storage(kept), cookies: jar, take }, session).go(address)
}
