import { env } from '../config/env';
import { createPrismaClient } from './prismaClient';

export const prisma = createPrismaClient(env.DATABASE_URL);
