/* Backchat — renderer */
(() => {
  'use strict';
  const api = window.backchat;
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  document.body.classList.add(api.platform);

  // ---------- state ----------
  let chat = null;      // { id, dir, name, messages, participants, files:Set, isGroup, media:[] }
  let me = '';
  let winStart = 0, winEnd = 0;
  let recents = [];
  const CHUNK = 200, MAX_RENDERED = 1200, EDGE = 1500;

  const scroller = $('#scroller');
  const list = $('#list');

  // ---------- helpers ----------
  const COLORS = ['#e542a3', '#1f7aec', '#d3396d', '#ff8b38', '#00a884', '#9466d6', '#c47c00', '#06a3a3',
    '#e26d5c', '#53a2d9', '#a15ed4', '#2f9e44', '#d9480f', '#7c5cff', '#cc4b8c', '#3e8e7e'];
  function colorFor(name) {
    let h = 0;
    for (const c of name || '') h = (h * 31 + c.codePointAt(0)) >>> 0;
    return COLORS[h % COLORS.length];
  }
  function initials(name) {
    const parts = (name || '?').replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '#';
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  function avatar(node, name) {
    node.textContent = initials(name);
    node.style.background = colorFor(name);
  }
  const dayKey = (ts) => { const d = new Date(ts); return d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate(); };
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  function fmtDay(ts) {
    const d = new Date(ts), now = new Date();
    const diff = (new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000;
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    if (diff > 1 && diff < 7) return d.toLocaleDateString([], { weekday: 'long' });
    return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
  }
  const fmtShort = (ts) => new Date(ts).toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });
  const mediaUrl = (file) => `bcmedia://chat/${chat.id}/${encodeURIComponent(file)}`;
  const hasFile = (f) => f && chat.files.has(f);

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 3500);
  }

  // ---------- WhatsApp text formatting ----------
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<]+[^\s<.,:;"')\]!?])/gi;
  function formatText(text, highlight) {
    const blocks = text.split(/```/);
    return blocks.map((part, i) => {
      if (i % 2 === 1) return `<pre>${esc(part)}</pre>`;
      let s = esc(part);
      const links = [];
      s = s.replace(URL_RE, (u) => {
        links.push(u);
        return `\u0000${links.length - 1}\u0000`;
      });
      s = s
        .replace(/(^|[\s(\[{"'])\*(?!\s)([^*\n]+?)\*(?=$|[\s).,!?:;\]}"'])/g, '$1<b>$2</b>')
        .replace(/(^|[\s(\[{"'])_(?!\s)([^_\n]+?)_(?=$|[\s).,!?:;\]}"'])/g, '$1<i>$2</i>')
        .replace(/(^|[\s(\[{"'])~(?!\s)([^~\n]+?)~(?=$|[\s).,!?:;\]}"'])/g, '$1<s>$2</s>')
        .replace(/`([^`\n]+)`/g, '<span class="mono">$1</span>');
      if (highlight) s = highlightHtml(s, highlight);
      s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => {
        const u = links[+n];
        const href = /^www\./i.test(u) ? 'https://' + u : u;
        return `<a data-href="${href.replace(/&amp;/g, '&').replace(/"/g, '&quot;')}">${u}</a>`;
      });
      return s;
    }).join('');
  }
  function highlightHtml(html, q) {
    const re = new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    // only touch text outside tags
    return html.replace(/(^|>)([^<]*)/g, (_, a, txt) => a + txt.replace(re, (m) => `<mark>${m}</mark>`));
  }
  function isBigEmoji(t) {
    const s = t.trim();
    if (!s || s.length > 24) return false;
    if (!/^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(s)) return false;
    const n = [...new Intl.Segmenter().segment(s.replace(/\s/g, ''))].length;
    return n > 0 && n <= 3 && !/^[\d#*\s]+$/.test(s);
  }

  // ---------- rendering ----------
  let searchTerm = '';

  function renderItem(i) {
    const m = chat.messages[i];
    const prev = chat.messages[i - 1];
    const item = el('div', 'item');
    item.dataset.idx = i;
    const newDay = !prev || dayKey(prev.ts) !== dayKey(m.ts);
    if (newDay) {
      const d = el('div', 'day');
      d.appendChild(el('div', 'day-pill', fmtDay(m.ts)));
      item.appendChild(d);
    }
    if (m.system) {
      const s = el('div', 'sys');
      const inner = el('div');
      inner.innerHTML = formatText(m.text, searchTerm);
      s.appendChild(inner);
      item.appendChild(s);
      return item;
    }
    const mine = me && m.sender === me;
    const first = newDay || !prev || prev.system || prev.sender !== m.sender;
    const row = el('div', `row ${mine ? 'out' : 'in'}${first ? ' first' : ''}${m.kind === 'sticker' ? ' sticker' : ''}`);
    const bubble = el('div', 'bubble');
    if (first && !mine && chat.isGroup) {
      const sn = el('div', 'sender', m.sender);
      sn.style.color = colorFor(m.sender);
      bubble.appendChild(sn);
    }
    const metaText = (m.edited ? 'Edited  ' : '') + fmtTime(m.ts);
    const meta = (cls) => el('span', 'meta' + (cls ? ' ' + cls : ''), metaText);
    const textNode = (cls, text) => {
      const t = el('div', cls);
      t.innerHTML = formatText(text, searchTerm);
      t.appendChild(el('span', 'spacer' + (m.edited ? ' edited' : '')));
      return t;
    };

    switch (m.kind) {
      case 'text': {
        const t = textNode('text' + (isBigEmoji(m.text) ? ' big-emoji' : ''), m.text);
        bubble.appendChild(t);
        bubble.appendChild(meta());
        break;
      }
      case 'deleted': {
        const t = el('div', 'text italic');
        t.textContent = '🚫 ' + m.text;
        t.appendChild(el('span', 'spacer'));
        bubble.appendChild(t);
        bubble.appendChild(meta());
        break;
      }
      case 'omitted': {
        const t = el('div', 'text italic', m.text);
        t.appendChild(el('span', 'spacer'));
        bubble.appendChild(t);
        bubble.appendChild(meta());
        break;
      }
      default:
        renderMedia(m, bubble, meta, textNode);
    }
    row.appendChild(bubble);
    item.appendChild(row);
    return item;
  }

  function renderMedia(m, bubble, meta, textNode) {
    const present = hasFile(m.file);
    if (m.kind !== 'sticker') bubble.classList.add('media');
    const wrap = el('div');
    wrap.style.position = 'relative';
    let overlayOk = !m.text;

    if (!present) {
      wrap.appendChild(el('div', 'missing', `Missing file: ${m.file}`));
    } else if (m.kind === 'sticker') {
      const img = el('img', 'stick');
      img.loading = 'lazy';
      img.src = mediaUrl(m.file);
      img.alt = 'Sticker';
      wrap.appendChild(img);
      overlayOk = true;
    } else if (m.kind === 'image') {
      const img = el('img', 'thumb');
      img.loading = 'lazy';
      img.src = mediaUrl(m.file);
      img.alt = m.file;
      img.dataset.lightbox = m.idx;
      wrap.appendChild(img);
    } else if (m.kind === 'video' || m.kind === 'gif') {
      const v = el('video', 'vid' + (m.kind === 'gif' ? ' gifv' : ''));
      v.preload = 'metadata';
      v.src = mediaUrl(m.file) + '#t=0.1';
      if (m.kind === 'gif') { v.muted = true; v.loop = true; v.dataset.gif = '1'; }
      else v.controls = true;
      wrap.appendChild(v);
    } else if (m.kind === 'audio') {
      const a = el('div', 'audio');
      const au = el('audio');
      au.controls = true;
      au.preload = 'none';
      au.src = mediaUrl(m.file);
      a.appendChild(au);
      wrap.appendChild(a);
      overlayOk = false;
    } else {
      const d = el('div', 'doc');
      d.dataset.open = m.file;
      d.title = 'Open with default app';
      const ext = (m.file.split('.').pop() || '').slice(0, 4);
      d.appendChild(el('div', 'doc-ico', m.kind === 'contact' ? '👤' : ext));
      d.appendChild(el('div', 'doc-name', m.file.replace(/^\d+-/, '')));
      wrap.appendChild(d);
      overlayOk = false;
    }

    bubble.appendChild(wrap);
    if (m.text) {
      bubble.appendChild(textNode('caption', m.text));
      bubble.appendChild(meta());
    } else if (overlayOk && present) {
      wrap.appendChild(meta('overlay'));
    } else {
      bubble.appendChild(meta('block'));
    }
  }

  function buildRange(a, b) {
    const frag = document.createDocumentFragment();
    for (let i = a; i < b; i++) frag.appendChild(renderItem(i));
    return frag;
  }

  function renderWindow(a, b) {
    const n = chat.messages.length;
    winStart = Math.max(0, a);
    winEnd = Math.min(n, b);
    list.replaceChildren(buildRange(winStart, winEnd));
  }

  function loadOlder() {
    if (winStart === 0) return;
    const ns = Math.max(0, winStart - CHUNK);
    const before = scroller.scrollHeight;
    list.prepend(buildRange(ns, winStart));
    winStart = ns;
    scroller.scrollTop += scroller.scrollHeight - before;
    // trim the bottom (below the viewport, no scroll adjustment needed)
    while (winEnd - winStart > MAX_RENDERED) { list.lastElementChild.remove(); winEnd--; }
  }

  function loadNewer() {
    if (winEnd >= chat.messages.length) return;
    const ne = Math.min(chat.messages.length, winEnd + CHUNK);
    list.append(buildRange(winEnd, ne));
    winEnd = ne;
    const excess = winEnd - winStart - MAX_RENDERED;
    if (excess > 0) {
      const before = scroller.scrollHeight;
      for (let k = 0; k < excess; k++) list.firstElementChild.remove();
      winStart += excess;
      scroller.scrollTop -= before - scroller.scrollHeight;
    }
  }

  function rerenderKeepingPosition() {
    if (!chat) return;
    const anchor = topVisibleItem();
    const idx = anchor ? +anchor.dataset.idx : winEnd - 1;
    const offset = anchor ? anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top : 0;
    renderWindow(winStart, winEnd);
    const node = list.querySelector(`[data-idx="${idx}"]`);
    if (node) scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset;
  }

  function scrollToBottom() {
    const n = chat.messages.length;
    renderWindow(n - CHUNK * 2, n);
    scroller.scrollTop = scroller.scrollHeight;
    // images are fixed-size boxes so height is stable, but run again after layout just in case
    requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight));
  }

  function jumpTo(idx, flash = true) {
    renderWindow(idx - CHUNK / 2, idx + CHUNK / 2);
    const node = list.querySelector(`[data-idx="${idx}"]`);
    if (!node) return;
    node.scrollIntoView({ block: 'center' });
    if (flash) {
      node.classList.remove('flash');
      void node.offsetWidth;
      node.classList.add('flash');
    }
  }

  function topVisibleItem() {
    const r = scroller.getBoundingClientRect();
    const x = r.left + r.width / 2;
    for (const dy of [70, 90, 120, 160]) {
      const hit = document.elementFromPoint(x, r.top + dy);
      const item = hit && hit.closest && hit.closest('.item');
      if (item) return item;
    }
    // fall back to geometry
    for (const it of list.children) if (it.getBoundingClientRect().bottom > r.top + 60) return it;
    return null;
  }

  // ---------- scrolling ----------
  let ticking = false, floatTimer;
  scroller.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      if (!chat) return;
      if (scroller.scrollTop < EDGE) loadOlder();
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < EDGE) loadNewer();
      const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      $('#btn-bottom').hidden = winEnd >= chat.messages.length && distance < 400;
      const it = topVisibleItem();
      if (it) {
        const fd = $('#float-date');
        fd.textContent = fmtDay(chat.messages[+it.dataset.idx].ts);
        fd.classList.add('show');
        clearTimeout(floatTimer);
        floatTimer = setTimeout(() => fd.classList.remove('show'), 1200);
      }
    });
  });

  // ---------- opening chats ----------
  function chatNameFrom(res, parsed) {
    let name = res.folderName.replace(/^WhatsApp Chat\s*[-–]\s*/i, '').replace(/\.zip$/i, '').trim();
    if (parsed.groupName) return parsed.groupName;
    if (!name || name === '.' || /^(whatsapp|backup|export|chat)$/i.test(name)) {
      name = parsed.participants.map((p) => p.name).slice(0, 3).join(', ') || 'Chat';
    }
    return name;
  }

  async function openResult(res) {
    if (!res) return;
    if (res.error) { toast(res.error); return; }
    const t0 = performance.now();
    const parsed = BackchatParser.parse(res.text);
    if (!parsed.messages.length) { toast(`Couldn't find any messages in ${res.txt}.`); return; }

    const participants = parsed.participants.filter((p) => p.name !== parsed.groupName);
    chat = {
      id: res.id,
      dir: res.dir,
      name: chatNameFrom(res, parsed),
      messages: parsed.messages,
      participants,
      files: new Set(res.files),
      isGroup: participants.length > 2 || !!parsed.groupName,
    };
    chat.media = chat.messages.filter((m) => (m.kind === 'image' || m.kind === 'video' || m.kind === 'gif') && hasFile(m.file));

    me = localStorage.getItem('me:' + chat.dir);
    if (me == null || (me && !participants.some((p) => p.name === me))) me = participants[0] ? participants[0].name : '';

    // header
    avatar($('#chat-avatar'), chat.name);
    $('#chat-name').textContent = chat.name;
    $('#chat-sub').textContent = chat.isGroup
      ? participants.map((p) => p.name).join(', ')
      : `${chat.messages.length.toLocaleString()} messages`;
    const sel = $('#me-select');
    sel.replaceChildren();
    const none = el('option', null, '— nobody —');
    none.value = '';
    sel.appendChild(none);
    for (const p of participants) {
      const o = el('option', null, p.name);
      o.value = p.name;
      sel.appendChild(o);
    }
    sel.value = me;
    const dj = $('#date-jump');
    dj.min = isoDate(chat.messages[0].ts);
    dj.max = isoDate(chat.messages[chat.messages.length - 1].ts);
    dj.value = '';

    $('#welcome').hidden = true;
    $('#chat').hidden = false;
    searchTerm = '';
    $('#search-input').value = '';
    $('#search-results').replaceChildren();
    $('#search-meta').textContent = '';
    if (!$('#panel').hidden) showPanel(currentPanel);
    scrollToBottom();

    // remember in sidebar
    const last = [...chat.messages].reverse().find((m) => !m.system) || chat.messages[chat.messages.length - 1];
    recents = await api.updateRecent({
      dir: chat.dir,
      name: chat.name,
      preview: previewOf(last),
      lastTs: last.ts,
      count: chat.messages.length,
    });
    renderRecents();
    console.log(`Parsed ${chat.messages.length} messages in ${Math.round(performance.now() - t0)} ms`);
  }

  function previewOf(m) {
    if (!m) return '';
    const who = m.sender && chat.isGroup ? `${m.sender}: ` : '';
    const label = { image: '📷 Photo', video: '🎥 Video', gif: 'GIF', audio: '🎤 Audio', sticker: 'Sticker', document: '📄 Document', contact: '👤 Contact' }[m.kind];
    return who + (label ? (m.text ? `${label} · ${m.text}` : label) : m.text).split('\n')[0].slice(0, 140);
  }
  const isoDate = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  async function openPath(p) {
    try { await openResult(await api.loadChat(p)); } catch (e) { toast(String(e.message || e)); }
  }
  async function openDialog() {
    try { await openResult(await api.openDialog()); } catch (e) { toast(String(e.message || e)); }
  }

  // ---------- sidebar ----------
  function renderRecents() {
    const ul = $('#recents');
    const q = $('#recent-filter').value.trim().toLowerCase();
    ul.replaceChildren();
    const shown = recents.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.preview || '').toLowerCase().includes(q));
    $('#recents-empty').hidden = recents.length > 0;
    for (const r of shown) {
      const li = el('li');
      if (chat && r.dir === chat.dir) li.classList.add('active');
      li.title = r.dir;
      const av = el('div', 'avatar');
      avatar(av, r.name);
      const main = el('div', 'r-main');
      const top = el('div', 'r-top');
      top.appendChild(el('div', 'r-name', r.name));
      top.appendChild(el('div', 'r-date', r.lastTs ? fmtShort(r.lastTs) : ''));
      main.appendChild(top);
      main.appendChild(el('div', 'r-preview', r.preview || ''));
      const rm = el('button', 'icon-btn r-remove');
      rm.title = 'Remove from list (files are not touched)';
      rm.innerHTML = '<svg viewBox="0 0 24 24"><path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>';
      rm.addEventListener('click', async (e) => {
        e.stopPropagation();
        recents = await api.removeRecent(r.dir);
        renderRecents();
      });
      li.append(av, main, rm);
      li.addEventListener('click', () => openPath(r.dir));
      ul.appendChild(li);
    }
  }
  $('#recent-filter').addEventListener('input', renderRecents);

  // ---------- right panel ----------
  let currentPanel = 'search';
  function showPanel(which) {
    currentPanel = which;
    $('#panel').hidden = false;
    $('#panel-title').textContent = { search: 'Search messages', media: 'Media', info: 'Chat info' }[which];
    for (const p of ['search', 'media', 'info']) $('#panel-' + p).classList.toggle('on', p === which);
    $('#btn-search').classList.toggle('on', which === 'search');
    $('#btn-media').classList.toggle('on', which === 'media');
    $('#btn-info').classList.toggle('on', which === 'info');
    if (which === 'search') setTimeout(() => $('#search-input').focus(), 0);
    if (which === 'media') renderMediaGrid();
    if (which === 'info') renderInfo();
  }
  function togglePanel(which) {
    if (!chat) return;
    if (!$('#panel').hidden && currentPanel === which) closePanel();
    else showPanel(which);
  }
  function closePanel() {
    $('#panel').hidden = true;
    for (const b of ['#btn-search', '#btn-media', '#btn-info']) $(b).classList.remove('on');
    if (searchTerm) { searchTerm = ''; rerenderKeepingPosition(); }
  }
  $('#btn-search').addEventListener('click', () => togglePanel('search'));
  $('#btn-media').addEventListener('click', () => togglePanel('media'));
  $('#btn-info').addEventListener('click', () => togglePanel('info'));
  $('#panel-close').addEventListener('click', closePanel);

  // search
  let searchTimer;
  $('#search-input').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 200);
  });
  function runSearch() {
    const q = $('#search-input').value.trim();
    const ul = $('#search-results');
    ul.replaceChildren();
    searchTerm = q.length >= 2 ? q : '';
    if (!searchTerm) { $('#search-meta').textContent = ''; rerenderKeepingPosition(); return; }
    const ql = q.toLowerCase();
    const hits = [];
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const m = chat.messages[i];
      if (m.text.toLowerCase().includes(ql) || (m.file && m.file.toLowerCase().includes(ql))) hits.push(i);
    }
    const LIMIT = 500;
    $('#search-meta').textContent = hits.length
      ? `${hits.length.toLocaleString()} result${hits.length === 1 ? '' : 's'}${hits.length > LIMIT ? ` (showing newest ${LIMIT})` : ''}`
      : 'No messages found';
    for (const i of hits.slice(0, LIMIT)) {
      const m = chat.messages[i];
      const li = el('li');
      const top = el('div', 's-top');
      top.appendChild(el('span', null, m.system ? 'System' : m.sender));
      top.appendChild(el('span', null, `${fmtShort(m.ts)} ${fmtTime(m.ts)}`));
      const txt = el('div', 's-text');
      const s = m.text || m.file || '';
      const pos = s.toLowerCase().indexOf(ql);
      const snippet = (pos > 60 ? '…' + s.slice(pos - 50) : s).slice(0, 300);
      txt.innerHTML = highlightHtml(esc(snippet), q);
      li.append(top, txt);
      li.addEventListener('click', () => jumpTo(i));
      ul.appendChild(li);
    }
    rerenderKeepingPosition();
  }

  // media grid (lazy, paged)
  let mediaShown = 0;
  function renderMediaGrid(more) {
    const grid = $('#media-grid');
    if (!more) { grid.replaceChildren(); mediaShown = 0; }
    const old = grid.querySelector('.more');
    if (old) old.remove();
    if (!chat.media.length) { grid.appendChild(el('div', 'more muted', 'No photos or videos in this backup.')); return; }
    const items = [...chat.media].reverse();
    const next = items.slice(mediaShown, mediaShown + 150);
    for (const m of next) {
      const cell = el('div', 'cell');
      cell.title = `${m.sender} · ${fmtShort(m.ts)}`;
      if (m.kind === 'image') {
        const img = el('img');
        img.loading = 'lazy';
        img.src = mediaUrl(m.file);
        cell.appendChild(img);
      } else {
        const v = el('video');
        v.preload = 'metadata';
        v.muted = true;
        v.src = mediaUrl(m.file) + '#t=0.1';
        cell.appendChild(v);
        cell.appendChild(el('span', 'badge', m.kind === 'gif' ? 'GIF' : '▶ Video'));
      }
      cell.addEventListener('click', () => openLightbox(m.idx));
      grid.appendChild(cell);
    }
    mediaShown += next.length;
    if (mediaShown < items.length) {
      const b = el('button', 'more primary', `Load more (${items.length - mediaShown} left)`);
      b.addEventListener('click', () => renderMediaGrid(true));
      grid.appendChild(b);
    }
  }

  function renderInfo() {
    const p = $('#panel-info');
    p.replaceChildren();
    const msgs = chat.messages;
    const head = el('div');
    head.style.textAlign = 'center';
    const av = el('div', 'avatar');
    av.style.cssText = 'width:96px;height:96px;font-size:34px;margin:8px auto 10px';
    avatar(av, chat.name);
    head.append(av, el('div', null, chat.name));
    head.lastChild.style.fontSize = '20px';
    head.appendChild(el('div', 'muted small', chat.dir));
    p.appendChild(head);

    p.appendChild(el('h3', null, 'Overview'));
    const stat = (k, v) => {
      const d = el('div', 'info-stat');
      d.append(el('span', 'muted', k), el('span', null, v));
      p.appendChild(d);
    };
    const count = (k) => msgs.filter((m) => m.kind === k).length;
    stat('Messages', msgs.filter((m) => !m.system).length.toLocaleString());
    stat('First message', `${fmtShort(msgs[0].ts)} ${fmtTime(msgs[0].ts)}`);
    stat('Last message', `${fmtShort(msgs[msgs.length - 1].ts)} ${fmtTime(msgs[msgs.length - 1].ts)}`);
    stat('Photos', count('image').toLocaleString());
    stat('Videos', (count('video') + count('gif')).toLocaleString());
    stat('Stickers', count('sticker').toLocaleString());
    stat('Voice / audio', count('audio').toLocaleString());
    stat('Documents', (count('document') + count('contact')).toLocaleString());
    const missing = msgs.filter((m) => m.file && !hasFile(m.file)).length;
    if (missing) stat('Missing attachments', missing.toLocaleString());

    p.appendChild(el('h3', null, `${chat.participants.length} participant${chat.participants.length === 1 ? '' : 's'}`));
    const max = chat.participants[0] ? chat.participants[0].count : 1;
    for (const part of chat.participants) {
      const row = el('div', 'p-row');
      const a = el('div', 'avatar');
      avatar(a, part.name);
      const mid = el('div', 'p-name');
      mid.appendChild(el('div', null, part.name + (part.name === me ? ' (you)' : '')));
      const bar = el('div', 'p-bar');
      bar.style.width = Math.max(2, (part.count / max) * 100) + '%';
      bar.style.background = colorFor(part.name);
      mid.appendChild(bar);
      row.append(a, mid, el('span', 'muted small', part.count.toLocaleString()));
      p.appendChild(row);
    }
  }

  // ---------- lightbox ----------
  let lbPos = -1;
  function openLightbox(msgIdx) {
    lbPos = chat.media.findIndex((m) => m.idx === msgIdx);
    if (lbPos < 0) return;
    $('#lightbox').hidden = false;
    showLb();
  }
  function showLb() {
    const m = chat.media[lbPos];
    const stage = $('#lightbox .lb-stage');
    stage.replaceChildren();
    if (m.kind === 'image') {
      const img = el('img');
      img.src = mediaUrl(m.file);
      stage.appendChild(img);
    } else {
      const v = el('video');
      v.src = mediaUrl(m.file);
      v.controls = true;
      v.autoplay = true;
      if (m.kind === 'gif') { v.loop = true; v.muted = true; }
      stage.appendChild(v);
    }
    $('#lightbox .lb-caption').textContent =
      `${m.sender} · ${fmtDay(m.ts)} ${fmtTime(m.ts)}${m.text ? ' — ' + m.text : ''}   (${lbPos + 1}/${chat.media.length})`;
    $('#lightbox .lb-prev').style.visibility = lbPos > 0 ? 'visible' : 'hidden';
    $('#lightbox .lb-next').style.visibility = lbPos < chat.media.length - 1 ? 'visible' : 'hidden';
  }
  function closeLightbox() {
    $('#lightbox').hidden = true;
    $('#lightbox .lb-stage').replaceChildren();
  }
  const lbStep = (d) => {
    const n = lbPos + d;
    if (n >= 0 && n < chat.media.length) { lbPos = n; showLb(); }
  };
  $('#lightbox .lb-close').addEventListener('click', closeLightbox);
  $('#lightbox .lb-prev').addEventListener('click', () => lbStep(-1));
  $('#lightbox .lb-next').addEventListener('click', () => lbStep(1));
  $('#lightbox').addEventListener('click', (e) => { if (e.target.id === 'lightbox') closeLightbox(); });
  $('#lightbox .lb-caption').addEventListener('click', () => {
    const idx = chat.media[lbPos].idx;
    closeLightbox();
    jumpTo(idx);
  });
  $('#lightbox .lb-caption').title = 'Show in chat';

  // ---------- events ----------
  list.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-href]');
    if (a) { e.preventDefault(); api.openExternal(a.dataset.href); return; }
    const img = e.target.closest('[data-lightbox]');
    if (img) { openLightbox(+img.dataset.lightbox); return; }
    const doc = e.target.closest('[data-open]');
    if (doc) { api.openFile(chat.id, doc.dataset.open).then((err) => err && toast(err)); return; }
    const gif = e.target.closest('video[data-gif]');
    if (gif) { gif.paused ? gif.play() : gif.pause(); }
  });
  list.addEventListener('contextmenu', (e) => {
    const t = e.target.closest('[data-lightbox], [data-open], video');
    if (!t) return;
    const m = chat.messages[+t.closest('.item').dataset.idx];
    if (m && m.file) { e.preventDefault(); api.showFile(chat.id, m.file); }
  });

  $('#me-select').addEventListener('change', (e) => {
    me = e.target.value;
    localStorage.setItem('me:' + chat.dir, me);
    rerenderKeepingPosition();
    if (currentPanel === 'info' && !$('#panel').hidden) renderInfo();
  });
  $('#date-jump').addEventListener('change', (e) => {
    if (!e.target.value) return;
    const [y, mo, d] = e.target.value.split('-').map(Number);
    const t = new Date(y, mo - 1, d).getTime();
    let i = chat.messages.findIndex((m) => m.ts >= t);
    if (i < 0) i = chat.messages.length - 1;
    jumpTo(i);
  });
  $('#btn-bottom').addEventListener('click', scrollToBottom);
  $('#btn-open').addEventListener('click', openDialog);
  $('#btn-open-big').addEventListener('click', openDialog);

  document.addEventListener('keydown', (e) => {
    if (!$('#lightbox').hidden) {
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') lbStep(-1);
      if (e.key === 'ArrowRight') lbStep(1);
      return;
    }
    if (e.key === 'Escape' && !$('#panel').hidden) closePanel();
    if (!chat || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === 'End' || ((e.metaKey || e.ctrlKey) && e.key === 'ArrowDown')) { e.preventDefault(); scrollToBottom(); }
    if (e.key === 'Home' || ((e.metaKey || e.ctrlKey) && e.key === 'ArrowUp')) { e.preventDefault(); renderWindow(0, CHUNK * 2); scroller.scrollTop = 0; }
  });

  api.on('menu-open', openDialog);
  api.on('menu-find', () => chat && showPanel('search'));
  api.on('open-path', openPath);

  // drag & drop a folder (or _chat.txt) onto the window
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('#drop-hint').hidden = false; });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop-hint').hidden = true; } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('#drop-hint').hidden = true;
    const f = e.dataTransfer.files[0];
    if (f) openPath(api.pathForFile(f));
  });

  // ---------- boot ----------
  api.getRecents().then((r) => { recents = r || []; renderRecents(); });
})();
