import { describe, expect, it } from 'vitest';
import { MAX_MESSAGE_BYTES, MAX_POINTS_PER_PAINT, parseClientMessage } from './index';

describe('parseClientMessage', () => {
  it('accepts well-formed messages', () => {
    expect(parseClientMessage('{"t":"hello","room":"lobby","name":" Ada "}')).toEqual({
      t: 'hello',
      room: 'lobby',
      name: 'Ada',
    });
    expect(parseClientMessage('{"t":"paint","m":2,"r":4,"pts":[[1,2],[3,4]]}')).not.toBeNull();
    expect(parseClientMessage('{"t":"hash","tick":30,"hash":4294967295}')).not.toBeNull();
  });

  it.each([
    ['not json', 'nope'],
    ['unknown type', '{"t":"nuke"}'],
    ['bad room', '{"t":"hello","room":"../etc","name":"x"}'],
    ['empty name', '{"t":"hello","room":"a","name":"  "}'],
    ['material out of range', '{"t":"paint","m":4,"r":2,"pts":[[1,1]]}'],
    ['radius too big', '{"t":"paint","m":1,"r":99,"pts":[[1,1]]}'],
    ['point off the grid', '{"t":"paint","m":1,"r":2,"pts":[[256,1]]}'],
    ['fractional point', '{"t":"paint","m":1,"r":2,"pts":[[1.5,1]]}'],
    ['no points', '{"t":"paint","m":1,"r":2,"pts":[]}'],
    ['negative hash', '{"t":"hash","tick":1,"hash":-1}'],
  ])('rejects %s', (_label, raw) => {
    expect(parseClientMessage(raw)).toBeNull();
  });

  it('rejects too many points and oversized payloads', () => {
    const pts = JSON.stringify(Array.from({ length: MAX_POINTS_PER_PAINT + 1 }, () => [1, 1]));
    expect(parseClientMessage(`{"t":"paint","m":1,"r":2,"pts":${pts}}`)).toBeNull();
    expect(parseClientMessage(' '.repeat(MAX_MESSAGE_BYTES + 1))).toBeNull();
  });
});
