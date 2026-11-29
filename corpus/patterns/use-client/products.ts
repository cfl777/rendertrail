'use client';

export const PRODUCTS = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, name: `${['Red', 'Blue', 'Green'][i % 3]} shirt ${i + 1}` }));
