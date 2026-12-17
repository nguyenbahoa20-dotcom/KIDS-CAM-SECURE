export function isVideoOnlyOffer(sdp) {
  if (typeof sdp !== 'string' || sdp.length === 0 || Buffer.byteLength(sdp, 'utf8') > 64 * 1024) return false;
  const lines = sdp.split(/\r?\n/).filter(Boolean);
  const media = lines.filter(line => /^m=/i.test(line));
  return lines.includes('v=0') && media.length === 1 && /^m=video\s+\d+\s+UDP\/TLS\/RTP\/SAVPF\s+/i.test(media[0]);
}
