'use strict';

const net = require('node:net');
const crypto = require('node:crypto');

const MAX_HEADER = 16 * 1024;
const MAX_SDP = 128 * 1024;

function digestHex(algorithm, value) {
  return crypto.createHash(algorithm).update(value, 'utf8').digest('hex');
}

function quoteDigest(value) {
  if (/[\r\n\u0000]/.test(value)) throw new Error('invalid_auth_challenge');
  return `"${value.replace(/(["\\])/g, '\\$1')}"`;
}

function parseDigestChallenge(value) {
  if (!/^Digest\s/i.test(value)) return null;
  const params = {};
  for (const match of value.slice(value.indexOf(' ') + 1).matchAll(/(?:^|,)\s*([A-Za-z][\w-]*)\s*=\s*(?:"((?:\\.|[^"])*)"|([^,\s]+))/g)) {
    params[match[1].toLowerCase()] = (match[2] ?? match[3] ?? '').replace(/\\(["\\])/g, '$1');
  }
  return params;
}

function digestAuthorization(challenge, camera, uri) {
  const params = parseDigestChallenge(challenge);
  if (!params?.realm || !params.nonce) throw new Error('unsupported_auth_challenge');
  const algorithm = String(params.algorithm || 'MD5').toUpperCase();
  const baseAlgorithm = algorithm.endsWith('-SESS') ? algorithm.slice(0, -5) : algorithm;
  if (!['MD5', 'SHA-256'].includes(baseAlgorithm)) throw new Error('unsupported_auth_algorithm');

  const qops = String(params.qop || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  if (qops.length && !qops.includes('auth')) throw new Error('unsupported_auth_qop');
  const qop = qops.length ? 'auth' : '';
  const nc = '00000001';
  const cnonce = crypto.randomBytes(16).toString('hex');
  const hash = value => digestHex(baseAlgorithm, value);
  let ha1 = hash(`${camera.username}:${params.realm}:${camera.password}`);
  if (algorithm.endsWith('-SESS')) ha1 = hash(`${ha1}:${params.nonce}:${cnonce}`);
  const ha2 = hash(`DESCRIBE:${uri}`);
  const response = qop
    ? hash(`${ha1}:${params.nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : hash(`${ha1}:${params.nonce}:${ha2}`);
  const fields = [
    `username=${quoteDigest(camera.username)}`,
    `realm=${quoteDigest(params.realm)}`,
    `nonce=${quoteDigest(params.nonce)}`,
    `uri=${quoteDigest(uri)}`,
    `response=${quoteDigest(response)}`,
    `algorithm=${algorithm}`
  ];
  if (qop) fields.push(`qop=${qop}`, `nc=${nc}`, `cnonce=${quoteDigest(cnonce)}`);
  if (params.opaque) fields.push(`opaque=${quoteDigest(params.opaque)}`);
  return `Digest ${fields.join(', ')}`;
}

function basicAuthorization(camera) {
  return `Basic ${Buffer.from(`${camera.username}:${camera.password}`, 'utf8').toString('base64')}`;
}

function parseRtspResponse(buffer) {
  const headerEnd = buffer.indexOf('\r\n\r\n');
  if (headerEnd < 0) {
    if (buffer.length > MAX_HEADER) throw new Error('rtsp_headers_too_large');
    return null;
  }
  if (headerEnd > MAX_HEADER) throw new Error('rtsp_headers_too_large');
  const lines = buffer.subarray(0, headerEnd).toString('latin1').split('\r\n');
  const status = lines.shift()?.match(/^RTSP\/1\.[01]\s+(\d{3})(?:\s|$)/i);
  if (!status) throw new Error('invalid_rtsp_response');
  const headers = {};
  for (const line of lines) {
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    (headers[key] ||= []).push(value);
  }
  const contentLengthValue = headers['content-length']?.[0];
  const contentLength = contentLengthValue === undefined ? 0 : Number(contentLengthValue);
  if (!Number.isInteger(contentLength) || contentLength < 0 || contentLength > MAX_SDP) throw new Error('invalid_rtsp_content_length');
  const bodyStart = headerEnd + 4;
  if (buffer.length < bodyStart + contentLength) return null;
  return {
    statusCode: Number(status[1]),
    headers: Object.fromEntries(Object.entries(headers).map(([key, values]) => [key, values.length === 1 ? values[0] : values])),
    body: buffer.subarray(bodyStart, bodyStart + contentLength)
  };
}

function exchange(camera, uri, cseq, authorization, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: camera.host, port: camera.port });
    let data = Buffer.alloc(0);
    let settled = false;
    const connectTimer = setTimeout(() => finish(new Error('rtsp_timeout')), timeoutMs);
    const finish = (error, response) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      socket.destroy();
      if (error) reject(error); else resolve(response);
    };
    socket.setTimeout(timeoutMs, () => finish(new Error('rtsp_timeout')));
    socket.once('error', () => finish(new Error('rtsp_connect_failed')));
    socket.on('data', chunk => {
      if (chunk.length > MAX_HEADER + MAX_SDP + 4 - data.length) return finish(new Error('rtsp_response_too_large'));
      data = Buffer.concat([data, chunk]);
      try {
        const response = parseRtspResponse(data);
        if (response) finish(null, response);
        else if (data.length > MAX_HEADER + MAX_SDP + 4) finish(new Error('rtsp_response_too_large'));
      } catch (error) { finish(error); }
    });
    socket.once('connect', () => {
      const lines = [
        `DESCRIBE ${uri} RTSP/1.0`,
        `CSeq: ${cseq}`,
        'Accept: application/sdp',
        'User-Agent: KidsCam-Local'
      ];
      if (authorization) lines.push(`Authorization: ${authorization}`);
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    });
  });
}

function rtspAuthError() {
  return new Error('Không xác thực được tài khoản RTSP. Hãy kiểm tra tài khoản chỉ xem và mật khẩu camera.');
}

async function probeRtspTracks(camera, { timeoutMs = 5000, requireAuthentication = true } = {}) {
  if (!camera || net.isIP(camera.host) !== 4 || !Number.isInteger(camera.port) || camera.port < 1 || camera.port > 65535 ||
      typeof camera.streamPath !== 'string' || !camera.streamPath.startsWith('/') || /[\s\r\n?#]/.test(camera.streamPath) ||
      typeof camera.username !== 'string' || typeof camera.password !== 'string') {
    throw new Error('Camera RTSP có cấu hình không hợp lệ.');
  }
  const uri = `rtsp://${camera.host}:${camera.port}${camera.streamPath}`;
  let response;
  try { response = await exchange(camera, uri, 1, null, timeoutMs); }
  catch (error) {
    if (error.message === 'rtsp_timeout') throw new Error('Hết thời gian kiểm tra RTSP. Kiểm tra IP, cổng và kết nối mạng camera.');
    if (error.message === 'rtsp_connect_failed') throw new Error('Không kết nối được camera để kiểm tra RTSP. Kiểm tra IP, cổng và firewall.');
    throw new Error('Camera trả về phản hồi RTSP không hợp lệ.');
  }

  let authenticated = false;
  if (response.statusCode === 401) {
    const challenges = Array.isArray(response.headers['www-authenticate'])
      ? response.headers['www-authenticate'] : [response.headers['www-authenticate']].filter(Boolean);
    const digest = challenges.find(value => /^Digest\s/i.test(value));
    const basic = challenges.find(value => /^Basic\s/i.test(value));
    let authorization;
    try {
      if (digest) authorization = digestAuthorization(digest, camera, uri);
      else if (basic) authorization = basicAuthorization(camera);
      else throw new Error('unsupported_auth_challenge');
    } catch { throw new Error('Camera dùng kiểu xác thực RTSP không được hỗ trợ.'); }
    try { response = await exchange(camera, uri, 2, authorization, timeoutMs); }
    catch (error) {
      if (error.message === 'rtsp_timeout') throw new Error('Hết thời gian xác thực RTSP. Kiểm tra mạng hoặc tài khoản camera.');
      throw rtspAuthError();
    }
    if (response.statusCode !== 200) throw rtspAuthError();
    authenticated = true;
  } else if (response.statusCode === 200 && requireAuthentication) {
    throw new Error('Camera RTSP không yêu cầu đăng nhập. Bật xác thực và dùng tài khoản chỉ xem trước khi gửi stream.');
  } else if (response.statusCode !== 200) {
    throw new Error(`Camera từ chối kiểm tra RTSP (mã ${response.statusCode}).`);
  }

  const contentType = String(response.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/sdp') throw new Error('Camera không trả mô tả SDP RTSP hợp lệ.');
  const sdp = response.body.toString('utf8');
  const lines = sdp.split(/\r?\n/).filter(Boolean);
  const mediaTypes = lines.filter(line => /^m=/i.test(line)).map(line => line.slice(2).trim().split(/\s+/, 1)[0].toLowerCase());
  if (!lines.includes('v=0') || mediaTypes.length !== 1 || mediaTypes[0] !== 'video') {
    throw new Error('Không gửi stream: RTSP đang có audio hoặc track khác video. Trong cấu hình Video/Audio của camera/NVR, chọn Video Only, lưu lại rồi thử lại.');
  }
  return { videoOnly: true, authenticated, mediaTypes };
}

module.exports = { parseRtspResponse, probeRtspTracks };
