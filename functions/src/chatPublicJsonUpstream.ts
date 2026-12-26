import {lookup} from 'node:dns/promises';
import type {IncomingMessage} from 'node:http';
import {get} from 'node:https';
import {ApiContractError} from './contracts';
import {isPublicIpAddress} from './nightscoutUpstream';
import {filterPublicJson, publicJsonUrl} from './shared/chatPublicJson';

const MAX_BYTES = 48 * 1024;
const TIMEOUT_MS = 8_000;
const unavailable = () =>
  new ApiContractError(
    502,
    'public_data_unavailable',
    'Public data is unavailable',
  );

export const decodePublicJsonRequest = (input: unknown): string => {
  if (
    typeof input === 'object' &&
    input !== null &&
    !Array.isArray(input) &&
    Object.keys(input).length === 2 &&
    'version' in input &&
    input.version === 1 &&
    'url' in input
  ) {
    const url = publicJsonUrl(input.url);
    if (url) {
      return url;
    }
  }
  throw new ApiContractError(
    400,
    'invalid_request',
    'Invalid public data source',
  );
};

type Address = {address: string; family: number};
type Transport = (
  url: URL,
  address: Address,
  signal: AbortSignal,
) => Promise<
  Pick<
    IncomingMessage,
    'headers' | 'statusCode' | typeof Symbol.asyncIterator
  > & {destroy(): void}
>;

// Resolve once, check every address and pin the selected result for TLS.
// Keep the hostname for certificate validation. Do not use a pooled socket,
// follow redirects, negotiate compression or forward any request headers.
const read: Transport = (url, resolved, signal) =>
  new Promise((resolve, reject) => {
    const request = get(
      url,
      {
        agent: false,
        signal,
        family: resolved.family,
        lookup: (_host, _options, callback) =>
          callback(null, resolved.address, resolved.family),
        headers: {Accept: 'application/json', 'Accept-Encoding': 'identity'},
      },
      resolve,
    );
    request.on('error', reject);
  });

const publicAddress = ({address, family}: Address): boolean =>
  isPublicIpAddress(address) &&
  (family === 4 ||
    (family === 6 &&
      /^[23][0-9a-f]{3}:/i.test(address) &&
      !/^2001:(?:0*:|0*1:|0*2:)/i.test(address) &&
      !/^2002:/i.test(address)));

const fetchData = async (
  url: URL,
  signal: AbortSignal,
  resolve: (host: string) => Promise<readonly Address[]>,
  transport: Transport,
) => {
  const addresses = await resolve(url.hostname);
  signal.throwIfAborted();
  const selected =
    addresses.find(address => address.family === 4) ?? addresses[0];
  if (!selected || !addresses.every(publicAddress)) {
    throw unavailable();
  }
  const response = await transport(url, selected, signal);
  try {
    const type =
      response.headers['content-type']?.split(';', 1)[0]?.trim() ?? '';
    if (
      response.statusCode !== 200 ||
      !/^application\/(?:[a-z0-9.-]+\+)?json$/i.test(type) ||
      (response.headers['content-encoding'] ?? 'identity') !== 'identity' ||
      Number(response.headers['content-length']) > MAX_BYTES
    ) {
      throw unavailable();
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of response) {
      const buffer = Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > MAX_BYTES) {
        throw unavailable();
      }
      chunks.push(buffer);
    }
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) {
      throw unavailable();
    }
    return filterPublicJson(parsed);
  } finally {
    response.destroy();
  }
};

export const readPublicJson = async (
  url: string,
  resolve: (host: string) => Promise<readonly Address[]> = host =>
    lookup(host, {all: true, verbatim: true}),
  transport: Transport = read,
) => {
  const normalized = publicJsonUrl(url);
  if (!normalized) {
    throw unavailable();
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await Promise.race([
      fetchData(new URL(normalized), controller.signal, resolve, transport),
      new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => reject(unavailable()),
          {once: true},
        );
      }),
    ]);
  } catch {
    // Never echo a URL, DNS reply, upstream payload or transport exception.
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
};
