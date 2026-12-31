import { ApiError } from '@/lib/api';

export const fieldOf = (e: unknown, name: string) => (e instanceof ApiError ? e.field(name) : undefined);
