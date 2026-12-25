import { PrismaClient, type Prisma } from '@prisma/client'
import bcrypt from 'bcrypt'

// Keep the public demo credentials out of normal development and hosted databases.
export function demoUrl(value: string | undefined): string {
    const error = 'Use a fresh local PostgreSQL database named fixnest_demo. Only localhost or 127.0.0.1 and the public schema are supported.'
    let url: URL
    try { url = new URL(value ?? '') } catch { throw new Error(error) }
    if (!['postgresql:', 'postgres:'].includes(url.protocol)
        || !['127.0.0.1', 'localhost'].includes(url.hostname)
        || url.pathname !== '/fixnest_demo' || url.hash
        || (url.search !== '' && url.search !== '?schema=public')) throw new Error(error)
    return url.href
}

export async function insertDemo(prisma: Prisma.TransactionClient, hashedPassword: string) {
    // Probe for the first row, including tables which can outlive a user or ticket.
    if (await prisma.user.findFirst() || await prisma.property.findFirst()
        || await prisma.unit.findFirst() || await prisma.ticket.findFirst()
        || await prisma.activityLog.findFirst() || await prisma.notification.findFirst()
        || await prisma.ticketImage.findFirst() || await prisma.credentialToken.findFirst()
        || await prisma.accountEvent.findFirst() || await prisma.oAuthAttempt.findFirst()) {
        throw new Error('The demo requires an empty database. Existing records were left intact.')
    }

    const tenant = await prisma.user.create({
        data: { name: 'Demo Tenant', email: 'tenant@test.com', password: hashedPassword, role: 'TENANT' }
    })
    const manager = await prisma.user.create({
        data: { name: 'Demo Manager', email: 'manager@test.com', password: hashedPassword, role: 'MANAGER' }
    })
    const tech = await prisma.user.create({
        data: { name: 'Demo Tech', email: 'tech@test.com', password: hashedPassword, role: 'TECHNICIAN' }
    })
    const property = await prisma.property.create({ data: { name: 'Demo Court', address: '10 Demo Street', managerId: manager.id } })
    const unit = await prisma.unit.create({ data: { identifier: '4B', propertyId: property.id } })
    await prisma.user.update({ where: { id: tenant.id }, data: { unitId: unit.id, occupancyVersion: 1 } })


    // 1. OPEN Ticket
    await prisma.ticket.create({
        data: {
            title: 'Leaking Faucet in Unit 4B',
            description: 'The kitchen sink faucet is dripping constantly.',
            status: 'OPEN',
            priority: 'MEDIUM',
            tenantId: tenant.id,
            propertyId: property.id,
            unitId: unit.id,
            activityLogs: {
                create: { userId: tenant.id, action: 'Ticket created' }
            }
        }
    })

    // 2. ASSIGNED Ticket
    await prisma.ticket.create({
        data: {
            title: 'Broken AC',
            description: 'The AC unit is blowing hot air.',
            status: 'ASSIGNED',
            priority: 'HIGH',
            tenantId: tenant.id,
            propertyId: property.id,
            unitId: unit.id,
            assignedToId: tech.id,
            activityLogs: {
                create: [
                    { userId: tenant.id, action: 'Ticket created' },
                    { userId: manager.id, action: `Ticket assigned to ${tech.name}` }
                ]
            }
        }
    })

    // 3. DONE Ticket
    await prisma.ticket.create({
        data: {
            title: 'Lightbulb replacement hallway',
            description: 'The main hallway light is out.',
            status: 'DONE',
            priority: 'LOW',
            tenantId: tenant.id,
            propertyId: property.id,
            unitId: unit.id,
            assignedToId: tech.id,
            activityLogs: {
                create: [
                    { userId: tenant.id, action: 'Ticket created' },
                    { userId: manager.id, action: `Ticket assigned to ${tech.name}` },
                    { userId: tech.id, action: 'Status changed from ASSIGNED to IN_PROGRESS' },
                    { userId: tech.id, action: 'Status changed from IN_PROGRESS to DONE' }
                ]
            }
        }
    })
}

async function main() {
    if (!process.env.DATABASE_URL) require('@next/env').loadEnvConfig(process.cwd(), true)
    const datasourceUrl = demoUrl(process.env.DATABASE_URL)
    const db = new PrismaClient({ datasourceUrl })
    try {
        const password = await bcrypt.hash('password123', 10)
        await db.$transaction(tx => insertDemo(tx, password), { isolationLevel: 'Serializable' })
        console.log('Created the local demo. Open /login and use the three accounts in the README.')
    } finally {
        await db.$disconnect()
    }
}

if (require.main === module) {
    if (process.argv.includes('--check')) {
        console.log('Seed module and configuration loaded successfully. No database operations executed.')
    } else {
        main().catch((err: unknown) => {
            console.error(err instanceof Error ? err.message : 'Local demo setup failed.')
            process.exitCode = 1
        })
    }
}
