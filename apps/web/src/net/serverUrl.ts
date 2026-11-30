export type ServerUrlResult = { ok: true; url: string } | { ok: false; error: string };

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface PageContext {
  protocol: string;
}

/**
 * Turns whatever a person types into a WebSocket URL for the game server.
 * "localhost:8787", "http://host:8787" and "wss://host/ws" all work.
 */
export function resolveServerUrl(input: string, page: PageContext): ServerUrlResult {
  const text = input.trim();
  if (text === '') return { ok: false, error: 'Enter a server address.' };

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  const bareHost = hasScheme ? '' : text.split(/[/?#]/, 1)[0]!.replace(/:\d+$/, '').toLowerCase();
  const withScheme = hasScheme ? text : `${LOOPBACK_HOSTS.has(bareHost) ? 'ws' : 'wss'}://${text}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: 'That does not look like a valid address.' };
  }

  if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    return { ok: false, error: 'Use a ws://, wss://, http:// or https:// address.' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, error: 'Do not put credentials in the address.' };
  }
  if (page.protocol === 'https:' && url.protocol === 'ws:' && !LOOPBACK_HOSTS.has(url.hostname)) {
    return { ok: false, error: 'Browsers block plain ws:// from an https page. Use wss:// instead.' };
  }

  if (url.pathname === '' || url.pathname === '/') url.pathname = '/ws';
  url.hash = '';
  return { ok: true, url: url.toString() };
}
