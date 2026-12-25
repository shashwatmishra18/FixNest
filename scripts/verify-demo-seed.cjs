// Runs after one successful seed in an isolated CI service.
const { PrismaClient } = require('@prisma/client')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')

async function check() {
  const url = new URL(process.env.DATABASE_URL)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '55432')
  assert.equal(url.pathname, '/fixnest_demo')
  const db = new PrismaClient()
  try {
    const read = () => db.ticket.findMany({
      orderBy: { id: 'asc' },
      include: { tenant: { select: { id: true, unitId: true } }, unit: true, activityLogs: { orderBy: { id: 'asc' } } }
    })
    const before = await read()
    assert.equal(await db.user.count(), 3)
    assert.equal(before.length, 3)
    assert.ok(before.every(row => row.unit.identifier === '4B' && row.tenant.unitId === row.unit.id))
    const second = spawnSync(process.execPath, [require('node:path').resolve('node_modules/ts-node/dist/bin.js'), '--project', 'tsconfig.seed.json', 'prisma/seed.ts'], { encoding: 'utf8' })
    assert.equal(second.status, 1)
    assert.match(second.stderr, /empty database/)
    assert.deepEqual(await read(), before)
    assert.equal(await db.user.count(), 3)
    console.log('PASS: repeat demo setup preserved users, ticket IDs, assignments and activity logs.')
  } finally {
    await db.$disconnect()
  }
}
check().catch(error => { console.error(error.message); process.exitCode = 1 })
