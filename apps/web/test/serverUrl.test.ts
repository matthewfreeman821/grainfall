import { describe, expect, it } from 'vitest';
import { resolveServerUrl } from '../src/net/serverUrl';

const http = { protocol: 'http:' };
const https = { protocol: 'https:' };

const ok = (input: string, page = http) => {
  const result = resolveServerUrl(input, page);
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result.url;
};

describe('resolveServerUrl', () => {
  it('accepts a bare host:port, using ws for loopback and wss otherwise', () => {
    expect(ok('localhost:8787')).toBe('ws://localhost:8787/ws');
    expect(ok('127.0.0.1:8787')).toBe('ws://127.0.0.1:8787/ws');
    expect(ok('grain.example.com')).toBe('wss://grain.example.com/ws');
  });

  it('maps http(s) to ws(s) and keeps an explicit path', () => {
    expect(ok('http://localhost:8787')).toBe('ws://localhost:8787/ws');
    expect(ok('https://grain.example.com/play')).toBe('wss://grain.example.com/play');
    expect(ok('wss://grain.example.com/ws')).toBe('wss://grain.example.com/ws');
  });

  it('trims whitespace and drops fragments', () => {
    expect(ok('  ws://localhost:8787/ws#x  ')).toBe('ws://localhost:8787/ws');
  });

  it('rejects empty input, other schemes, and embedded credentials', () => {
    expect(resolveServerUrl('', http).ok).toBe(false);
    expect(resolveServerUrl('   ', http).ok).toBe(false);
    expect(resolveServerUrl('ftp://example.com', http).ok).toBe(false);
    expect(resolveServerUrl('javascript://alert(1)', http).ok).toBe(false);
    expect(resolveServerUrl('wss://user:pass@example.com', http).ok).toBe(false);
  });

  it('refuses plain ws:// to a remote host from an https page, but allows loopback', () => {
    const blocked = resolveServerUrl('ws://example.com:8787', https);
    expect(blocked.ok).toBe(false);
    expect(ok('ws://localhost:8787', https)).toBe('ws://localhost:8787/ws');
    expect(ok('example.com:8787', https)).toBe('wss://example.com:8787/ws');
  });
});
