import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';



const ACCESS_KEY = 'tm_access_token';
const REFRESH_KEY = 'tm_refresh_token';

let migrationChecked = false;

function warn(message: string): void {
  if (__DEV__) console.warn(`[secureStore] ${message}`);
}

async function safeSet(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value);
  } catch (e) {
    warn(`setItem failed (${key}); falling back to AsyncStorage`);
    await AsyncStorage.setItem(key, value);
  }
}

async function safeGet(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch (e) {
    warn(`getItem failed (${key}); falling back to AsyncStorage`);
    return AsyncStorage.getItem(key);
  }
}

async function safeDelete(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch (e) {
    warn(`deleteItem failed (${key})`);
  }
  // Always clear any legacy copy too.
  await AsyncStorage.removeItem(key);
}

/**
 * One-time migration of tokens previously stored in AsyncStorage. Runs lazily
 * before the first token read so restored sessions survive the upgrade.
 */
async function migrateIfNeeded(): Promise<void> {
  if (migrationChecked) return;
  migrationChecked = true;
  try {
    const [legacyAccess, legacyRefresh] = await Promise.all([
      AsyncStorage.getItem(ACCESS_KEY),
      AsyncStorage.getItem(REFRESH_KEY),
    ]);
    if (legacyAccess || legacyRefresh) {
      if (legacyAccess) await safeSet(ACCESS_KEY, legacyAccess);
      if (legacyRefresh) await safeSet(REFRESH_KEY, legacyRefresh);
      await AsyncStorage.multiRemove([ACCESS_KEY, REFRESH_KEY]);
    }
  } catch (e) {
    warn('migration failed');
  }
}

export async function getAccessToken(): Promise<string | null> {
  await migrateIfNeeded();
  return safeGet(ACCESS_KEY);
}

export async function getRefreshToken(): Promise<string | null> {
  await migrateIfNeeded();
  return safeGet(REFRESH_KEY);
}

export async function setTokens(access: string, refresh: string): Promise<void> {
  migrationChecked = true;
  await Promise.all([safeSet(ACCESS_KEY, access), safeSet(REFRESH_KEY, refresh)]);
  // Drop any legacy copies so tokens never linger in AsyncStorage.
  await AsyncStorage.multiRemove([ACCESS_KEY, REFRESH_KEY]);
}

export async function clearTokens(): Promise<void> {
  migrationChecked = true;
  await Promise.all([safeDelete(ACCESS_KEY), safeDelete(REFRESH_KEY)]);
}