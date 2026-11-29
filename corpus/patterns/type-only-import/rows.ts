import type { User } from './types';

export type Row = { id: number; label: string };

export const USERS: User[] = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, name: `User ${i + 1}` }));

export function toRow(user: User): Row {
  return { id: user.id, label: user.name };
}
