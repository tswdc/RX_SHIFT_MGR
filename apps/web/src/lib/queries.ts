import type {
  AnalyticsSummary,
  AuditPage,
  CoworkerDto,
  MailConnectionDto,
  MyAssignmentDto,
  Paginated,
  PersonnelDto,
  Role,
  ShiftDto,
  ShiftTagDto,
  SwapOptionDto,
  SwapRequestDto,
} from '@rx/shared';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from './api';

export interface Me {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  worksShifts: boolean;
  /** Whether the user has accepted the current Terms of Use and Privacy Notice. */
  termsAccepted: boolean;
}

export interface ShiftFilters {
  from: string;
  to: string;
  tagId?: string;
  userId?: string;
  mine?: boolean;
  understaffed?: boolean;
}

/** Query keys; mutations invalidate by prefix. */
export const keys = {
  me: ['me'] as const,
  tags: ['shift-tags'] as const,
  coworkers: ['coworkers'] as const,
  shifts: ['shifts'] as const,
  myAssignments: ['my-assignments'] as const,
  swaps: ['swaps'] as const,
  summary: ['summary'] as const,
  personnel: ['personnel'] as const,
  mailConnection: ['mail-connection'] as const,
};

export const useMe = () =>
  useQuery({ queryKey: keys.me, queryFn: () => api.get<Me>('/auth/me'), staleTime: 5 * 60_000 });

/** Whether my swap emails go out from my own mailbox. */
export const useMailConnection = () =>
  useQuery({
    queryKey: keys.mailConnection,
    queryFn: () => api.get<MailConnectionDto>('/mail-consent'),
    staleTime: 5 * 60_000,
  });

export const useShiftTags = () =>
  useQuery({
    queryKey: keys.tags,
    queryFn: () => api.get<ShiftTagDto[]>('/shift-tags'),
    staleTime: 5 * 60_000,
  });

export const useCoworkers = () =>
  useQuery({
    queryKey: keys.coworkers,
    queryFn: () => api.get<CoworkerDto[]>('/personnel/coworkers'),
    staleTime: 5 * 60_000,
  });

export const useShifts = (filters: ShiftFilters) =>
  useQuery({
    queryKey: [...keys.shifts, filters],
    queryFn: () => api.get<ShiftDto[]>('/shifts', { ...filters }),
    placeholderData: keepPreviousData,
  });

export const useMyAssignments = () =>
  useQuery({
    queryKey: keys.myAssignments,
    queryFn: () => api.get<MyAssignmentDto[]>('/assignments/me'),
  });

export const useSwaps = () =>
  useQuery({
    queryKey: keys.swaps,
    queryFn: () => api.get<SwapRequestDto[]>('/swaps', { direction: 'all' }),
  });

export const useSwapOptions = (assignmentId: string | undefined) =>
  useQuery({
    queryKey: [...keys.swaps, 'options', assignmentId],
    queryFn: () =>
      api.get<{ blockedReason: string | null; options: SwapOptionDto[] }>('/swaps/options', {
        assignmentId,
      }),
    enabled: Boolean(assignmentId),
  });

export const useSummary = (from: string, to: string) =>
  useQuery({
    queryKey: [...keys.summary, from, to],
    queryFn: () => api.get<AnalyticsSummary>('/analytics/summary', { from, to }),
    placeholderData: keepPreviousData,
  });

export const usePersonnel = (query: {
  search?: string;
  role?: string;
  isActive?: string;
  page: number;
}) =>
  useQuery({
    queryKey: [...keys.personnel, query],
    queryFn: () => api.get<Paginated<PersonnelDto>>('/personnel', { ...query, pageSize: 50 }),
    placeholderData: keepPreviousData,
  });

export interface AuditFilters {
  search?: string;
  action?: string;
  userId?: string;
  from?: string;
  to?: string;
}

/** Newest-first audit log, loaded a page at a time with a cursor. */
export const useAuditLogs = (filters: AuditFilters) =>
  useInfiniteQuery({
    queryKey: ['audit', filters],
    queryFn: ({ pageParam }) =>
      api.get<AuditPage>('/audit', { ...filters, cursor: pageParam, pageSize: 50 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const useSwapHistory = (from: string, to: string) =>
  useQuery({
    queryKey: [...keys.summary, 'swaps', from, to],
    queryFn: () => api.get<SwapRequestDto[]>('/analytics/swaps', { from, to }),
  });
