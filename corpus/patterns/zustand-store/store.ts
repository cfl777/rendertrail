import { create } from 'zustand';

type CartState = {
  items: { id: number; name: string; qty: number }[];
  add: (name: string) => void;
};

export const useCartStore = create<CartState>((set) => ({
  items: [],
  add: (name) => set((s) => ({ items: [...s.items, { id: s.items.length + 1, name, qty: 1 }] })),
}));
