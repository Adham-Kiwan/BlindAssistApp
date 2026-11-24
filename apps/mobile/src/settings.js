// Connection settings, saved on the phone in the iOS Keychain (D-045, D-051).
// They are typed on the phone so that no password is ever in the app's code or in git.
import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';

const STORAGE_KEY = 'blindassist.settings';

// Only the host name or IP: the port and path are fixed (D-035), and "http://…" here would build a
// broken WHIP address.
const settingsSchema = z.object({
  address: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9.-]+$/, 'Address: type only the Mac address, like 192.168.1.20'),
  user: z.string().trim().min(1, 'Publish user is required'),
  password: z.string().min(1, 'Publish password is required'),
});

/**
 * @typedef {{ address: string, user: string, password: string }} Settings
 */

/**
 * Read the saved settings. Anything missing or damaged counts as "not set up yet", so the app shows
 * the settings screen instead of crashing.
 * @returns {Promise<Settings | null>}
 */
export async function loadSettings() {
  try {
    const text = await SecureStore.getItemAsync(STORAGE_KEY);
    if (text === null) return null;
    const result = settingsSchema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * Validate what was typed and save it if it is correct.
 * @param {{ address: string, user: string, password: string }} input
 * @returns {Promise<{ settings: Settings } | { error: string }>}
 */
export async function saveSettings(input) {
  const result = settingsSchema.safeParse(input);
  if (!result.success) return { error: result.error.issues[0].message };
  await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(result.data));
  return { settings: result.data };
}

// The question language (P7-T03, D-066), saved on its own key so the connection settings above
// keep their schema. It sets the speech-to-text locale, the voice, and `lang` for the server.
const LANGUAGE_KEY = 'blindassist.lang';
const languageSchema = z.enum(['en', 'fr']);

/**
 * The phone's own language decides the first choice: French phone → French, anything else →
 * English (the app supports these two only). Hermes reports the iPhone's language through Intl.
 * @returns {'en' | 'fr'}
 */
function phoneLanguage() {
  const locale = Intl.DateTimeFormat().resolvedOptions().locale ?? '';
  return locale.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

/** @returns {Promise<'en' | 'fr'>} */
export async function loadLanguage() {
  try {
    const result = languageSchema.safeParse(await SecureStore.getItemAsync(LANGUAGE_KEY));
    return result.success ? result.data : phoneLanguage();
  } catch {
    return phoneLanguage();
  }
}

/** @param {'en' | 'fr'} lang */
export async function saveLanguage(lang) {
  await SecureStore.setItemAsync(LANGUAGE_KEY, languageSchema.parse(lang));
}
