/** Small, non-secret preferences only (server address, room, display name). */
const PREFIX = 'grainfall:';

export function loadSetting(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(PREFIX + key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, value);
  } catch {
    // Storage can be unavailable (private mode); preferences just won't persist.
  }
}
