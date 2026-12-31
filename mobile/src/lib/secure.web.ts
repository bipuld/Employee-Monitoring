export const getSecret = async (key: string) => localStorage.getItem(`karya-${key}`);
export const setSecret = async (key: string, value: string) => localStorage.setItem(`karya-${key}`, value);
export const dropSecret = async (key: string) => localStorage.removeItem(`karya-${key}`);
