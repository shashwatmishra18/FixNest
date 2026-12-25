const test = require('node:test')
const assert = require('node:assert/strict')
require('ts-node').register({ project: 'tsconfig.seed.json', transpileOnly: true })
const { demoUrl, insertDemo } = require('../prisma/seed.ts')

test('demo only accepts a local fixnest_demo database and the public schema', () => {
  for (const value of [
    'postgresql://127.0.0.1:55433/fixnest_demo?schema=public',
    'postgres://localhost/fixnest_demo'
  ]) assert.equal(demoUrl(value), value)
  for (const value of [undefined, '', 'postgres://localhost/proptech_db',
    'postgres://db.example.org/fixnest_demo', 'postgres://localhost/fixnest_demo?schema=private',
    'postgres://localhost/fixnest_demo?host=elsewhere', 'file:///fixnest_demo'
  ]) assert.throws(() => demoUrl(value), /fresh local/)
})

const tables = ['user','property','unit','ticket','activityLog','notification','ticketImage',
  'credentialToken','accountEvent','oAuthAttempt']

function fixtures(occupied) {
  const writes = []
  const db = Object.fromEntries(tables.map(name => [name, {
    findFirst: async () => name === occupied ? { id: 'preserve' } : null,
    create: async ({ data }) => { writes.push([name, data]); return { ...data, id: String(writes.length) } },
    update: async ({ data }) => { writes.push([name, data]) }
  }]))
  return { db, writes }
}

test('any existing record prevents every demo write', async () => {
  for (const table of tables) {
    const { db, writes } = fixtures(table)
    await assert.rejects(insertDemo(db, 'test-hash'), /empty database/)
    assert.deepEqual(writes, [])
  }
})

test('fresh demo links all three roles to the ticket walkthrough', async () => {
  const { db, writes } = fixtures()
  await insertDemo(db, 'test-hash')
  const rows = name => writes.filter(([table]) => table === name).map(([, data]) => data)
  assert.deepEqual(rows('user').map(u => u.role).filter(Boolean), ['TENANT', 'MANAGER', 'TECHNICIAN'])
  assert.equal(rows('property')[0].managerId, '2')
  assert.equal(rows('user').at(-1).unitId, '5')
  const tickets = rows('ticket')
  assert.deepEqual(tickets.map(t => t.status), ['OPEN','ASSIGNED','DONE'])
  assert.ok(tickets.every(t => t.tenantId === '1' && t.unitId === '5' && t.propertyId === '4'))
  assert.equal(tickets[1].assignedToId, '3')
})
