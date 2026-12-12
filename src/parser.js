/*
 * Backchat — WhatsApp export parser.
 * Works in the browser (window.BackchatParser) and in Node (module.exports).
 *
 * Supports:
 *   iOS:      [12/12/26, 21:53:12] Name: message
 *             [12/12/26], 21:53:12] Name: message      (variant)
 *   Android:  12/12/26, 21:53 - Name: message
 * plus 12h clocks (9:53:12 PM), dotted/dashed dates and multi-line messages.
 */
(function (root) {
  'use strict';

  const BIDI = /[‎‏‪-‮⁦-⁩]/g;
  const TIME = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?)?`;
  const DATE = String.raw`(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4})`;
  const IOS_RE = new RegExp(String.raw`^\[${DATE}\]?,?\s+${TIME}\]\s?(.*)$`);
  const ANDROID_RE = new RegExp(String.raw`^${DATE},?\s+${TIME}\s[-–]\s(.*)$`);

  const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];
  const VIDEO_EXT = ['mp4', 'mov', 'm4v', '3gp', 'webm', 'mkv'];
  const AUDIO_EXT = ['opus', 'ogg', 'm4a', 'mp3', 'aac', 'wav', 'amr', 'oga'];

  function classifyFile(name) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    const upper = name.toUpperCase();
    if (upper.includes('STICKER') && ext === 'webp') return 'sticker';
    if (IMAGE_EXT.includes(ext)) return 'image';
    if (VIDEO_EXT.includes(ext)) return upper.includes('GIF') ? 'gif' : 'video';
    if (AUDIO_EXT.includes(ext)) return 'audio';
    if (ext === 'vcf') return 'contact';
    return 'document';
  }

  function splitLines(text) {
    return text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  }

  function matchHeader(line) {
    // Normalise exotic spaces used in time stamps and strip a leading LRM.
    const norm = line.replace(/^[‎‏]+/, '').replace(/[  ]/g, ' ');
    let m = IOS_RE.exec(norm);
    if (m) return { m, style: 'ios' };
    m = ANDROID_RE.exec(norm);
    if (m) return { m, style: 'android' };
    return null;
  }

  function parse(text) {
    const lines = splitLines(text);
    const raw = [];
    let cur = null;

    for (const line of lines) {
      const h = matchHeader(line);
      if (h) {
        const m = h.m;
        cur = {
          a: +m[1], b: +m[2], c: +m[3], aLen: m[1].length,
          hh: +m[4], mm: +m[5], ss: m[6] ? +m[6] : 0, ampm: m[7] || '',
          rest: m[8], style: h.style,
        };
        raw.push(cur);
      } else if (cur) {
        cur.rest += '\n' + line;
      }
    }

    // Work out the date order (D/M/Y vs M/D/Y) from the whole file.
    let order = 'dmy';
    if (raw.some(r => r.aLen === 4)) order = 'ymd';
    else if (raw.some(r => r.a > 12)) order = 'dmy';
    else if (raw.some(r => r.b > 12)) order = 'mdy';

    const messages = [];
    for (const r of raw) {
      let d, mo, y;
      if (r.aLen === 4) { y = r.a; mo = r.b; d = r.c; }
      else if (order === 'mdy') { mo = r.a; d = r.b; y = r.c; }
      else { d = r.a; mo = r.b; y = r.c; }
      if (y < 100) y += 2000;
      let hh = r.hh;
      const ap = r.ampm.replace(/[.\s]/g, '').toLowerCase();
      if (ap === 'pm' && hh < 12) hh += 12;
      if (ap === 'am' && hh === 12) hh = 0;
      const ts = new Date(y, mo - 1, d, hh, r.mm, r.ss).getTime();

      // Split "Sender: text". Lines without a sender are system messages.
      let sender = null, body = r.rest;
      const idx = r.rest.indexOf(': ');
      const nl = r.rest.indexOf('\n');
      if (idx > 0 && (nl === -1 || idx < nl)) {
        sender = r.rest.slice(0, idx).replace(BIDI, '').replace(/^~\s*/, '').trim();
        body = r.rest.slice(idx + 2);
      } else if (r.rest.endsWith(':') && r.style === 'ios') {
        sender = r.rest.slice(0, -1).replace(BIDI, '').trim();
        body = '';
      }
      messages.push(buildMessage(ts, sender, body));
    }

    // In iOS group exports, system notices are "sent" by the group itself.
    let groupName = null;
    const enc = messages.find(m => /end-to-end encrypted/i.test(m.text) && m.system);
    if (enc && enc.sender) {
      const others = messages.some(m => m.sender === enc.sender && !m.system);
      if (!others) groupName = enc.sender;
    }

    const counts = new Map();
    messages.forEach((m, i) => {
      m.idx = i;
      if (m.system) return;
      counts.set(m.sender, (counts.get(m.sender) || 0) + 1);
    });
    const participants = [...counts.entries()]
      .sort((x, y) => y[1] - x[1])
      .map(([name, count]) => ({ name, count }));

    return { messages, participants, groupName, dateOrder: order };
  }

  function buildMessage(ts, sender, body) {
    const startsWithMark = /^[‎‏]/.test(body);
    let text = body.replace(BIDI, '');
    const msg = { ts, sender, text: '', kind: 'text', file: null, edited: false, system: false };

    if (/\s*<This message was edited>\s*$/.test(text)) {
      msg.edited = true;
      text = text.replace(/\s*<This message was edited>\s*$/, '');
    }

    // iOS attachment
    let m = /<attached:\s*([^>]+)>/.exec(text);
    if (m) {
      msg.file = m[1].trim();
      msg.kind = classifyFile(msg.file);
      msg.text = (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim();
      return msg;
    }
    // Android attachment
    m = /^(.+?\.[A-Za-z0-9]{2,5}) \(file attached\)\n?([\s\S]*)$/.exec(text);
    if (m) {
      msg.file = m[1].trim();
      msg.kind = classifyFile(msg.file);
      msg.text = m[2].trim();
      return msg;
    }
    m = /^(image|video|audio|sticker|GIF|document|Contact card|<Media) omitted>?$/i.exec(text.trim());
    if (m) {
      msg.kind = 'omitted';
      msg.text = m[1].startsWith('<') ? 'Media omitted' : `${m[1][0].toUpperCase()}${m[1].slice(1)} omitted`;
      return msg;
    }
    m = /^(document omitted|.+ • \d+ pages? document omitted)$/i.exec(text.trim());
    if (m) { msg.kind = 'omitted'; msg.text = text.trim(); return msg; }

    if (/^(This message was deleted\.?|You deleted this message\.?|This message was deleted by admin.*)$/i.test(text.trim())) {
      msg.kind = 'deleted';
      msg.text = text.trim();
      return msg;
    }

    msg.text = text;
    if (!sender || startsWithMark) {
      msg.system = true;
      msg.kind = 'system';
    }
    return msg;
  }

  const api = { parse, classifyFile };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BackchatParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
