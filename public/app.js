/**
 * Looks up an element by id. Returns `any` on purpose: the page uses many kinds of element
 * (inputs, buttons, panels), each checked where it is used.
 * @param {string} id
 * @returns {any}
 */
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1
    ? 'just now'
    : m < 60
      ? `${m}m ago`
      : m < 1440
        ? `${Math.round(m / 60)}h ago`
        : `${Math.round(m / 1440)}d ago`;
};
const jmd = (n) => `JMD ${Number(n).toLocaleString()}`;
const time12 = (t) => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const day = (d) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

const orb = $('orb');
const transcript = $('transcript');

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const canSpeak = 'speechSynthesis' in window;
let call = null; // { id, startedAt }
let state = 'ready'; // ready | listening | thinking | speaking | idle
let rec = null;
let timerId = null;
let misses = 0;
let tab = 'calls';
let owner = { calls: [], bookings: [], messages: [] };

if (!Recognition)
  $('support').textContent =
    'Your browser can’t listen, so type what you’d say instead. Voice works best in Chrome, Edge or Safari.';
if (!canSpeak) {
  $('speakToggle').checked = false;
  $('speakToggle').disabled = true;
}

function setState(s, label) {
  state = s;
  orb.className = `orb ${call ? 'live' : ''} ${s}`;
  $('orbIcon').textContent = !call
    ? '📞'
    : s === 'listening'
      ? '🎙️'
      : s === 'thinking'
        ? '⋯'
        : s === 'speaking'
          ? '🔊'
          : '🎤';
  $('orbLabel').textContent = label;
  $('callState').textContent = call ? 'On call' : 'Ready';
  $('callState').className = `pill ${call ? 'ok' : ''}`;
  const busy = s === 'thinking';
  $('micBtn').disabled = !call || !Recognition || busy;
  $('micBtn').classList.toggle('on', s === 'listening');
  $('sayInput').disabled = !call || busy;
  $('sendBtn').disabled = !call || busy;
  $('endBtn').disabled = !call;
  orb.setAttribute('aria-label', call ? (s === 'listening' ? 'Stop listening' : 'Talk') : 'Start call');
}

function add(who, text) {
  if (transcript.querySelector('.empty-state')) transcript.innerHTML = '';
  const div = document.createElement('div');
  div.className = `bubble ${who}`;
  div.innerHTML = `<span class="who">${who === 'agent' ? 'Ava' : 'You'}</span>${esc(text)}`;
  transcript.appendChild(div);
  transcript.scrollTop = transcript.scrollHeight;
}
function addEvent(e) {
  const div = document.createElement('div');
  div.className = `event ${e.type}`;
  div.textContent = `${e.type === 'booking' ? '✅' : '📝'} ${e.text}`;
  transcript.appendChild(div);
  transcript.scrollTop = transcript.scrollHeight;
}

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ---------- Speaking ----------
function pickVoice() {
  const voices = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
  return voices.find((v) => /female|samantha|zira|aria|jenny|libby|natural/i.test(v.name)) || voices[0];
}
function speak(text) {
  return new Promise((/** @type {(value?: unknown) => void} */ resolve) => {
    if (!canSpeak || !$('speakToggle').checked) return resolve();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = 1.02;
    u.onend = resolve;
    u.onerror = resolve;
    setState('speaking', 'Ava is speaking…');
    speechSynthesis.speak(u);
  });
}

// ---------- Listening ----------
function listen() {
  if (!call || !Recognition || state === 'thinking') return;
  try {
    rec?.abort();
  } catch {}
  rec = new Recognition();
  rec.lang = 'en-US';
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (const r of e.results) {
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    $('interim').textContent = interim || finalText;
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      $('support').textContent = 'Microphone access was blocked, so type what you’d say instead.';
    }
  };
  rec.onend = () => {
    $('interim').textContent = '';
    if (!call || state !== 'listening') return;
    const said = finalText.trim();
    if (said) {
      misses = 0;
      turn(said);
      return;
    }
    misses += 1;
    if (misses < 3) listen();
    else setState('idle', 'Tap the mic and talk');
  };
  setState('listening', 'Listening… go ahead');
  try {
    rec.start();
  } catch {
    setState('idle', 'Tap the mic and talk');
  }
}
function stopListening() {
  try {
    rec?.abort();
  } catch {}
  rec = null;
}

// ---------- Call flow ----------
async function startCall() {
  try {
    setState('thinking', 'Connecting…');
    call = { id: null, startedAt: Date.now() };
    const data = await post('/api/call/start', { caller: $('caller').value.trim() });
    call.id = data.callId;
    $('caller').disabled = true;
    transcript.innerHTML = '';
    timerId = setInterval(() => {
      const s = Math.round((Date.now() - call.startedAt) / 1000);
      $('timer').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }, 1000);
    add('agent', data.greeting);
    await speak(data.greeting);
    afterReply();
  } catch (e) {
    call = null;
    setState('ready', 'Tap to call');
    add('agent', `⚠️ ${e.message}`);
  }
}

function afterReply() {
  if (!call) return;
  if (Recognition) listen();
  else {
    setState('idle', 'Type your reply below');
    $('sayInput').focus();
  }
}

async function turn(text) {
  if (!call?.id || !text.trim()) return;
  stopListening();
  add('caller', text);
  setState('thinking', 'Ava is thinking…');
  try {
    const out = await post('/api/call/turn', { callId: call.id, text });
    (out.events || []).forEach(addEvent);
    add('agent', out.reply);
    if (out.events?.length) loadOwner();
    await speak(out.reply);
    if (out.ended) return endCall();
    afterReply();
  } catch (e) {
    add('agent', `⚠️ ${e.message}`);
    if (/ended/.test(e.message)) return endCall(true);
    setState('idle', 'Tap the mic and talk');
  }
}

async function endCall(silent) {
  if (!call) return;
  const id = call.id;
  stopListening();
  if (canSpeak) speechSynthesis.cancel();
  clearInterval(timerId);
  call = null;
  $('caller').disabled = false;
  setState('thinking', 'Writing call notes…');
  try {
    if (id && !silent) await post('/api/call/end', { callId: id });
  } catch {}
  const div = document.createElement('div');
  div.className = 'event';
  div.textContent = '📴 Call ended. Notes are in the front desk log.';
  transcript.appendChild(div);
  transcript.scrollTop = transcript.scrollHeight;
  setState('ready', 'Tap to call again');
  $('timer').textContent = '';
  loadOwner();
}

orb.addEventListener('click', () => {
  if (!call) return startCall();
  if (state === 'speaking') {
    speechSynthesis.cancel();
    return;
  }
  if (state === 'listening') {
    stopListening();
    setState('idle', 'Tap the mic and talk');
    return;
  }
  if (state === 'idle') listen();
});
$('micBtn').addEventListener('click', () =>
  state === 'listening' ? (stopListening(), setState('idle', 'Tap the mic and talk')) : listen(),
);
$('endBtn').addEventListener('click', () => endCall());
$('sayForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('sayInput').value.trim();
  if (!text || state === 'thinking') return;
  $('sayInput').value = '';
  turn(text);
});
$('speakToggle').addEventListener('change', () => {
  if (!$('speakToggle').checked && canSpeak) speechSynthesis.cancel();
});
window.addEventListener('pagehide', () => {
  if (call?.id)
    navigator.sendBeacon(
      '/api/call/end',
      new Blob([JSON.stringify({ callId: call.id })], { type: 'application/json' }),
    );
});

// ---------- Front desk (owner view) ----------
const OUTCOME = {
  booked: ['ok', 'Booked'],
  message_taken: ['warn', 'Message'],
  answered: ['info', 'Answered'],
  no_action: ['', 'No action'],
  hung_up: ['', 'Hung up'],
  no_answer: ['', 'No answer'],
};
const duration = (s) => {
  s = Math.max(0, Math.round(Number(s) || 0));
  return s < 60 ? `${s} sec` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min`;
};
function renderOwner() {
  const n = owner.counts || {};
  $('nCalls').textContent = (n.calls ?? owner.calls.length) || '';
  $('nBookings').textContent = (n.bookings ?? owner.bookings.length) || '';
  $('nMessages').textContent = (n.messages ?? owner.messages.length) || '';
  const empty = (icon, t, s) =>
    `<div class="empty-state"><div class="icon">${icon}</div><strong>${t}</strong><span>${s}</span></div>`;
  let html = '';
  if (tab === 'calls') {
    html =
      owner.calls
        .map((c) => {
          const [tone, label] = OUTCOME[c.outcome] || ['', c.outcome];
          return `<div class="row-item">
        <div class="top"><strong>${esc(c.caller_name || c.caller)}</strong><span class="pill ${tone}">${esc(label)}</span></div>
        <div>${esc(c.summary)}</div>
        ${c.follow_up ? `<div class="muted small">Next: ${esc(c.follow_up)}</div>` : ''}
        <div class="muted small">${c.via === 'phone' ? '☎️ Phone' : '🌐 Browser'} · ${duration(c.seconds)} · ${ago(c.endedAt)}</div>
        <details><summary>Transcript</summary><div class="lines">${(c.transcript || []).map((t) => `<div><strong>${t.who === 'agent' ? 'Ava' : 'Caller'}:</strong> ${esc(t.text)}</div>`).join('')}</div></details>
      </div>`;
        })
        .join('') || empty('☎️', 'No calls yet', 'Finished calls show up here with notes.');
  } else if (tab === 'bookings') {
    html =
      owner.bookings
        .map(
          (b) => `<div class="row-item">
      <div class="top"><strong>${esc(b.customer)}</strong><span class="pill info">${esc(b.id)}</span></div>
      <div>${esc(b.service)} · ${day(b.date)} ${time12(b.time)} with ${esc(b.staff)}</div>
      <div class="muted small">${jmd(b.price)} · ${esc(b.phone)}${b.notes ? ` · ${esc(b.notes)}` : ''}</div></div>`,
        )
        .join('') || empty('📅', 'No bookings yet', 'Book something by voice and it lands here.');
  } else {
    html =
      owner.messages
        .map(
          (m) => `<div class="row-item">
      <div class="top"><strong>${esc(m.name || m.phone)}</strong><span class="pill ${m.urgency === 'high' ? 'bad' : m.urgency === 'low' ? '' : 'warn'}">${esc(m.urgency)}</span></div>
      <div>${esc(m.reason)}</div><div class="muted small">Call back ${esc(m.phone)} · ${ago(m.createdAt)}</div></div>`,
        )
        .join('') || empty('📝', 'No messages', 'Ask for a couples massage or a person to leave one.');
  }
  $('ownerBody').innerHTML = html;
}
async function loadOwner() {
  try {
    // If the owner set ADMIN_KEY, the panel asks for the key once and sends it in a header
    // (public/owner-key.js keeps it for this tab only).
    const res = await fetch('/api/owner', { headers: ownerKey.headers() });
    if (res.status === 401) {
      ownerKey.showForm($('ownerBody'), Boolean(ownerKey.get()), loadOwner);
      return;
    }
    owner = await res.json();
    renderOwner();
  } catch {}
}
document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('.tab'));
  if (!b) return;
  tab = b.dataset.tab;
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t === b);
    t.setAttribute('aria-selected', String(t === b));
  });
  renderOwner();
});

(async () => {
  setState('ready', 'Tap to call');
  try {
    const biz = await (await fetch('/api/business')).json();
    $('bizName').textContent = biz.name;
    if (biz.phoneLine) $('lineNote').textContent = 'A real phone number is connected to this agent through Twilio too.';
  } catch {}
  loadOwner();
  if (canSpeak) speechSynthesis.getVoices();
})();
