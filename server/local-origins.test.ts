import fs from 'fs'
import http from 'http'
import path from 'path'
import type { AddressInfo } from 'net'
import express from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { API_VERSION_HEADER } from './api-version'
import { appOrigins, developmentClientPort, isAppOrigin, neverFramed, onlyAppOrigins, withFramesOfItsOwn } from './local-origins'

const OURS = ['http://localhost:4200', 'http://127.0.0.1:4200', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']
/** Pages that are, or look, near: other ports of this computer first. */
const FOREIGN = ['http://localhost:5173', 'http://127.0.0.1:3000', 'http://localhost:4201', 'http://localhost', 'http://127.0.0.1', 'https://localhost:4200', 'http://[::1]:4200', 'http://127.0.0.2:4200',
  'http://tauri.localhost:3000', 'http://app.tauri.localhost', 'tauri://localhost:4200', 'tauri://other', 'http://localhost:42000', 'http://localhost:4200.example.com', 'http://localhost:4200/', 'http://LOCALHOST:4200',
  'http://user@localhost:4200', 'https://example.com', 'null', '', 'http://localhost:4200, http://localhost:5173']

describe('which pages are the app\'s own', () => {
  it('are exact: its port, and the windows of the desktop shell', () => {
    const origins = appOrigins(4200, null)
    expect(OURS.filter(origin => !isAppOrigin(origins, origin))).toEqual([])
    expect(FOREIGN.filter(origin => isAppOrigin(origins, origin))).toEqual([])
    // Not a page: the command line, an MCP client.
    expect(isAppOrigin(origins, undefined)).toBe(true)
  })
  it('follow the port the server was started on, which a browser leaves out when it is the usual one', () => {
    expect([...appOrigins(4300, null)].filter(origin => origin.includes('127.0.0.1') || origin.startsWith('http://localhost'))).toEqual(['http://localhost:4300', 'http://127.0.0.1:4300'])
    expect(isAppOrigin(appOrigins(80, null), 'http://localhost')).toBe(true)
  })
  it('include the development client, and only on its port', () => {
    const origins = appOrigins(4300, 4301)
    expect(['http://localhost:4301', 'http://127.0.0.1:4301', 'http://localhost:4300'].map(origin => isAppOrigin(origins, origin))).toEqual([true, true, true])
    expect(['http://localhost:4201', 'http://localhost:4302', 'https://localhost:4301'].map(origin => isAppOrigin(origins, origin))).toEqual([false, false, false])
  })
  it('the development client has the port it is given, its usual one from the sources, and none in the built app', () => {
    const port = (value: string | undefined, fromSources: boolean) => developmentClientPort({ SPECRAILS_DEV_CLIENT_PORT: value }, fromSources)
    expect([port('4301', false), port('4301', true), port(undefined, true), port('', true), port('nope', true)]).toEqual([4301, 4301, 4201, 4201, 4201])
    // Something that cannot be read opens nothing.
    expect([port(undefined, false), port('', false), port('nope', false), port('0', false), port('70000', false)]).toEqual([null, null, null, null, null])
  })
})

describe('a server with that rule', () => {
  let server: http.Server | null = null
  afterEach(() => new Promise<void>(done => { if (server) server.close(() => done()); else done(); server = null }))

  function app(port: number, development: number | null = null) {
    return express().use(neverFramed).use(onlyAppOrigins(appOrigins(port, development)))
      .get('/api/token', (_request, response) => { response.json({ token: 'secret' }) })
      .post('/api/things', (_request, response) => { response.status(201).json({ made: true }) })
  }

  it('gives the token to the pages of the app, and says that they may read it', async () => {
    for (const origin of OURS) {
      const { status, body, headers } = await request(app(4200)).get('/api/token').set('Origin', origin)
      expect([status, body, headers['access-control-allow-origin'], headers['access-control-expose-headers'], headers.vary]).toEqual([200, { token: 'secret' }, origin, API_VERSION_HEADER, 'Origin'])
    }
    const { status, body, headers } = await request(app(4200)).get('/api/token')
    expect([status, body, headers['access-control-allow-origin'], headers.vary]).toEqual([200, { token: 'secret' }, undefined, 'Origin'])
  })
  it('gives nothing to a page on another port of this computer: neither the answer nor leave to ask', async () => {
    for (const origin of FOREIGN) for (const [method, path] of [['get', '/api/token'], ['post', '/api/things'], ['options', '/api/token'], ['options', '/api/things'], ['get', '/api/nowhere']] as const) {
      const { status, text, headers } = await request(app(4200))[method](path).set('Origin', origin).set('Access-Control-Request-Method', 'POST')
      expect([origin, method, status, text.includes('secret'), Object.keys(headers).filter(name => name.startsWith('access-control'))]).toEqual([origin, method, 403, false, []])
    }
  })
  it('answers the preflight of the app and of the development client', async () => {
    for (const origin of ['tauri://localhost', 'http://localhost:4201']) {
      const { status, headers } = await request(app(4200, 4201)).options('/api/things').set('Origin', origin).set('Access-Control-Request-Method', 'POST')
      expect([status, headers['access-control-allow-origin'], headers['access-control-allow-headers'], headers['access-control-allow-methods']]).toEqual([204, origin, 'Content-Type, Authorization, X-Desktop-Token', 'GET, POST, PUT, PATCH, DELETE, OPTIONS'])
    }
  })
  it('cannot be shown inside another page, whatever it answers', async () => {
    const answers = [await request(app(4200)).get('/api/token'), await request(app(4200)).get('/api/token').set('Origin', 'http://localhost:5173'), await request(app(4200)).get('/nowhere')]
    expect(answers.map(({ status, headers }) => [status, headers['x-frame-options']])).toEqual([[200, 'DENY'], [403, 'DENY'], [404, 'DENY']])
    expect(answers[0]!.headers['content-security-policy']).toBe("frame-ancestors 'none'")
  })
  it('nor can the built client, which only keeps the way of saying it that its own previews can live with', async () => {
    const client = app(4200).use(withFramesOfItsOwn, (_request, response) => { response.send('<!doctype html>') }), { headers } = await request(client).get('/')
    expect([headers['x-frame-options'], headers['content-security-policy']]).toEqual(['DENY', undefined])
    // Said in the page, it is ignored for what it is meant for, and stops those previews.
    expect(fs.readFileSync(path.join(__dirname, '../client/index.html'), 'utf8')).not.toContain('frame-ancestors')
  })
  it('opens a WebSocket for the pages of the app only', async () => {
    const sockets = new WebSocketServer({ noServer: true }), here = server = http.createServer()
    await new Promise<void>(done => { here.listen(0, '127.0.0.1', done) })
    const { port } = here.address() as AddressInfo, origins = appOrigins(port, null)
    here.on('upgrade', (request, socket, head) => {
      if (!isAppOrigin(origins, request.headers.origin)) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return }
      sockets.handleUpgrade(request, socket, head, ws => { ws.close() })
    })
    const opens = (origin?: string) => new Promise<string>(done => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}`, origin === undefined ? {} : { origin })
      socket.on('open', () => done('open')); socket.on('unexpected-response', (_request, response) => { done(String(response.statusCode)); socket.terminate() }); socket.on('error', () => undefined)
    })
    expect([await opens(`http://localhost:${port}`), await opens('tauri://localhost'), await opens(), await opens('http://localhost:5173'), await opens('null')]).toEqual(['open', 'open', 'open', '403', '403'])
    sockets.close()
  })
})

it('the real server asks it before anything answers, and before opening any WebSocket of the app', () => {
  const source = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8'), rule = source.indexOf('app.use(onlyAppOrigins(')
  // Also what it refuses is not shown inside another page.
  expect(source.indexOf('app.use(neverFramed)')).toBeGreaterThan(-1)
  expect(rule).toBeGreaterThan(source.indexOf('app.use(neverFramed)'))
  for (const later of ["app.use('/api/host'", "app.use('/api/docs'", "app.get('/api/token'", "app.use('/api', requireAuth)", 'app.use(HEADROOM_RELAY_PATH', 'express.static(']) expect(source.indexOf(later), later).toBeGreaterThan(rule)
  expect(source).toContain("server.on('upgrade', (request, socket, head) => {\n  if (!isAppOrigin(pagesOfTheApp, request.headers.origin)) return rejectUpgrade(socket, 403, 'Forbidden')\n")
})
