import { useQuery } from '@tanstack/react-query';

import { ApiError, api } from '@/lib/api';
import type { Role } from '@/lib/types';

export interface Options { email: boolean; roles: { value: Role; label: string }[] }
export const useOptions = () => useQuery({ queryKey: ['options'], queryFn: () => api<Options>('/api/auth/options/', { auth: false }) }).data;
export const fieldOf = (e: unknown, name: string) => (e instanceof ApiError ? e.field(name) : undefined);
