/** Syntactic guard for links and endpoints. Network reads must separately
 * resolve and validate the host address before connecting. */
export const isPublicHostname = (host: string): boolean =>
  host.length <= 253 &&
  /\.[a-z]{2,63}$/i.test(host) &&
  !/\.(?:local|internal|localdomain|localhost|home|lan|corp|intranet|onion|arpa|invalid|test)$/i.test(
    host,
  ) &&
  host
    .split('.')
    .every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
