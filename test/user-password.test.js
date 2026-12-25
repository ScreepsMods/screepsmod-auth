const test = require('node:test')
const assert = require('node:assert')
const Module = require('node:module')

const harness = { updates: [], routes: [] }
const router = {
  get (path, ...handlers) { harness.routes.push({ method: 'get', path, handlers }) },
  post (path, ...handlers) { harness.routes.push({ method: 'post', path, handlers }) },
  put (path, ...handlers) { harness.routes.push({ method: 'put', path, handlers }) },
  delete (path, ...handlers) { harness.routes.push({ method: 'delete', path, handlers }) },
  use (...args) {}
}
const stubs = {
  express: { Router: function () { return router }, static: () => (req, res, next) => next() },
  'body-parser': { json: () => (req, res, next) => next() },
  passport: {
    use () {},
    serializeUser () {},
    deserializeUser () {},
    initialize: () => (req, res, next) => next(),
    authenticate: () => (req, res, next) => next()
  },
  'passport-token': { Strategy: function () {} },
  'passport-local': { Strategy: function () {} },
  'passport-http': { BasicStrategy: function () {} },
  '@screeps/backend/lib/authlib': {
    genToken: () => Promise.resolve('token'),
    checkToken: () => Promise.resolve(false)
  },
  '@screeps/backend/lib/game/api/auth': { tokenAuth: (req, res, next) => next(), router: { stack: [] } },
  '@screeps/backend/lib/game/api/user': { stack: [] },
  '@screeps/backend/lib/game/socket/user': {},
  '@screeps/backend/lib/game/socket/rooms': {},
  '@screeps/backend/lib/game/socket/map': {},
  './cli': () => {},
  './cronjobs': () => {},
  './register': () => {},
  './steam': () => {},
  './github': () => {},
  './gitlab': () => {},
  './menu.js': () => {}
}

function createHarness () {
  harness.updates.length = 0
  harness.routes.length = 0
  const config = {
    common: {
      storage: {
        db: {
          users: {
            update (query, update) {
              harness.updates.push({ query, update })
              return Promise.resolve({ ok: 1 })
            }
          }
        }
      }
    },
    backend: { on () {}, socketModules: {} },
    auth: {
      info: {},
      config: { rateLimitEnabled: false, rateLimits: {} },
      authUser (username, password) {
        return Promise.resolve(password === 'right' ? { _id: 'u1', username } : null)
      },
      hashPassword (password) {
        return Promise.resolve({ pass: 'hashed:' + password, salt: 'salt' })
      },
      queryToken () { return Promise.resolve(null) },
      getUser () { return Promise.resolve(null) },
      getUserTokens () { return Promise.resolve([]) },
      createToken () { return Promise.resolve('') },
      deleteToken () { return Promise.resolve() },
      removeTokenLimit () { return Promise.resolve(false) }
    }
  }
  const origLoad = Module._load
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request]
    return origLoad.call(this, request, parent, isMain)
  }
  try {
    require('../lib/backend')(config, {})
  } finally {
    Module._load = origLoad
  }
  const route = harness.routes.find(r => r.method === 'post' && r.path === '/api/user/password')
  assert.ok(route, 'password route is registered')
  const handler = route.handlers[route.handlers.length - 1]
  return { handler, updates: harness.updates }
}

function fakeResponse () {
  const calls = []
  const res = {
    headersSent: false,
    statusCode: 200,
    status (code) { this.statusCode = code; calls.push(['status', code]); return this },
    send (body) { calls.push(['send', body]); this.headersSent = true; return this },
    json (body) { calls.push(['json', body]); this.headersSent = true; return this },
    set () { return this },
    end () { this.headersSent = true; return this }
  }
  return { res, calls }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 20))

test('wrong old password sends one 401 and does not update the user', async () => {
  const { handler, updates } = createHarness()
  const { res, calls } = fakeResponse()
  handler({
    user: { _id: 'u1', username: 'alice', password: 'old-hash', salt: 'old-salt' },
    body: { oldPassword: 'wrong', password: 'new-password' }
  }, res)
  await tick()

  assert.deepStrictEqual(updates, [])
  assert.deepStrictEqual(calls, [
    ['status', 401],
    ['send', { error: 'Unauthorized' }]
  ])
})

test('right old password updates the hash and sends one ok response', async () => {
  const { handler, updates } = createHarness()
  const { res, calls } = fakeResponse()
  handler({
    user: { _id: 'u1', username: 'alice', password: 'old-hash', salt: 'old-salt' },
    body: { oldPassword: 'right', password: 'new-password' }
  }, res)
  await tick()

  assert.deepStrictEqual(updates, [{
    query: { _id: 'u1' },
    update: { $set: { password: 'hashed:new-password', salt: 'salt' } }
  }])
  assert.deepStrictEqual(calls, [['json', { ok: 1 }]])
})
