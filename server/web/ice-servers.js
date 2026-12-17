// Parse MediaMTX's RFC 9725 Link values and accept only valid ICE URL schemes.
export function parseIceServers(linkHeader) {
  if (typeof linkHeader !== 'string' || linkHeader.length > 16_384) return [];
  const servers = [];
  for (const [, url, parameters] of linkHeader.matchAll(/<([^<>]+)>((?:(?!<[^<>]*>).)*)/g)) {
    const rel = /(?:^|;)\s*rel\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(parameters);
    if ((rel?.[1] || rel?.[2]) !== 'ice-server' || !/^(stun|stuns|turn|turns):/i.test(url)) continue;
    const read = name => {
      const match = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^;\\s]+))`, 'i').exec(parameters);
      return (match?.[1] ?? match?.[2] ?? '').replace(/\\(["\\])/g, '$1');
    };
    const server = { urls: url };
    const username = read('username'); const credential = read('credential');
    if (username) server.username = username;
    if (credential) server.credential = credential;
    servers.push(server);
    if (servers.length >= 8) break;
  }
  return servers;
}
