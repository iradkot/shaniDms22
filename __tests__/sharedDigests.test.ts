import {createHash} from 'crypto';
import {sha256Hex} from '../src/modules/shared/sha256';
import {sha256Hex as pluginDigest} from '../src/modules/plugins/domain/canonical';

test('journal and plugin digests stay compatible across UTF-8 and block boundaries', () => {
  expect(pluginDigest).toBe(sha256Hex);
  for (const value of [
    '',
    'שלום 🦋',
    ...[55, 56, 64, 1234].map(n => 'a'.repeat(n)),
  ]) {
    expect(sha256Hex(value)).toBe(
      createHash('sha256').update(value).digest('hex'),
    );
  }
});
