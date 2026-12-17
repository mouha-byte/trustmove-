export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
export const isPhone = (v: string) => /^\+?[0-9\s]{8,15}$/.test(v.trim());
export const toNumber = (v: string): number => Number(v.replace(',', '.').replace(/\s/g, ''));
