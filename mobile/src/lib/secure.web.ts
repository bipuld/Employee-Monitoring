export const getSecret = async (key: string) => localStorage.getItem(`sms-${key}`);
export const setSecret = async (key: string, value: string) => localStorage.setItem(`sms-${key}`, value);
export const dropSecret = async (key: string) => localStorage.removeItem(`sms-${key}`);
