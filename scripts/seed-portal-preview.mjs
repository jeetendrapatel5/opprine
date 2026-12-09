import { randomBytes } from 'node:crypto'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'

const connectionString = process.env.PORTAL_DEMO_DATABASE_URL
const database = connectionString && new URL(connectionString)
if (!database || !['postgres:', 'postgresql:'].includes(database.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname)
    || database.searchParams.has('host')) {
  throw new Error('Set PORTAL_DEMO_DATABASE_URL to your local preview database.')
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
const day = new Date()
day.setUTCHours(0, 0, 0, 0)
function dateIn(days) {
  const date = new Date(day)
  date.setUTCDate(date.getUTCDate() + days)
  return date
}

const previewPhases = [
  { title: 'Discovery & planning', status: 'COMPLETED', completedAt: dateIn(-5), dueDate: dateIn(-4), deliverySummary: 'Confirmed audiences, goals, and the pages in scope.' },
  { title: 'Design concepts', status: 'IN_PROGRESS', dueDate: dateIn(11), deliverySummary: 'Homepage direction, visual system, and core page layouts.' },
  { title: 'Design revisions', dueDate: dateIn(18) },
  { title: 'Development', dueDate: dateIn(28) },
  { title: 'Client Review & Testing', dueDate: dateIn(35) },
  { title: 'Launch', dueDate: dateIn(41) },
]
const variant = process.argv[2] ?? 'standard'
if (!['standard', 'review', 'empty'].includes(variant)) throw new Error('Choose standard, review, or empty.')
const phases = variant === 'review' ? previewPhases.map((phase, index) => ({
  ...phase,
  status: index < 4 ? 'COMPLETED' : index === 4 ? 'IN_REVIEW' : 'PENDING',
  completedAt: index < 4 ? dateIn(index - 5) : null,
})) : previewPhases

try {
  const token = randomBytes(32).toString('hex')
  await prisma.$transaction(async (tx) => {
    const developer = await tx.user.create({
      data: { name: 'Asha Singh', email: token.slice(0, 16) + '@portal-preview.invalid', password: 'preview-disabled' },
    })
    const workspace = await tx.workspace.create({
      data: { name: 'Northline Studio', members: { create: { userId: developer.id, role: 'OWNER' } } },
    })
    await tx.project.create({
      data: {
        name: 'Fieldwork website redesign',
        userId: developer.id,
        workspaceId: workspace.id,
        client: { create: { name: 'Morgan Lee', email: 'morgan@portal-preview.invalid', magicToken: token } },
        ...(variant !== 'empty' && {
          startDate: dateIn(-8),
          targetDeliveryDate: dateIn(41),
          milestones: { create: phases.map((phase, order) => ({ ...phase, order })) },
          invoices: { create: { number: 'INV-104', amount: 2400, dueDate: dateIn(14), paymentMode: 'TEST' } },
          clientRequests: { create: { title: 'Confirm the homepage headline', type: 'TEXT', dueDate: dateIn(3), blocksWork: false } },
          updates: { create: [
            { text: 'The first homepage concepts are in progress. The direction builds on the discovery notes.', createdAt: dateIn(-1) },
            { text: 'Discovery is complete. The sitemap and project scope are ready.', status: 'DONE', createdAt: dateIn(-5) },
          ] },
        }),
      },
    })
  })
  console.log('/portal/' + token)
} finally {
  await prisma.$disconnect()
}
