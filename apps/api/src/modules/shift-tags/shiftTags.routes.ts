import { Router } from 'express';
import { createShiftTagSchema, updateShiftTagSchema, type ShiftTagDto } from '@rx/shared';
import { conflict, notFound } from '../../lib/errors';
import { prisma } from '../../lib/prisma';
import { parseInput, uuidParamSchema } from '../../lib/validation';
import { requireAdmin } from '../../middleware/requireRole';
import type { ShiftTag } from '../../generated/prisma/client';

export const toShiftTagDto = (tag: ShiftTag): ShiftTagDto => ({
  id: tag.id,
  name: tag.name,
  colorCode: tag.colorCode,
  defaultStartTime: tag.defaultStartTime,
  defaultEndTime: tag.defaultEndTime,
  defaultRequiredStaff: tag.defaultRequiredStaff,
});

export const shiftTagsRouter = Router();

shiftTagsRouter.get('/', async (_req, res) => {
  const tags = await prisma.shiftTag.findMany({ orderBy: { defaultStartTime: 'asc' } });
  res.json(tags.map(toShiftTagDto));
});

shiftTagsRouter.post('/', requireAdmin, async (req, res) => {
  const data = parseInput(createShiftTagSchema, req.body);
  res.status(201).json(toShiftTagDto(await prisma.shiftTag.create({ data })));
});

shiftTagsRouter.patch('/:id', requireAdmin, async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  const data = parseInput(updateShiftTagSchema, req.body);
  // Changing defaults never rewrites existing shifts; they keep their own times and headcount.
  res.json(toShiftTagDto(await prisma.shiftTag.update({ where: { id }, data })));
});

shiftTagsRouter.delete('/:id', requireAdmin, async (req, res) => {
  const { id } = parseInput(uuidParamSchema, req.params);
  const tag = await prisma.shiftTag.findUnique({
    where: { id },
    include: { _count: { select: { shifts: true } } },
  });
  if (!tag) throw notFound('Shift tag not found');
  if (tag._count.shifts > 0) {
    throw conflict(`"${tag.name}" is used by ${tag._count.shifts} shift(s) and cannot be deleted`);
  }
  await prisma.shiftTag.delete({ where: { id } });
  res.status(204).end();
});
