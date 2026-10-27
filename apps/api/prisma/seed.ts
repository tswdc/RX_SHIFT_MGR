import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

// Idempotent baseline data: the two standard shift tags and the first admin.
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is not set');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const shiftTags = [
  {
    name: 'Morning Shift',
    colorCode: '#F59E0B',
    defaultStartTime: '08:00',
    defaultEndTime: '16:00',
    defaultRequiredStaff: 2,
  },
  {
    name: 'Evening Shift',
    colorCode: '#6366F1',
    defaultStartTime: '16:00',
    defaultEndTime: '00:00',
    defaultRequiredStaff: 2,
  },
];

async function main(): Promise<void> {
  for (const tag of shiftTags) {
    await prisma.shiftTag.upsert({ where: { name: tag.name }, update: {}, create: tag });
  }

  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail) {
    await prisma.user.upsert({
      where: { email: adminEmail },
      update: { role: 'ADMIN', isActive: true },
      create: {
        email: adminEmail,
        fullName: process.env.SEED_ADMIN_NAME?.trim() || adminEmail,
        role: 'ADMIN',
      },
    });
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
