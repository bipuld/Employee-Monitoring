import * as Store from 'expo-secure-store';

// Accessible while locked, so alarms can be handled from the lock screen.
const options = { keychainAccessible: Store.AFTER_FIRST_UNLOCK };
export const getSecret = (key: string) => Store.getItemAsync(key, options);
export const setSecret = (key: string, value: string) => Store.setItemAsync(key, value, options);
export const dropSecret = (key: string) => Store.deleteItemAsync(key, options);
