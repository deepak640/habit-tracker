const $ = (id) => document.getElementById(id);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
// [strong, pastel] per habit
const COLORS = [
  ['#4c6ef5', '#dfe7ff'],
  ['#16a37a', '#d8f3e8'],
  ['#e8820c', '#ffe9d2'],
  ['#a24bc7', '#f3e0ff'],
  ['#1a8fb8', '#d9f1fb'],
  ['#e0486b', '#ffdfe5'],
  ['#7a9a1a', '#eaf3cc'],
];
const TICK = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const HISTORY_WEEKS = 8;

let weekStart = mondayOf(new Date());
let selected = iso(new Date());
const TABS = ['dashboard', 'control', 'diet', 'gym', 'overall'];
let tab = 'dashboard';
let view = 'weekly';
let habits = [];
let done = new Set(); // "habitId|YYYY-MM-DD"

function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

function iso(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

const weekDates = (start = weekStart) => DAYS.map((_, i) => addDays(start, i));

// In the Android app the page is served from the device, so the API lives on another host.
// 10.0.2.2 is the emulator's alias for the dev machine; on a real phone set the Mac's LAN IP.
const isNative = !!window.Capacitor?.isNativePlatform?.();
// Priority: URL set in the app's Server button, then config.js, then the emulator/dev default.
const apiBase = () =>
  localStorage.getItem('apiBase') || window.APP_CONFIG?.apiUrl || (isNative ? 'http://10.0.2.2:3000' : '');

async function api(url, opts = {}) {
  const res = await fetch(apiBase() + url, {
    headers: { 'Content-Type': 'application/json', ...(localStorage.getItem('appKey') ? { 'x-app-key': localStorage.getItem('appKey') } : {}) },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) throw Object.assign(new Error(`${res.status} ${url}`), { status: res.status });
  return res.status === 204 ? null : res.json();
}

async function load() {
  const dates = weekDates().map(iso);
  if (!dates.includes(selected)) {
    const t = iso(new Date());
    selected = dates.includes(t) ? t : dates[0];
  }
  // Pull enough history for the overall charts (8 weeks ending at the selected week).
  const from = iso(addDays(weekStart, -7 * (HISTORY_WEEKS - 1)));
  let h, logs;
  try {
    [h, logs] = await Promise.all([api('/api/habits'), api(`/api/logs?from=${from}&to=${dates[6]}`)]);
  } catch (e) {
    console.error(e);
    showError("Can't reach the server.");
    return;
  }
  showError(null);
  habits = h;
  done = new Set(logs.map((l) => `${l.habit}|${l.date}`));
  await loadGym(from, dates[6]);
  render();
}

function showError(msg) {
  const n = $('notice');
  n.hidden = !msg;
  n.textContent = msg || '';
  if (msg && isNative) {
    const b = el('button');
    b.textContent = `Server: ${apiBase()} — tap to change`;
    b.onclick = changeServer;
    n.append(b);
  }
}

function changeServer() {
  const v = prompt('Server URL', apiBase());
  if (v) {
    localStorage.setItem('apiBase', v.trim().replace(/\/+$/, ''));
    load();
  }
}

const el = (tag, cls) => Object.assign(document.createElement(tag), cls ? { className: cls } : {});
const color = (i) => COLORS[i % COLORS.length];
const isDone = (h, date) => done.has(`${h._id}|${date}`);
const dayPct = (date) =>
  habits.length ? Math.round((habits.filter((h) => isDone(h, date)).length / habits.length) * 100) : 0;
const countIn = (h, dates) => dates.filter((d) => isDone(h, d)).length;
const fmt = (d, o) => d.toLocaleDateString(undefined, o);
const short = (d) => fmt(d, { month: 'short', day: 'numeric' });

// Percent of a full 7-day week, so a fresh week starts at 0 and fills as you go.
function weekPct(start) {
  const dates = weekDates(start).map(iso);
  const total = habits.reduce((n, h) => n + countIn(h, dates), 0);
  return habits.length ? Math.round((total / (habits.length * 7)) * 100) : 0;
}

function render() {
  const dates = weekDates();
  const todayIso = iso(new Date());

  for (const t of TABS) $('tab-' + t).hidden = t !== tab;
  document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  positionGlide();
  $('today').textContent = tab === 'overall' ? (view === 'daily' ? fmt(new Date(selected + 'T00:00'), { weekday: 'short', month: 'short', day: 'numeric' }) : rangeText(dates)) : 'Today';
  if (tab !== 'diet' && rec.state !== 'idle') recDiscard();
  document.querySelector('.top').hidden = tab === 'diet'; // the Diet screen has its own header
  $('weeknav').hidden = tab === 'control' || tab === 'diet' || tab === 'gym' || (tab === 'dashboard' && pulse.on);
  $('title').className = tab === 'dashboard' ? 'date' : '';
  $('title').textContent =
    tab === 'control' ? 'Control' : tab === 'diet' ? 'Diet' : tab === 'gym' ? 'Gym' : tab === 'overall' ? 'Progress' : selected === todayIso ? 'Today, ' + fmt(new Date(), { weekday: 'short', month: 'short', day: 'numeric' }) : fmt(new Date(selected + 'T00:00'), { weekday: 'long', month: 'short', day: 'numeric' });

  if (tab === 'dashboard') {
    renderPulse(dates, todayIso);
  } else if (tab === 'control') {
    renderControl();
  } else if (tab === 'gym') {
    renderGym();
  } else if (tab === 'diet') {
    loadDiet();
  } else {
    renderOverall(dates, todayIso);
  }
}

/* ---------- Today: Daily Pulse ---------- */

// Flow state lives only in memory; the only data written is the done-or-not-done check-in.
const pulse = { on: false, i: 0, dir: 0 };
const NICE = 'Nicely done. Every check-in counts.';
const GENTLE = 'No pressure. Tomorrow is another chance.';

function setRing(node, pct) {
  node.querySelector('.fg').style.strokeDashoffset = 100 - pct;
  node.setAttribute('aria-label', `Consistency ${pct}%`);
}

const heatLevel = (pct) => (pct >= 100 ? 4 : pct >= 67 ? 3 : pct >= 34 ? 2 : pct > 0 ? 1 : 0);

function renderPulse(dates, todayIso) {
  if (!habits.length) pulse.on = false;
  pulse.i = Math.min(pulse.i, Math.max(0, habits.length - 1));
  $('pulseHome').hidden = pulse.on;
  $('pulseFlow').hidden = !pulse.on;
  if (pulse.on) renderFlow();
  else renderPulseHome(dates, todayIso);
}

function renderPulseHome(dates, todayIso) {
  const n = habits.filter((h) => isDone(h, selected)).length;
  const pct = dayPct(selected);
  const isToday = selected === todayIso;
  const dayName = fmt(new Date(selected + 'T00:00'), { weekday: 'long' });

  $('pulseSub').textContent = isToday
    ? 'A quick check-in on your habits and how today went.'
    : selected > todayIso
      ? 'This day has not started yet.'
      : `A look back at ${dayName}. Past days are read-only.`;
  $('ringPct').textContent = pct;
  $('ringLabel').textContent = isToday ? "Today's consistency" : `${dayName}'s consistency`;
  setRing($('ring'), pct);
  $('pulseChip').textContent = habits.length ? `${n} of ${habits.length} habits` : 'No habits yet';

  // Weekly heatmap: one cell per day, shade shows how many habits were done.
  const dateStrs = dates.map(iso);
  const active = dateStrs.filter((d) => d <= todayIso && habits.some((h) => isDone(h, d))).length;
  $('weekCount').textContent = `${active} of 7 days`;
  const heat = $('heat');
  heat.innerHTML = '';
  dates.forEach((d, i) => {
    const date = dateStrs[i];
    const future = date > todayIso;
    const p = future ? 0 : dayPct(date);
    const b = el('button', ['cell', date === selected && 'sel', date === todayIso && 'today', future && 'future'].filter(Boolean).join(' '));
    b.dataset.l = future ? 0 : heatLevel(p);
    b.setAttribute('aria-label', `${DAYS[i]} ${d.getDate()}, ${future ? 'not yet' : p + '%'}`);
    b.setAttribute('aria-pressed', date === selected);
    b.innerHTML = `<small>${DAYS[i]}</small><i></i><b>${d.getDate()}</b>`;
    b.onclick = () => {
      selected = date;
      render();
    };
    heat.append(b);
  });

  $('ringNote').textContent = !habits.length ? '' : n === habits.length ? 'All done. Nice work.' : isToday ? `${habits.length - n} left today` : '';

  renderInsights(todayIso);

  const cta = $('pulseStart');
  $('pulseEmpty').hidden = habits.length > 0;
  cta.hidden = !habits.length || selected > todayIso;
  cta.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg><span></span>';
  cta.querySelector('span').textContent = !isToday ? `Review ${dayName}` : n === 0 ? "Start Today's Pulse" : n === habits.length ? "Review Today's Pulse" : "Continue Today's Pulse";
  cta.onclick = () => {
    const first = habits.findIndex((h) => !isDone(h, selected));
    pulse.i = isToday && first > 0 ? first : 0;
    pulse.on = true;
    pulse.dir = 1;
    render();
  };
}

// Extra home content, all derived from existing done-or-not-done data.
function renderInsights(todayIso) {
  $('tiles').hidden = $('insight').hidden = !habits.length;
  if (!habits.length) return;
  // Streak of days with every habit done; today only counts once it is complete.
  let streak = 0;
  let d = new Date(todayIso + 'T00:00');
  if (dayPct(todayIso) < 100) d = addDays(d, -1);
  while (dayPct(iso(d)) === 100 && streak < 400) {
    streak++;
    d = addDays(d, -1);
  }
  $('tStreak').textContent = `${streak} day${streak === 1 ? '' : 's'}`;
  $('tWeek').textContent = weekPct(weekStart) + '%';

  const dates = weekDates().map(iso);
  const ranked = habits.map((h, i) => ({ h, i, n: countIn(h, dates) })).sort((a, b) => b.n - a.n);
  const rows = [];
  const yIso = iso(addDays(new Date(todayIso + 'T00:00'), -1));
  const yDone = habits.filter((h) => isDone(h, yIso)).length;
  rows.push(['Yesterday', `${dayPct(yIso)}%`, `${yDone} of ${habits.length} habits done`, null]);
  if (habits.length > 1 && ranked[0].n > 0) {
    rows.push(['Strongest this week', ranked[0].h.name, `${ranked[0].n}/7 days`, ranked[0].i]);
    const low = ranked[ranked.length - 1];
    if (low.n < ranked[0].n) rows.push(['Needs a nudge', low.h.name, `${low.n}/7 days`, low.i]);
  }
  const box = $('insight');
  box.innerHTML = '';
  rows.forEach(([label, main, sub, ci]) => {
    const r = el('div', 'irow');
    if (ci !== null) r.style.setProperty('--c', color(ci)[0]);
    r.innerHTML = '<span class="idot"></span><span class="itext"><small></small><b></b></span><span class="isub"></span>';
    r.querySelector('small').textContent = label;
    r.querySelector('b').textContent = main;
    r.querySelector('.isub').textContent = sub;
    box.append(r);
  });
}

function renderFlow() {
  const todayIso = iso(new Date());
  const locked = selected !== todayIso; // only today can be changed
  const h = habits[pulse.i];
  const on = isDone(h, selected);
  const dates = weekDates().map(iso);
  const total = habits.length;

  $('flowCount').textContent = `${pulse.i + 1} of ${total}`;
  $('flowBar').style.width = ((pulse.i + 1) / total) * 100 + '%';

  const card = $('habitCard');
  card.style.setProperty('--c', color(pulse.i)[0]);
  card.style.setProperty('--cp', color(pulse.i)[1]);
  card.innerHTML = `
    <span class="hicon" aria-hidden="true"></span>
    <h2></h2>
    <p class="sub">${locked ? 'How was it that day?' : 'How was it today?'}</p>
    <div class="opts" role="group" aria-label="Check-in">
      <button type="button" class="opt yes${on ? ' sel' : ''}" aria-pressed="${on}"${locked ? ' disabled' : ''}>
        <span class="oi"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
        <span><b>Done</b><small>Checked in</small></span>
      </button>
      <button type="button" class="opt no${on ? '' : ' sel'}" aria-pressed="${!on}"${locked ? ' disabled' : ''}>
        <span class="oi"><svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg></span>
        <span><b>Not yet</b><small>Not checked in</small></span>
      </button>
    </div>
    <p class="note"></p>
    <div class="week-dots"><span class="dots">${dates.map((d) => `<i class="${[isDone(h, d) && 'on', d === selected && 'sel'].filter(Boolean).join(' ')}"></i>`).join('')}</span><small>${countIn(h, dates)}/7 this week</small></div>`;
  card.querySelector('h2').textContent = h.name;
  card.querySelector('.hicon').textContent = (h.name.trim()[0] || '?').toUpperCase();
  card.querySelector('.note').textContent = locked ? 'Only today can be changed.' : on ? NICE : GENTLE;
  if (!locked) {
    card.querySelector('.yes').onclick = () => !on && toggle(h._id, selected, true);
    card.querySelector('.no').onclick = () => on && toggle(h._id, selected, false);
  }
  if (pulse.dir) {
    card.classList.remove('slide-l', 'slide-r');
    void card.offsetWidth;
    card.classList.add(pulse.dir > 0 ? 'slide-r' : 'slide-l');
    pulse.dir = 0;
  }

  const last = pulse.i === total - 1;
  $('flowPrev').disabled = pulse.i === 0;
  $('flowNext').innerHTML = last ? '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span>Finish Check-in</span>' : '<span>Next</span><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';
}

$('flowPrev').onclick = () => {
  if (pulse.i > 0) {
    pulse.i--;
    pulse.dir = -1;
    render();
  }
};
$('flowNext').onclick = () => {
  if (pulse.i < habits.length - 1) {
    pulse.i++;
    pulse.dir = 1;
  } else pulse.on = false;
  render();
};
$('flowExit').onclick = () => {
  pulse.on = false;
  render();
};

async function toggle(habit, date, checked) {
  if (date !== iso(new Date())) return; // past and future days are locked
  const key = `${habit}|${date}`;
  checked ? done.add(key) : done.delete(key);
  render();
  try {
    await api('/api/logs', { method: 'PUT', body: { habit, date, done: checked } });
  } catch (e) {
    console.error(e);
    load(); // resync with the server if the save failed
  }
}

/* ---------- Control ---------- */

function renderControl() {
  const box = $('manage');
  box.innerHTML = '';
  if (!habits.length) box.append(Object.assign(el('div', 'empty'), { textContent: 'No habits yet. Add your first one above.' }));
  habits.forEach((h, i) => {
    const row = el('div', 'crow');
    row.style.setProperty('--c', color(i)[0]);
    row.innerHTML = '<span class="sw"></span><span class="name"></span><button class="rm">Remove</button>';
    row.querySelector('.name').textContent = h.name;
    row.querySelector('.rm').onclick = () => removeHabit(h, row);
    box.append(row);
  });
}

async function removeHabit(h, row) {
  if (!confirm(`Remove "${h.name}" and its history?`)) return;
  row.style.height = row.offsetHeight + 'px';
  void row.offsetHeight; // commit the explicit height so it can transition to 0
  row.classList.add('leaving');
  try {
    await Promise.all([api(`/api/habits/${h._id}`, { method: 'DELETE' }), new Promise((r) => setTimeout(r, 280))]);
  } catch (e) {
    console.error(e);
    row.classList.remove('leaving');
    row.style.height = '';
    showError("Couldn't remove the habit — server not reachable.");
    return;
  }
  load();
}

$('add').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('name').value.trim();
  if (!name) return;
  try {
    await api('/api/habits', { method: 'POST', body: { name } });
  } catch (err) {
    console.error(err);
    showError("Couldn't add the habit — server not reachable.");
    return;
  }
  $('name').value = '';
  await load();
  $('manage').lastElementChild?.classList.add('enter');
};

/* ---------- Diet coach ---------- */

const diet = { msgs: [], profile: {}, loaded: false, busy: false, atBottom: true };
const GREETING = "Hi! I'm your Diet Assistant. Tell me what you ate in English, Hindi or Hinglish, ask for meal ideas, or get nutrition advice. Calories and macros are always estimates.";
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const timeOf = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const COPY_ICON = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>';
const RETRY_ICON = '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5"/></svg>';
const kcalOf = (n) => Math.round(n);

// Small safe markdown: paragraphs, bold, italic, code, bullet and numbered lists. Everything is escaped first.
function md(src) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  const out = [];
  let list = null;
  const close = () => (list && out.push(`</${list}>`), (list = null));
  for (const line of String(src).split('\n')) {
    const ul = line.match(/^\s*[-*•]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (ul || ol) {
      const t = ul ? 'ul' : 'ol';
      if (list !== t) (close(), out.push(`<${t}>`), (list = t));
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
    } else {
      close();
      const h = line.match(/^#{1,4}\s+(.*)/);
      if (h) out.push(`<p><b>${inline(h[1])}</b></p>`);
      else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
  }
  close();
  return out.join('');
}

const scaleItems = (items, s) =>
  items.map((i) => ({ ...i, quantity: s === 1 ? i.quantity : `${i.quantity || '1 serving'} ×${s}`, kcal: Math.round(i.kcal * s * 10) / 10, protein: Math.round(i.protein * s * 10) / 10, carbs: Math.round(i.carbs * s * 10) / 10, fat: Math.round(i.fat * s * 10) / 10 }));
const sumItems = (items) => items.reduce((t, i) => ({ kcal: t.kcal + i.kcal, protein: t.protein + i.protein, carbs: t.carbs + i.carbs, fat: t.fat + i.fat }), { kcal: 0, protein: 0, carbs: 0, fat: 0 });

function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => {});
  const t = el('textarea');
  t.value = text;
  document.body.append(t);
  t.select();
  document.execCommand('copy');
  t.remove();
}

function dietError(e) {
  if (e.status === 401) return { text: 'This needs the access key. Enter it in the Control tab, under Access key.', key: true };
  if (e.status === 429) return { text: 'Too many requests, or the AI quota is used up. Wait a minute and try again.' };
  if (e.status === 503) return { text: 'The coach is not set up on the server yet (GEMINI_API_KEY is missing).' };
  if (e.status === 502) return { text: "The coach couldn't answer right now. Try again in a moment." };
  return { text: "Couldn't reach the server. Check your connection and try again." };
}

function chatNearBottom() {
  const c = $('chat');
  return c.scrollHeight - c.scrollTop - c.clientHeight < 80;
}
function scrollChat(force) {
  const c = $('chat');
  if (force || diet.atBottom) c.scrollTop = c.scrollHeight;
  else $('dietJump').hidden = false;
}
$('chat').addEventListener('scroll', () => {
  diet.atBottom = chatNearBottom();
  if (diet.atBottom) $('dietJump').hidden = true;
});
$('dietJump').onclick = () => {
  diet.atBottom = true;
  scrollChat(true);
  $('dietJump').hidden = true;
};

/* Nutrition card: estimate with portion control and an explicit Confirm & Log. */
function cardEl(m) {
  const wrap = el('div', 'ncard');
  const draw = () => {
    const s = m.scale || 1;
    const items = scaleItems(m.card.items, s);
    const t = sumItems(items);
    wrap.innerHTML = `<div class="ncard-top"><b></b><span class="est"></span></div><div class="nitems"></div>
      <div class="macros"><div><b>≈ ${kcalOf(t.kcal)}</b><small>kcal</small></div><div><b>≈ ${kcalOf(t.protein)} g</b><small>Protein</small></div><div><b>≈ ${kcalOf(t.carbs)} g</b><small>Carbs</small></div><div><b>≈ ${kcalOf(t.fat)} g</b><small>Fat</small></div></div>`;
    wrap.querySelector('b').textContent = m.card.name;
    wrap.querySelector('.est').textContent = m.card.source === 'photo' ? 'Photo estimate' : m.card.source === 'voice' ? 'Voice estimate' : 'Estimate';
    const list = wrap.querySelector('.nitems');
    items.forEach((i) => {
      const r = el('div');
      r.innerHTML = '<span></span><span></span>';
      r.children[0].textContent = `${i.name}${i.quantity ? ' · ' + i.quantity : ''}`;
      r.children[1].textContent = `${kcalOf(i.kcal)} kcal`;
      list.append(r);
    });
    if (m.logged) {
      const l = el('div', 'logged');
      l.innerHTML = '<span>✓ Logged to your day</span><button type="button">Remove</button>';
      l.querySelector('button').onclick = async () => {
        try {
          await api(`/api/meals/${m.logged._id}`, { method: 'DELETE' });
          m.logged = null;
          draw();
        } catch (e) {
          console.error(e);
          showError("Couldn't remove the meal.");
        }
      };
      wrap.append(l);
    } else {
      const p = el('div', 'portion');
      p.innerHTML = `<span>Edit portion</span><span class="pm"><button type="button" aria-label="Smaller portion">−</button><b>×${s}</b><button type="button" aria-label="Bigger portion">+</button></span>`;
      const [minus, plus] = p.querySelectorAll('button');
      minus.disabled = s <= 0.25;
      plus.disabled = s >= 3;
      minus.onclick = () => ((m.scale = Math.round((s - 0.25) * 100) / 100), draw());
      plus.onclick = () => ((m.scale = Math.round((s + 0.25) * 100) / 100), draw());
      const log = el('button', 'btn primary');
      log.type = 'button';
      log.innerHTML = `${TICK}<span>Confirm &amp; Log Meal</span>`;
      log.onclick = async () => {
        log.disabled = true;
        try {
          m.logged = await api('/api/meals', { method: 'POST', body: { date: iso(new Date()), name: m.card.name, items, messageId: m._id, source: m.card.source || 'text' } });
          draw();
          await progressCard(iso(new Date()));
        } catch (e) {
          console.error(e);
          log.disabled = false;
          showError(e.status === 403 ? 'Only today can be logged.' : e.status === 401 ? 'Access key needed (Control tab).' : "Couldn't log the meal.");
        }
      };
      wrap.append(p, log, Object.assign(el('p', 'note'), { textContent: 'Values are estimates. Nothing is saved until you confirm.' }));
    }
  };
  draw();
  return wrap;
}

/* Targets-vs-actual rows, shared by the chat progress card and the summary sheet. */
function progressRows(totals) {
  const p = diet.profile || {};
  const rows = [
    ['Calories', totals.kcal, p.kcalTarget, 'kcal'],
    ['Protein', totals.protein, p.proteinTarget, 'g'],
    ['Carbs', totals.carbs, null, 'g'],
    ['Fat', totals.fat, null, 'g'],
  ];
  const box = el('div');
  box.style.display = 'grid';
  box.style.gap = '10px';
  rows.forEach(([label, v, target, unit]) => {
    const r = el('div', 'prog' + (target && v > target ? ' over' : ''));
    const val = Math.round(v);
    r.innerHTML = `<div class="pl"><span>${label}</span><span>${val}${target ? ` / ${target}` : ''} ${unit}${target ? ` · ${Math.max(0, Math.round(target - v))} left` : ''}</span></div>${target ? `<div class="pb"><i style="width:${Math.min(100, (v / target) * 100)}%"></i></div>` : ''}`;
    box.append(r);
  });
  if (!p.kcalTarget && !p.proteinTarget) box.append(Object.assign(el('p', 'hint'), { textContent: 'No targets set yet. Use Update your goal to add them.' }));
  return box;
}

// Progress card appended to the chat after a meal is logged (not saved in history).
async function progressCard(date) {
  try {
    const { totals, meals } = await api(`/api/meals?date=${date}`);
    const card = el('div', 'pcard');
    card.innerHTML = `<h4>Today so far · ${meals.length} meal${meals.length === 1 ? '' : 's'}</h4>`;
    card.append(progressRows(totals));
    const row = el('div', 'm ai');
    row.innerHTML = '<span class="av"></span><div class="col"></div>';
    row.querySelector('.col').append(card);
    const chat = $('chat');
    chat.querySelector('.pcard-live')?.remove();
    row.classList.add('pcard-live');
    chat.append(row);
    scrollChat(true);
  } catch (e) {
    console.error(e);
  }
}

/* Chat rendering */
function msgEl(m, lastAi) {
  const row = el('div', 'm ' + (m.role === 'user' ? 'me' : m.role === 'error' ? 'ai err' : 'ai'));
  if (m.role !== 'user') row.append(el('span', 'av'));
  const col = el('div', 'col');
  const bubble = el('div', 'bubble');
  if (m.role === 'user') {
    if (m.kind === 'voice') bubble.insertAdjacentHTML('beforeend', '<span class="vtag"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>Voice</span><br>');
    if (m.thumb) bubble.insertAdjacentHTML('beforeend', `<img class="thumb" alt="Meal photo" src="${m.thumb}">`);
    else if (m.kind === 'photo') bubble.insertAdjacentHTML('beforeend', '<span class="vtag">📷 Photo</span><br>');
    if (!(m.kind === 'photo' && (!m.text || m.text === 'Photo of my meal'))) bubble.append(document.createTextNode(m.text));
  } else bubble.innerHTML = md(m.text);
  col.append(bubble);
  if (m.role === 'error') {
    if (m.retryText) {
      const b = el('button', 'errbtn');
      b.textContent = 'Try again';
      b.onclick = () => retrySend(m);
      bubble.append(b);
    }
    if (m.needKey) {
      const b = el('button', 'errbtn');
      b.textContent = 'Enter access key';
      b.onclick = setAppKey;
      bubble.append(b);
    }
  }
  if (m.card) col.append(cardEl(m));
  if (m.createdAt && m.role !== 'error') {
    const meta = el('div', 'meta');
    meta.innerHTML = `<span>${timeOf(m.createdAt)}</span>`;
    if (m.role === 'model' && m._id && !m.local) {
      const copy = el('button');
      copy.type = 'button';
      copy.innerHTML = COPY_ICON + 'Copy';
      copy.onclick = () => (copyText(m.text), (copy.lastChild.textContent = 'Copied'), setTimeout(() => (copy.lastChild.textContent = 'Copy'), 1200));
      meta.append(copy);
      const prevUser = [...diet.msgs].slice(0, diet.msgs.indexOf(m)).reverse().find((x) => x.role === 'user');
      if (lastAi && prevUser?.kind !== 'photo') {
        const re = el('button');
        re.type = 'button';
        re.innerHTML = RETRY_ICON + 'Retry';
        re.onclick = () => sendDiet('', { retry: true });
        meta.append(re);
      }
    }
    col.append(meta);
  }
  row.append(col);
  return row;
}

function renderChat(scroll) {
  const chat = $('chat');
  const keep = chat.scrollTop;
  chat.innerHTML = '';
  if (!diet.msgs.length) {
    chat.append(msgEl({ role: 'model', text: GREETING }, false));
  }
  const lastAi = [...diet.msgs].reverse().find((m) => m.role === 'model' && !m.local);
  diet.msgs.forEach((m) => chat.append(msgEl(m, m === lastAi && !diet.busy)));
  if (diet.busy) {
    const row = el('div', 'm ai');
    row.innerHTML = '<span class="av"></span><div class="typing" role="status"><span></span><i></i><i></i><i></i></div>';
    row.querySelector('.typing span').textContent = diet.label || 'Analyzing';
    chat.append(row);
  }
  if (scroll) scrollChat(true);
  else chat.scrollTop = keep;
}

// New coach reply types itself in; reduced motion shows it at once.
function revealLast() {
  const bubbles = $('chat').querySelectorAll('.m.ai .bubble');
  const bubble = bubbles[bubbles.length - 1];
  const m = diet.msgs[diet.msgs.length - 1];
  if (!bubble || reduceMotion || !m || m.role !== 'model') return;
  const text = m.text;
  let i = 0;
  bubble.innerHTML = '';
  const tick = () => {
    i = Math.min(text.length, i + Math.max(2, Math.ceil(text.length / 70)));
    bubble.innerHTML = md(text.slice(0, i));
    scrollChat(false);
    if (i < text.length) setTimeout(tick, 18);
  };
  tick();
}

async function loadDiet() {
  if (diet.loaded) return;
  try {
    const [msgs, profile] = await Promise.all([api('/api/diet'), api('/api/profile')]);
    diet.loaded = true;
    diet.msgs = msgs;
    diet.profile = profile;
    renderChat(true);
  } catch (e) {
    console.error(e);
    const err = dietError(e);
    diet.msgs = [{ role: 'error', text: err.text, needKey: err.key }];
    renderChat(true);
  }
}

function setBusy(b) {
  diet.busy = b;
  $('dietSend').disabled = b;
}

const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

async function sendDiet(text, { retry = false, image = null, audio = null, thumb = '', dur = 0 } = {}) {
  if (diet.busy) return;
  const now = new Date().toISOString();
  const kind = audio ? 'voice' : image ? 'photo' : 'text';
  diet.label = kind === 'voice' ? 'Listening' : kind === 'photo' ? 'Analyzing your photo' : 'Analyzing';
  diet.msgs = diet.msgs.filter((m) => m.role !== 'error');
  if (retry) {
    if (diet.msgs.at(-1)?.role === 'model') diet.msgs.pop();
  } else {
    diet.msgs.push({ role: 'user', text: kind === 'voice' ? `Voice message · ${fmtDur(dur)}` : text, kind, thumb, createdAt: now, _id: 'tmp' });
  }
  setBusy(true);
  diet.atBottom = true;
  renderChat(true);
  try {
    const { user, model } = await api('/api/diet', { method: 'POST', body: { text, date: iso(new Date()), retry, ...(image ? { image } : {}), ...(audio ? { audio } : {}) } });
    const i = diet.msgs.findIndex((m) => m._id === 'tmp');
    if (i >= 0) diet.msgs[i] = { ...user, thumb };
    diet.msgs.push(model);
    setBusy(false);
    renderChat(true);
    revealLast();
  } catch (e) {
    console.error(e);
    setBusy(false);
    const err = dietError(e);
    diet.msgs = diet.msgs.filter((m) => m._id !== 'tmp');
    if (!retry) diet.msgs.push({ role: 'user', text: kind === 'voice' ? `Voice message · ${fmtDur(dur)}` : text, kind, thumb, createdAt: now, _id: 'failed' });
    diet.msgs.push({ role: 'error', text: err.text, retryText: err.key ? '' : text, retryOpts: { image, audio, thumb, dur }, retry, needKey: err.key });
    renderChat(true);
  }
}

function retrySend(errMsg) {
  diet.msgs = diet.msgs.filter((m) => m.role !== 'error' && m._id !== 'failed');
  if (errMsg.retry) sendDiet('', { retry: true });
  else sendDiet(errMsg.retryText, errMsg.retryOpts || {});
}

/* Composer */
const dietText = $('dietText');
const pending = { image: null, thumb: '' }; // photo waiting to be sent
const syncComposer = () => {
  const has = !!dietText.value.trim() || !!pending.image;
  $('dietSend').hidden = !has;
  $('dietMic').hidden = has;
};
const growInput = () => {
  dietText.style.height = 'auto';
  dietText.style.height = Math.min(120, dietText.scrollHeight) + 'px';
  syncComposer();
};
dietText.oninput = growInput;
dietText.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !isNative && !matchMedia('(pointer: coarse)').matches) {
    e.preventDefault();
    $('dietForm').requestSubmit();
  }
};
// Keyboard open: hide the tab bar so the composer is not covered.
dietText.addEventListener('focus', () => document.body.classList.add('kb'));
dietText.addEventListener('blur', () => setTimeout(() => document.body.classList.remove('kb'), 150));
$('dietForm').onsubmit = (e) => {
  e.preventDefault();
  const text = dietText.value.trim();
  if ((!text && !pending.image) || diet.busy) return;
  const opts = pending.image ? { image: pending.image, thumb: pending.thumb } : {};
  dietText.value = '';
  clearPending();
  growInput();
  sendDiet(text, opts);
};

/* Photos: camera or gallery. Resized to 1280 px and re-encoded as JPEG on the phone before upload. */
const MAX_PHOTO_FILE = 25 * 1024 * 1024;
async function prepImage(file) {
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) throw new Error('Use a JPEG, PNG or WebP photo.');
  if (file.size > MAX_PHOTO_FILE) throw new Error('That photo is too large (over 25 MB).');
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error("Couldn't read that photo.");
  const draw = (max) => {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  };
  const big = draw(1280);
  let q = 0.8;
  let url = big.toDataURL('image/jpeg', q);
  while (url.length > 2.2 * 1024 * 1024 && q > 0.4) url = big.toDataURL('image/jpeg', (q -= 0.1));
  if (url.length > 2.6 * 1024 * 1024) throw new Error('That photo is still too large after resizing.');
  const thumb = draw(260).toDataURL('image/jpeg', 0.7);
  bmp.close?.();
  return { image: { mime: 'image/jpeg', data: url.split(',')[1] }, thumb };
}
function clearPending() {
  pending.image = null;
  pending.thumb = '';
  $('attachRow').hidden = true;
  syncComposer();
}
async function takeFile(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const { image, thumb } = await prepImage(file);
    pending.image = image;
    pending.thumb = thumb;
    $('attachThumb').src = thumb;
    $('attachRow').hidden = false;
    syncComposer();
    dietText.focus();
  } catch (e) {
    showError(e.message);
  }
}
$('camIn').onchange = () => takeFile($('camIn'));
$('galIn').onchange = () => takeFile($('galIn'));
$('attachRemove').onclick = clearPending;
$('dietAttach').onclick = () =>
  openSheet('Add a meal photo', (sheet, close) => {
    [['Take a photo', 'Open the camera', '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', 'camIn'], ['Choose from gallery', 'Pick an existing photo', '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/>', 'galIn']].forEach(([t, s, icon, id]) => {
      const b = el('button', 'qa-item');
      b.type = 'button';
      b.innerHTML = `<span class="qi"><svg viewBox="0 0 24 24">${icon}</svg></span><span><b>${t}</b><small>${s}</small></span>`;
      b.onclick = () => (close(), $(id).click());
      sheet.append(b);
    });
    sheet.append(Object.assign(el('p', 'hint'), { textContent: 'Photos are resized on your phone, analysed once, and not stored.' }));
  });

/* Voice: record, preview, send. Recorded as 16 kHz mono WAV, which Gemini accepts. */
const MAX_REC_SECONDS = 60;
const rec = { state: 'idle', ctx: null, stream: null, proc: null, chunks: [], rate: 48000, t0: 0, timer: 0, raf: 0, blob: null, url: '', audio: null, dur: 0 };
const BARS = 30;
$('wave').innerHTML = '<i></i>'.repeat(BARS);

function recUi(state) {
  rec.state = state;
  const live = state === 'rec';
  const prev = state === 'preview';
  $('dietForm').hidden = state !== 'idle';
  $('recBar').hidden = state === 'idle';
  $('recBar').classList.toggle('live', live);
  $('recStop').hidden = !live;
  $('recSend').hidden = !prev;
  $('recPlay').hidden = !prev;
  $('wave').classList.toggle('still', prev);
  if (state === 'idle') document.body.classList.remove('kb');
}
function recStopHw() {
  clearInterval(rec.timer);
  cancelAnimationFrame(rec.raf);
  rec.proc && (rec.proc.onaudioprocess = null);
  try { rec.proc?.disconnect(); } catch {}
  rec.stream?.getTracks().forEach((t) => t.stop());
  rec.ctx?.close().catch(() => {});
  rec.proc = rec.stream = rec.ctx = null;
}
function recDiscard() {
  recStopHw();
  rec.audio?.pause();
  rec.url && URL.revokeObjectURL(rec.url);
  Object.assign(rec, { audio: null, url: '', blob: null, chunks: [], dur: 0 });
  recUi('idle');
}

async function startRec() {
  if (rec.state !== 'idle' || diet.busy) return;
  if (!navigator.mediaDevices?.getUserMedia) return showError('Recording needs the Android app or a secure (https) page.');
  // Create the audio context inside the tap (it may only start from a user gesture), then ask for the microphone.
  const Ctx = window.AudioContext || window.webkitAudioContext;
  rec.ctx = new Ctx();
  rec.ctx.resume().catch(() => {});
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    console.error(e);
    rec.ctx.close().catch(() => {});
    rec.ctx = null;
    return showError(e.name === 'NotAllowedError' ? 'Microphone permission denied. Allow it in Android settings.' : "Couldn't open the microphone.");
  }
  // A context that never reaches "running" would record silence: stop and say so.
  await Promise.race([rec.ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  if (rec.ctx.state !== 'running') {
    recStopHw();
    return showError("Couldn't start the microphone. Tap the mic again.");
  }
  rec.rate = rec.ctx.sampleRate;
  const src = rec.ctx.createMediaStreamSource(rec.stream);
  const an = rec.ctx.createAnalyser();
  an.fftSize = 128;
  rec.chunks = [];
  rec.proc = rec.ctx.createScriptProcessor(4096, 1, 1);
  rec.proc.onaudioprocess = (e) => rec.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(an);
  src.connect(rec.proc);
  rec.proc.connect(rec.ctx.destination); // required for the processor to run; it outputs silence
  rec.t0 = Date.now();
  recUi('rec');
  $('recTime').textContent = '0:00';
  const bars = [...$('wave').children];
  const freq = new Uint8Array(an.frequencyBinCount);
  const frame = () => {
    an.getByteFrequencyData(freq);
    bars.forEach((b, i) => (b.style.height = 4 + (freq[Math.floor((i / BARS) * 40) + 1] / 255) * 32 + 'px'));
    rec.raf = requestAnimationFrame(frame);
  };
  frame();
  rec.timer = setInterval(() => {
    const s = (Date.now() - rec.t0) / 1000;
    $('recTime').textContent = fmtDur(s);
    if (s >= MAX_REC_SECONDS) stopRec();
  }, 250);
}

function wavFrom(chunks, rate) {
  const len = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(len);
  let o = 0;
  for (const c of chunks) (all.set(c, o), (o += c.length));
  const OUT = 16000;
  const ratio = rate / OUT;
  const n = Math.floor(len / ratio);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.min(len, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let k = a; k < b; k++) sum += all[k];
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const dv = new DataView(buf);
  const str = (p, s) => [...s].forEach((c, i) => dv.setUint8(p + i, c.charCodeAt(0)));
  str(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, OUT, true);
  dv.setUint32(28, OUT * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); str(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  return { blob: new Blob([buf], { type: 'audio/wav' }), seconds: n / OUT };
}

function stopRec() {
  if (rec.state !== 'rec') return;
  const chunks = rec.chunks;
  const rate = rec.rate;
  recStopHw();
  const { blob, seconds } = wavFrom(chunks, rate);
  if (seconds < 0.7) {
    recDiscard();
    return showError('That was too short. Hold on a little longer and speak.');
  }
  rec.blob = blob;
  rec.dur = seconds;
  rec.url = URL.createObjectURL(blob);
  rec.audio = new Audio(rec.url);
  rec.audio.onended = () => ($('recPlay').innerHTML = PLAY_ICON);
  $('recTime').textContent = fmtDur(seconds);
  $('wave').querySelectorAll('i').forEach((b, i) => (b.style.height = 6 + Math.abs(Math.sin(i * 1.3) * 18) + 'px')); // static preview bars
  $('recPlay').innerHTML = PLAY_ICON;
  recUi('preview');
}
const PLAY_ICON = '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';

$('dietMic').onclick = startRec;
$('recStop').onclick = stopRec;
$('recCancel').onclick = recDiscard;
$('recPlay').onclick = () => {
  if (!rec.audio) return;
  if (rec.audio.paused) (rec.audio.play(), ($('recPlay').innerHTML = PAUSE_ICON));
  else (rec.audio.pause(), ($('recPlay').innerHTML = PLAY_ICON));
};
$('recSend').onclick = () => {
  if (rec.state !== 'preview' || !rec.blob) return;
  const dur = rec.dur;
  const reader = new FileReader();
  reader.onload = () => {
    const data = String(reader.result).split(',')[1];
    recDiscard();
    sendDiet('', { audio: { mime: 'audio/wav', data }, dur });
  };
  reader.readAsDataURL(rec.blob);
};

/* Quick actions */
const QUICK = [
  { id: 'log', title: 'Log a meal', sub: 'Tell me what you ate today', icon: '<path d="M12 5v14M5 12h14"/>' },
  { id: 'ideas', title: 'Meal ideas', sub: 'Suggestions for what is left today', icon: '<path d="M7 3v8M11 3v8M9 11v10M16 3c-2 2-2 6 0 8v10"/>' },
  { id: 'summary', title: 'Daily summary', sub: "See your day's nutrition so far", icon: '<path d="M5 20V11M12 20V4M19 20v-6"/>' },
  { id: 'goal', title: 'Update your goal', sub: 'Calories, protein, preferences', icon: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>' },
];

function runQuick(id) {
  if (id === 'log') {
    dietText.placeholder = 'e.g. 2 roti, paneer sabzi and dahi';
    dietText.focus();
    if (!diet.msgs.some((m) => m._id === 'logtip')) {
      diet.msgs.push({ role: 'model', text: 'What did you eat? Type it in English, Hindi or Hinglish, with rough quantities if you know them.', createdAt: new Date().toISOString(), _id: 'logtip', local: true });
      renderChat(true);
    }
  } else if (id === 'ideas') {
    sendDiet('Give me 3 meal ideas that fit what is left of my calories and protein today.');
  } else if (id === 'summary') summarySheet();
  else if (id === 'goal') goalSheet();
  else if (id === 'more') {
    openSheet('Quick Actions', (sheet, close) => {
      QUICK.forEach((q) => {
        const b = el('button', 'qa-item');
        b.type = 'button';
        b.innerHTML = `<span class="qi"><svg viewBox="0 0 24 24">${q.icon}</svg></span><span><b>${q.title}</b><small>${q.sub}</small></span>`;
        b.onclick = () => (close(), runQuick(q.id));
        sheet.append(b);
      });
    });
  }
}
$('qrow').onclick = (e) => {
  const b = e.target.closest('button[data-q]');
  if (b) runQuick(b.dataset.q);
};

/* Daily summary sheet: recorded data for a chosen day. */
function summarySheet() {
  let day = iso(new Date());
  openSheet('Daily summary', (sheet) => {
    const body = el('div');
    body.style.display = 'grid';
    body.style.gap = '14px';
    sheet.append(body);
    const paint = async () => {
      body.innerHTML = '<div class="skel"></div><div class="skel" style="width:70%"></div><div class="skel" style="width:85%"></div>';
      try {
        const { meals, totals } = await api(`/api/meals?date=${day}`);
        body.innerHTML = '';
        const step = el('div', 'daystep');
        step.innerHTML = '<button type="button" class="icon-btn" aria-label="Previous day"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><b></b><button type="button" class="icon-btn" aria-label="Next day"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>';
        step.querySelector('b').textContent = day === iso(new Date()) ? 'Today' : fmt(new Date(day + 'T00:00'), { weekday: 'short', month: 'short', day: 'numeric' });
        const [prev, next] = step.querySelectorAll('button');
        prev.onclick = () => ((day = iso(addDays(new Date(day + 'T00:00'), -1))), paint());
        next.disabled = day >= iso(new Date());
        next.onclick = () => ((day = iso(addDays(new Date(day + 'T00:00'), 1))), paint());
        body.append(step, progressRows(totals));
        const list = el('div', 'pmeals');
        if (!meals.length) list.append(Object.assign(el('p', 'hint'), { textContent: 'No meals logged this day.' }));
        meals.forEach((m) => {
          const r = el('div', 'pm');
          r.innerHTML = '<span></span><small></small>';
          r.children[0].textContent = m.name;
          r.children[1].textContent = `${kcalOf(m.totals.kcal)} kcal · ${kcalOf(m.totals.protein)} g protein`;
          if (day === iso(new Date())) {
            const rm = el('button');
            rm.type = 'button';
            rm.textContent = 'Remove';
            rm.onclick = async () => {
              await api(`/api/meals/${m._id}`, { method: 'DELETE' }).catch(console.error);
              diet.msgs.forEach((x) => x.logged?._id === m._id && (x.logged = null));
              renderChat(false);
              paint();
            };
            r.append(rm);
          }
          list.append(r);
        });
        body.append(list, Object.assign(el('p', 'hint'), { textContent: 'Totals are estimates from the meals you confirmed.' }));
      } catch (e) {
        console.error(e);
        body.innerHTML = '';
        body.append(Object.assign(el('p', 'hint'), { textContent: dietError(e).text }));
      }
    };
    paint();
  });
}

/* Goal sheet: only what the user enters is saved. Suggestions are never saved automatically. */
function goalSheet() {
  const p = diet.profile || {};
  openSheet('Update your goal', (sheet, close) => {
    const opt = (list, cur) => list.map(([v, t]) => `<option value="${v}"${v === (cur || '') ? ' selected' : ''}>${t}</option>`).join('');
    const form = el('form');
    form.style.display = 'grid';
    form.style.gap = '12px';
    form.innerHTML = `
      <div class="fgrid">
        <label class="f">Body weight (kg)<input name="weightKg" type="number" inputmode="decimal" min="25" max="300" step="0.1"></label>
        <label class="f">Height (cm)<input name="heightCm" type="number" inputmode="numeric" min="100" max="250"></label>
        <label class="f">Age<input name="age" type="number" inputmode="numeric" min="10" max="100"></label>
        <label class="f">Sex<select name="sex">${opt([['', 'Not set'], ['male', 'Male'], ['female', 'Female']], p.sex)}</select></label>
      </div>
      <label class="f">Activity level<select name="activity">${opt([['', 'Not set'], ['sedentary', 'Mostly sitting'], ['light', 'Light (1-3 workouts a week)'], ['moderate', 'Moderate (3-5)'], ['active', 'Active (6-7)'], ['very_active', 'Very active (hard training + active job)']], p.activity)}</select></label>
      <label class="f">Fitness objective<select name="objective">${opt([['', 'Not set'], ['lean_muscle', 'Build lean muscle'], ['recomposition', 'Body recomposition'], ['fat_loss', 'Sustainable fat loss'], ['maintain', 'Maintain']], p.objective)}</select></label>
      <div class="fgrid">
        <label class="f">Calorie target (kcal)<input name="kcalTarget" type="number" inputmode="numeric" min="800" max="6000"></label>
        <label class="f">Protein target (g)<input name="proteinTarget" type="number" inputmode="numeric" min="20" max="400"></label>
      </div>
      <button type="button" class="btn ghost" id="suggest" style="box-shadow:none;background:var(--accent-soft);color:var(--accent)">Suggest targets from my stats</button>
      <p class="hint" id="suggestNote">Optional. A suggestion only fills the boxes; nothing is saved until you tap Save.</p>
      <label class="f">Dietary preferences<textarea name="preferences" rows="2" maxlength="300" placeholder="e.g. vegetarian, high protein, no onion"></textarea></label>
      <label class="f">Allergies or restrictions<textarea name="restrictions" rows="2" maxlength="300" placeholder="e.g. peanut allergy, lactose intolerant"></textarea></label>
      <button type="submit" class="btn primary">Save goal</button>`;
    for (const [k, v] of Object.entries(p)) if (form.elements[k] && v !== undefined) form.elements[k].value = v;
    form.querySelector('#suggest').onclick = () => {
      const f = Object.fromEntries(new FormData(form));
      const w = Number(f.weightKg), h = Number(f.heightCm), a = Number(f.age);
      const missing = [!w && 'weight', !h && 'height', !a && 'age', !f.sex && 'sex', !f.activity && 'activity level', !f.objective && 'objective'].filter(Boolean);
      const note = form.querySelector('#suggestNote');
      if (missing.length) return (note.textContent = `Add your ${missing.join(', ')} first and I'll suggest targets.`);
      const bmr = 10 * w + 6.25 * h - 5 * a + (f.sex === 'male' ? 5 : -161);
      const tdee = bmr * { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 }[f.activity];
      const adj = { lean_muscle: 1.1, recomposition: 1, fat_loss: 0.8, maintain: 1 }[f.objective];
      form.elements.kcalTarget.value = Math.round((tdee * adj) / 50) * 50;
      form.elements.proteinTarget.value = Math.round(w * (f.objective === 'maintain' ? 1.6 : 2));
      note.textContent = 'Suggested from standard formulas. These are estimates, so adjust them, then tap Save.';
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(form));
      try {
        diet.profile = await api('/api/profile', { method: 'PUT', body });
        close();
        const missing = [!diet.profile.kcalTarget && 'calorie target', !diet.profile.proteinTarget && 'protein target'].filter(Boolean);
        diet.msgs.push({ role: 'model', text: missing.length ? `Goal saved. You haven't set a ${missing.join(' or ')} yet. Add one any time under Update your goal.` : 'Goal saved. I will use your targets and preferences from now on.', createdAt: new Date().toISOString(), _id: 'goalok' + Date.now(), local: true });
        renderChat(true);
      } catch (err) {
        console.error(err);
        showError(err.status === 400 ? 'One of the values is out of range.' : "Couldn't save the goal.");
      }
    };
    sheet.append(form);
  });
}

/* Header menu and access key */
$('dietMenu').onclick = () =>
  openSheet('Diet Assistant', (sheet, close) => {
    const items = [
      ['New conversation', 'Clears the chat. Logged meals and goals stay', '<path d="M12 5v14M5 12h14"/>', async () => {
        if (diet.busy) return;
        try {
          await api('/api/diet', { method: 'DELETE' });
          diet.msgs = [];
          renderChat(true);
        } catch (e) {
          console.error(e);
          showError("Couldn't clear the chat.");
        }
      }],
      ['Daily summary', "Today's recorded nutrition", '<path d="M5 20V11M12 20V4M19 20v-6"/>', summarySheet],
      ['Update your goal', 'Targets, profile and preferences', '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>', goalSheet],
    ];
    items.forEach(([t, s, icon, fn]) => {
      const b = el('button', 'qa-item');
      b.type = 'button';
      b.innerHTML = `<span class="qi"><svg viewBox="0 0 24 24">${icon}</svg></span><span><b>${t}</b><small>${s}</small></span>`;
      b.onclick = () => (close(), fn());
      sheet.append(b);
    });
  });

function setAppKey() {
  const v = prompt('Access key (leave empty to clear)', localStorage.getItem('appKey') || '');
  if (v === null) return;
  v.trim() ? localStorage.setItem('appKey', v.trim()) : localStorage.removeItem('appKey');
  diet.loaded = false;
  diet.msgs = [];
  if (tab === 'diet') loadDiet();
}
$('keyBtn').onclick = setAppKey;

/* ---------- Overall ---------- */

function bars(items, compact, id = 'chart') {
  const chart = typeof id === 'string' ? $(id) : id;
  chart.className = 'chart' + (compact ? ' compact' : '');
  chart.innerHTML = '';
  items.forEach((it) => {
    const col = el(it.onclick ? 'button' : 'div', 'col' + (it.sel ? ' sel' : '') + (it.future ? ' future' : ''));
    col.innerHTML = `<div class="t"><i style="height:${it.pct}%"></i></div><small>${it.label}</small><em>${it.note ?? it.pct + '%'}</em>`;
    if (it.onclick) col.onclick = it.onclick;
    chart.append(col);
  });
}

const rangeText = (dates) => `${short(dates[0])} – ${short(dates[6])}`;

function ovCard(cls = '') {
  return el('section', 'card ' + cls);
}

function ovHead(card, title, hint, note) {
  const head = el('div', 'panel-head');
  head.innerHTML = '<h2></h2>';
  head.querySelector('h2').innerHTML = `${title}${note ? ` <span class="note-h"></span>` : ''}`;
  if (note) head.querySelector('.note-h').textContent = `(${note})`;
  if (hint) head.append(Object.assign(el('p', 'sub'), { textContent: hint }));
  card.append(head);
}

function renderOverall(dates, todayIso) {
  $('seg-weekly').classList.toggle('on', view === 'weekly');
  $('seg-daily').classList.toggle('on', view === 'daily');
  const body = $('ovBody');
  body.innerHTML = '';
  const ds = dates.map(iso);

  if (!habits.length) {
    body.append(Object.assign(el('p', 'empty card'), { textContent: 'No habits yet. Add one in the Control tab.' }));
  } else if (view === 'weekly') {
    overallWeekly(body, dates, ds, todayIso);
  } else {
    overallDaily(body, dates, ds, todayIso);
  }
  renderGymReport(dates, todayIso);
}

// Line chart of the last HISTORY_WEEKS weekly percents. pts: [{ start: Date, pct }], newest last.
function trendSvg(pts) {
  const N = pts.length;
  const W = 340, H = 150, L = 34, R = 14, T = 14, B = 34;
  const x = (k) => L + (k * (W - L - R)) / (N - 1);
  const y = (p) => T + (1 - p / 100) * (H - T - B);
  const line = pts.map((p, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)} ${y(p.pct).toFixed(1)}`).join('');
  const lastX = x(N - 1), lastY = y(pts[N - 1].pct);
  const tipX = Math.min(lastX, W - 28);
  const tipY = Math.max(0, lastY - 32);
  return `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly completion for the last ${N} weeks">
    ${[0, 25, 50, 75, 100].map((g) => `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" class="gl"/><text x="${L - 6}" y="${y(g) + 3}" class="yl">${g}%</text>`).join('')}
    <path d="${line}L${lastX} ${y(0)}L${L} ${y(0)}Z" class="area"/>
    <path d="${line}" class="ln"/>
    ${pts.map((p, k) => `<circle cx="${x(k)}" cy="${y(p.pct)}" r="${k === N - 1 ? 5 : 3.5}" class="pt${k === N - 1 ? ' last' : ''}"/>`).join('')}
    ${pts.map((p, k) => `<text x="${x(k)}" y="${H - 14}" class="xl${k === N - 1 ? ' on' : ''}">${k === N - 1 ? 'This' : fmt(p.start, { month: 'short' }) + ' ' + p.start.getDate()}</text>`).join('')}
    <text x="${lastX}" y="${H - 3}" class="xl on">week</text>
    <rect x="${tipX - 22}" y="${tipY}" width="44" height="20" rx="8" class="tip"/>
    <text x="${tipX}" y="${tipY + 14}" class="tipt">${pts[N - 1].pct}%</text>
  </svg>`;
}

const date_ = (date, todayIso) => (date === todayIso ? 'today' : '');

function overallWeekly(body, dates, ds, todayIso) {
  const total = habits.reduce((n, h) => n + countIn(h, ds), 0);
  const pct = weekPct(weekStart);
  const thisWeek = iso(weekStart) === iso(mondayOf(new Date()));

  const hero = ovCard('ov-hero');
  hero.innerHTML = `<div class="ov-text"><h2>Weekly Consistency</h2><p class="sub">${total} of ${habits.length * 7} check-ins</p><p class="chip sm"></p></div>`;
  hero.querySelector('.chip').textContent = `${thisWeek ? 'This week' : 'Week'} (${rangeText(dates)})`;
  hero.append(ringNode(pct, 'lg', `<b>${pct}%</b>`));

  const dc = ovCard('panel');
  ovHead(dc, 'Daily Completion', '', thisWeek ? 'This Week' : 'Selected week');
  const tiles = el('div', 'dtiles');
  dates.forEach((d, i) => {
    const date = ds[i];
    const future = date > todayIso;
    const p = future ? null : dayPct(date);
    const t = el('button', 'dtile' + (future ? ' future' : p > 0 ? ' on' : '') + (date === todayIso ? ' today' : ''));
    t.style.setProperty('--p', (future ? 0 : p) + '%');
    t.setAttribute('aria-label', `${DAYS[i]} ${d.getDate()}, ${future ? 'not yet' : p + '%'}`);
    t.innerHTML = `<span class="dn"><b>${DAYS[i]}</b><small>${d.getDate()}</small></span><em>${future ? '–' : p + '%'}</em>`;
    t.onclick = () => {
      selected = date;
      view = 'daily';
      render();
      animateTab(20);
    };
    tiles.append(t);
  });
  dc.append(tiles);

  const tr = ovCard('panel');
  ovHead(tr, `${HISTORY_WEEKS}-Week Trend`, 'Weekly completion rate');
  const pts = Array.from({ length: HISTORY_WEEKS }, (_, k) => {
    const start = addDays(weekStart, -7 * (HISTORY_WEEKS - 1 - k));
    return { start, pct: weekPct(start) };
  });
  tr.insertAdjacentHTML('beforeend', trendSvg(pts));

  const hd = ovCard('panel');
  ovHead(hd, 'Habits by Day', '', thisWeek ? 'This Week' : 'Selected week');
  const grid = el('div', 'hbd');
  const head = el('div', 'hbd-days');
  dates.forEach((d, i) => head.append(Object.assign(el('span', date_(ds[i], todayIso)), { innerHTML: `${DAYS[i]}<b>${d.getDate()}</b>` })));
  grid.append(head);
  habits.forEach((h, i) => {
    const item = el('div', 'hbd-item');
    item.style.setProperty('--c', color(i)[0]);
    item.style.setProperty('--cp', color(i)[1]);
    item.innerHTML = '<div class="hbd-top"><span class="hicon xs"></span><span class="nm"></span><span class="cnt"></span></div><div class="hbd-cells"></div>';
    item.querySelector('.nm').textContent = h.name;
    item.querySelector('.hicon').textContent = (h.name.trim()[0] || '?').toUpperCase();
    const n = countIn(h, ds);
    item.querySelector('.cnt').textContent = `${n}/7`;
    const cells = item.querySelector('.hbd-cells');
    ds.forEach((date) => cells.append(el('i', date > todayIso ? 'future' : isDone(h, date) ? 'on' : '')));
    grid.append(item);
  });
  hd.append(grid);

  body.append(hero, dc, tr, hd);
}

function overallDaily(body, dates, ds, todayIso) {
  const sel = new Date(selected + 'T00:00');
  const n = habits.filter((h) => isDone(h, selected)).length;
  const pct = dayPct(selected);

  const hero = ovCard('ov-hero');
  hero.innerHTML = '<div class="ov-text"><h2>Daily Progress</h2><p class="sub"></p><p class="chip sm"></p></div>';
  hero.querySelector('.sub').textContent = selected > todayIso ? 'Not started yet' : `Completed ${n} of ${habits.length} habits`;
  hero.querySelector('.chip').textContent = fmt(sel, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  hero.append(ringNode(pct, 'lg', `<b>${selected > todayIso ? '–' : pct + '%'}</b>`));

  const end = dates[6];
  const last = ovCard('panel');
  ovHead(last, 'Last 14 Days', 'Daily completion rate (each bar = one day)');
  const chart = el('div');
  bars(
    Array.from({ length: 14 }, (_, k) => {
      const d = addDays(end, -(13 - k));
      const date = iso(d);
      const future = date > todayIso;
      return {
        pct: future ? 0 : dayPct(date),
        label: `${fmt(d, { month: 'short' })}\n${d.getDate()}`,
        note: future ? '–' : dayPct(date) + '%',
        sel: date === selected,
        future,
        onclick: () => {
          selected = date;
          if (iso(mondayOf(d)) !== iso(weekStart)) {
            weekStart = mondayOf(d);
            load();
          } else render();
        },
      };
    }),
    true,
    chart
  );
  last.append(chart);

  const out = ovCard('panel');
  ovHead(out, 'Habit Outcomes', '', fmt(sel, { weekday: 'short', month: 'short', day: 'numeric' }));
  const list = el('div', 'outs');
  habits.forEach((h, i) => {
    const on = isDone(h, selected);
    const st = on ? ['ok', 'Completed'] : selected > todayIso ? ['up', 'Upcoming'] : selected === todayIso ? ['now', 'Not yet'] : ['miss', 'Missed'];
    const r = el('div', 'out');
    r.style.setProperty('--c', color(i)[0]);
    r.style.setProperty('--cp', color(i)[1]);
    r.innerHTML = `<span class="hicon xs"></span><span class="nm"></span><span class="pill ${st[0]}">${st[1]}</span>`;
    r.querySelector('.nm').textContent = h.name;
    r.querySelector('.hicon').textContent = (h.name.trim()[0] || '?').toUpperCase();
    list.append(r);
  });
  out.append(list);
  out.insertAdjacentHTML('beforeend', '<div class="legend"><span><i class="ok"></i>Completed</span><span><i class="miss"></i>Missed</span><span><i class="up"></i>Future</span></div>');

  body.append(hero, last, out);
}

/* ---------- Gym ---------- */

const MUSCLES = ['chest', 'biceps', 'triceps', 'back', 'shoulders', 'legs', 'arms'];
const FULL_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MAX_EXERCISES = 10;
const MIN_EXERCISES = 3; // every muscle needs at least this many exercises
const PLAN_DAYS = 6; // Monday to Saturday; Sunday is rest
const freeDays = () => [...Array(PLAN_DAYS).keys()].filter((d) => !gymPlan[d]);
const todayIdx = () => (new Date().getDay() + 6) % 7; // Monday = 0

let gymPlan = {}; // weekday index -> [{ muscle, exercises: [{ name, sets, reps }] }]
let gymLogs = new Map(); // "date|muscle|exercise|set" -> reps done
let gymDay = todayIdx(); // weekday shown
let gymEditing = null; // null, or the form's working copy { day, muscles }

const gymWeek = () => weekDates(mondayOf(new Date())).map(iso);
const gymKey = (date, muscle, exercise, set) => `${date}|${muscle}|${exercise}|${set}`;
const newExercise = () => ({ name: '', sets: 3, reps: 10 });
const blankExercises = () => Array.from({ length: MIN_EXERCISES }, newExercise);

// Planned and done reps for one date, from that weekday's plan. Done is capped per set so
// extra reps cannot push past 100%. muscles breaks the totals down per muscle.
function gymStats(date) {
  const idx = (new Date(date + 'T00:00').getDay() + 6) % 7;
  const out = { planned: 0, got: 0, pct: 0, muscles: {} };
  for (const m of gymPlan[idx] || []) {
    let planned = 0, got = 0;
    for (const e of m.exercises) {
      for (let s = 0; s < e.sets; s++) {
        planned += e.reps;
        got += Math.min(gymLogs.get(gymKey(date, m.muscle, e.name, s)) || 0, e.reps);
      }
    }
    out.muscles[m.muscle] = { planned, got };
    out.planned += planned;
    out.got += got;
  }
  out.pct = out.planned ? Math.round((out.got / out.planned) * 100) : 0;
  return out;
}

const gymDayStats = (idx) => gymStats(gymWeek()[idx]);

// Percent of a full week's planned reps, like the habit week percent.
function gymWeekPct(start) {
  const stats = weekDates(start).map((d) => gymStats(iso(d)));
  const planned = stats.reduce((n, x) => n + x.planned, 0);
  const got = stats.reduce((n, x) => n + x.got, 0);
  return planned ? Math.round((got / planned) * 100) : 0;
}

let gymRange = null; // { from, to } of the logs last loaded

// Loads the plan and logs for from..to (always including the current week, which the Gym tab needs).
// Called with no range it reloads the last one.
async function loadGym(from, to) {
  const week = gymWeek();
  if (from) gymRange = { from: from < week[0] ? from : week[0], to: to > week[6] ? to : week[6] };
  const r = gymRange || { from: week[0], to: week[6] };
  try {
    const [plans, logs] = await Promise.all([api('/api/gym/plan'), api(`/api/gym/logs?from=${r.from}&to=${r.to}`)]);
    gymPlan = Object.fromEntries(plans.map((p) => [p.day, p.muscles]));
    gymLogs = new Map(logs.map((l) => [gymKey(l.date, l.muscle, l.exercise, l.set), l.reps]));
  } catch (e) {
    console.error(e);
  }
}

/* ---------- Gym report (Progress tab) ---------- */

function renderGymReport(dates, todayIso) {
  const box = $('gymReport');
  box.innerHTML = '';
  const title = el('h2', 'sec-title');
  title.textContent = 'Gym';
  box.append(title);
  if (!Object.keys(gymPlan).length) {
    box.append(Object.assign(el('p', 'empty card'), { textContent: 'No workouts planned yet. Add one in the Gym tab.' }));
    return;
  }
  const ds = dates.map(iso);
  const states = ds.map(dayState);
  const stats = ds.map(gymStats);
  const mColor = (m) => color(MUSCLES.indexOf(m))[0];
  const muscles = MUSCLES.filter((m) => Object.values(gymPlan).some((list) => list.some((x) => x.muscle === m)));
  const thisWeek = iso(weekStart) === iso(mondayOf(new Date()));

  if (view === 'weekly') {
    const planned = states.filter((s) => s.status !== 'rest').length;
    const done = states.filter((s) => s.status === 'done').length;
    const sets = states.reduce((n, s) => n + s.sets, 0);
    const reps = states.reduce((n, s) => n + s.reps, 0);
    const pct = gymWeekPct(weekStart);

    const hero = ovCard('ov-hero');
    hero.innerHTML = '<div class="ov-text"><h2>Gym Consistency</h2><p class="sub"></p><p class="chip sm"></p></div>';
    hero.querySelector('.sub').textContent = `${done} of ${planned} workouts done`;
    hero.querySelector('.chip').textContent = `${sets} set${sets === 1 ? '' : 's'} · ${reps} reps`;
    hero.append(ringNode(pct, 'lg', `<b>${pct}%</b>`));

    const dc = ovCard('panel');
    ovHead(dc, 'Workout Days', '', thisWeek ? 'This Week' : 'Selected week');
    const tiles = el('div', 'dtiles');
    dates.forEach((d, i) => {
      const date = ds[i];
      const st = states[i];
      const future = date > todayIso;
      const p = st.status === 'rest' || future ? 0 : stats[i].pct;
      const t = el('div', 'dtile' + (st.status === 'rest' ? ' rest' : future ? ' future' : p > 0 ? ' on' : '') + (date === todayIso ? ' today' : ''));
      t.style.setProperty('--p', p + '%');
      t.innerHTML = `<span class="dn"><b>${DAYS[i]}</b><small>${d.getDate()}</small></span><em>${st.status === 'rest' ? 'Rest' : future ? '–' : p + '%'}</em>`;
      tiles.append(t);
    });
    dc.append(tiles);

    const tr = ovCard('panel');
    ovHead(tr, `${HISTORY_WEEKS}-Week Trend`, 'Share of planned reps done each week');
    tr.insertAdjacentHTML('beforeend', trendSvg(Array.from({ length: HISTORY_WEEKS }, (_, k) => {
      const start = addDays(weekStart, -7 * (HISTORY_WEEKS - 1 - k));
      return { start, pct: gymWeekPct(start) };
    })));

    const by = ovCard('panel');
    ovHead(by, 'By Muscle', '', thisWeek ? 'This Week' : 'Selected week');
    muscles.forEach((m) => {
      const planned_ = stats.reduce((n, x) => n + (x.muscles[m]?.planned || 0), 0);
      const got = stats.reduce((n, x) => n + (x.muscles[m]?.got || 0), 0);
      const p = planned_ ? Math.round((got / planned_) * 100) : 0;
      const row = el('div', 'mus');
      row.style.setProperty('--c', mColor(m));
      row.innerHTML = `<span class="mh"><b></b><small>${got} / ${planned_} reps</small></span><span class="b"><i style="width:${p}%"></i></span><span class="p">${p}%</span>`;
      row.querySelector('b').textContent = cap(m);
      by.append(row);
    });
    box.append(hero, dc, tr, by);
  } else {
    const end = dates[6] < new Date(todayIso + 'T00:00') ? dates[6] : new Date(todayIso + 'T00:00');
    const last = ovCard('panel');
    ovHead(last, 'Last 14 Days', 'Share of planned reps done (each bar = one day, – = rest)');
    const chart = el('div');
    bars(
      Array.from({ length: 14 }, (_, k) => {
        const d = addDays(end, -(13 - k));
        const date = iso(d);
        const st = gymStats(date);
        return { pct: st.pct, label: `${fmt(d, { month: 'short' })}\n${d.getDate()}`, sel: date === todayIso, note: st.planned ? st.pct + '%' : '–' };
      }),
      true,
      chart
    );
    last.append(chart);

    const grid = ovCard('panel');
    ovHead(grid, 'Muscles by Day', '', thisWeek ? 'This Week' : 'Selected week');
    const g = el('div', 'hgrid');
    const head = el('div', 'hrow head');
    head.append(Object.assign(el('span', 'n'), { textContent: 'Muscle' }));
    dates.forEach((d, i) => head.append(Object.assign(el('span', 'h'), { innerHTML: `${DAYS[i]}<br>${d.getDate()}` })));
    g.append(head);
    muscles.forEach((m) => {
      const row = el('div', 'hrow');
      row.style.setProperty('--c', mColor(m));
      row.innerHTML = '<span class="n"><span class="nm"></span></span>';
      row.querySelector('.nm').textContent = cap(m);
      stats.forEach((st, i) => {
        const x = st.muscles[m];
        row.append(el('span', 'dot' + (!x ? ' future' : x.got >= x.planned ? ' on' : x.got ? ' part' : '')));
      });
      g.append(row);
    });
    grid.append(g);
    grid.insertAdjacentHTML('beforeend', '<div class="legend"><span><i class="ok"></i>Done</span><span><i class="half"></i>Partly</span><span><i class="up"></i>Not planned</span></div>');
    box.append(last, grid);
  }
}

/* ---------- Gym: home, plan, active workout, summary ---------- */

let gymView = 'home'; // home | plan | workout | summary
// Active workout, in memory only. Every confirmed set is saved to the server as it is done,
// so closing the app loses nothing; "Resume" picks up at the first unfinished exercise.
const wk = { i: 0, key: '', reps: 0, touched: false, extra: {}, skipped: new Set() };
const PRESETS = [8, 10, 12, 15, 20];
const gymToday = () => iso(new Date());
const exId = (ex) => `${ex.muscle}|${ex.name}`;
const planOf = (idx) => (gymPlan[idx] || []).flatMap((m) => m.exercises.map((e) => ({ ...e, muscle: m.muscle })));
const setLogged = (date, ex, s) => gymLogs.get(gymKey(date, ex.muscle, ex.name, s)) || 0;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const muscleTitle = (idx) => (gymPlan[idx] || []).map((m) => cap(m.muscle)).join(' + ');

// Sets shown for an exercise: the plan, plus any extra sets added or already logged.
function setCount(date, ex) {
  let hi = -1;
  for (let s = 0; s < 20; s++) if (setLogged(date, ex, s)) hi = s;
  return Math.max(ex.sets + (wk.extra[exId(ex)] || 0), hi + 1);
}

// First set not logged and not skipped, or -1 when the exercise has nothing left.
function curSet(date, ex) {
  const n = setCount(date, ex);
  for (let s = 0; s < n; s++) if (!setLogged(date, ex, s) && !wk.skipped.has(`${exId(ex)}|${s}`)) return s;
  return -1;
}

// What one date looks like against that weekday's plan.
function dayState(date) {
  const idx = (new Date(date + 'T00:00').getDay() + 6) % 7;
  const list = planOf(idx);
  const o = { idx, list, plannedSets: 0, doneSets: 0, sets: 0, reps: 0, exercises: 0, status: list.length ? 'none' : 'rest' };
  for (const ex of list) {
    let any = false;
    o.plannedSets += ex.sets;
    for (let s = 0; s < setCount(date, ex); s++) {
      const r = setLogged(date, ex, s);
      if (!r) continue;
      any = true;
      o.sets++;
      o.reps += r;
      if (s < ex.sets) o.doneSets++;
    }
    if (any) o.exercises++;
  }
  if (list.length) o.status = o.doneSets >= o.plannedSets ? 'done' : o.sets ? 'part' : 'none';
  return o;
}

// Latest earlier session of an exercise: { date, sets: { setIndex: reps } }.
function lastSession(muscle, name, before) {
  let best = null;
  for (const [k, reps] of gymLogs) {
    const p = k.split('|');
    if (p[1] !== muscle || p.slice(2, -1).join('|') !== name || p[0] >= before) continue;
    if (!best || p[0] > best.date) best = { date: p[0], sets: {} };
    if (p[0] === best.date) best.sets[Number(p[p.length - 1])] = reps;
  }
  return best;
}
const lastReps = (prev) => Object.keys(prev.sets).sort((a, b) => a - b).map((s) => prev.sets[s]);

function ringNode(pct, cls, mid) {
  const d = el('div', 'ring ' + cls);
  d.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="bg" cx="60" cy="60" r="52"/><circle class="fg" cx="60" cy="60" r="52" pathLength="100"/></svg><div class="mid">${mid}</div>`;
  setRing(d, pct);
  return d;
}

function renderGym() {
  const planned = Object.keys(gymPlan).length > 0;
  $('gymEmpty').hidden = planned || !!gymEditing;
  $('gymForm').hidden = !gymEditing;
  if (gymView === 'workout' && !planOf(todayIdx()).length) gymView = 'home';
  const views = { home: 'gymHome', plan: 'gymPlanView', workout: 'gymWorkout', summary: 'gymSummary' };
  for (const [v, id] of Object.entries(views)) $(id).hidden = !!gymEditing || !planned || gymView !== v;
  if (gymEditing) return renderGymForm();
  if (!planned) return;
  ({ home: renderGymHome, plan: renderGymPlan, workout: renderWorkout, summary: renderSummary })[gymView]();
}

function goGym(view) {
  gymView = view;
  document.querySelector('.app').scrollTop = 0;
  $('tab-gym').scrollTop = 0;
  renderGym();
}

/* Home */

function renderGymHome() {
  const box = $('gymHome');
  box.innerHTML = '';
  const week = gymWeek();
  const states = week.map(dayState);
  const ti = todayIdx();
  const planned = states.filter((s) => s.status !== 'rest').length;
  const done = states.filter((s) => s.status === 'done').length;
  const sum = (k) => states.reduce((n, s) => n + s[k], 0);

  const head = el('div', 'pulse-head');
  head.innerHTML = '<p class="sub">Your training, planned and tracked.</p>';

  const ring = el('section', 'card ring-card');
  ring.append(ringNode(planned ? Math.round((done / planned) * 100) : 0, '', `<b>${done}/${planned}</b><small>Workouts this week</small>`));
  const stats = el('div', 'gstats');
  stats.innerHTML = `<div><b>${sum('exercises')}</b><small>Exercises</small></div><div><b>${sum('sets')}</b><small>Sets done</small></div><div><b>${sum('reps')}</b><small>Total reps</small></div>`;
  ring.append(stats);

  const cal = el('section', 'card week-card');
  cal.innerHTML = `<div class="week-head"><h3>This Week</h3><span class="sub">${done} of ${planned} workouts</span></div>`;
  const row = el('div', 'gcal');
  states.forEach((s, i) => {
    const c = el('div', 'gday ' + s.status + (i === ti ? ' today' : '') + (i > ti ? ' future' : ''));
    c.innerHTML = `<small>${DAYS[i]}</small><i>${s.status === 'done' ? TICK : s.status === 'rest' ? '–' : ''}</i>`;
    c.setAttribute('aria-label', `${FULL_DAYS[i]}: ${s.status === 'rest' ? 'rest' : s.status === 'done' ? 'done' : s.status === 'part' ? 'in progress' : 'planned'}`);
    row.append(c);
  });
  cal.append(row);

  const today = states[ti];
  const card = el('section', 'card gtoday');
  if (today.status === 'rest') {
    card.innerHTML = '<h3>Today\'s Workout</h3><p class="sub">Rest day. Recover well.</p>';
  } else {
    const pct = today.plannedSets ? Math.min(100, Math.round((today.doneSets / today.plannedSets) * 100)) : 0;
    const label = today.status === 'done' ? 'Review Workout' : today.status === 'part' ? 'Resume Workout' : 'Start Workout';
    card.innerHTML = `<h3>Today's Workout</h3><div class="gt-main"><span class="hicon sm">${TICK.replace('<svg', '<svg class="g"')}</span><div><b></b><small>${today.list.length} exercises · ${today.plannedSets} sets</small></div></div><div class="bar"><i style="width:${pct}%"></i></div><button type="button" class="cta"><span>${label}</span></button>`;
    card.querySelector('b').textContent = muscleTitle(ti);
    card.querySelector('.hicon').innerHTML = '<svg viewBox="0 0 24 24"><path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/></svg>';
    card.querySelector('.cta').onclick = () => {
      if (today.status === 'done') return goGym('summary');
      const first = today.list.findIndex((e) => curSet(gymToday(), e) !== -1);
      wk.i = Math.max(0, first);
      wk.key = '';
      goGym('workout');
    };
  }

  const qa = el('section', 'gquick');
  qa.innerHTML = '<h3>Quick Actions</h3><div class="gq"><button type="button" id="gqPlan"><svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/></svg><span>Workout Plan</span></button><button type="button" id="gqProg"><svg viewBox="0 0 24 24"><path d="M5 20V11M12 20V4M19 20v-6"/></svg><span>Gym Progress</span></button></div>';
  qa.querySelector('#gqPlan').onclick = () => goGym('plan');
  qa.querySelector('#gqProg').onclick = () => document.querySelector('#tabbar button[data-tab="overall"]').click();

  box.append(head, ring, cal, card, qa);
}

/* Plan */

function renderGymPlan() {
  const box = $('gymPlanView');
  box.innerHTML = '';
  const top = el('div', 'flow-top');
  top.innerHTML = '<button type="button" class="icon-btn" aria-label="Back"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><b>Workout Plan</b><span></span>';
  top.querySelector('button').onclick = () => goGym('home');
  box.append(top);
  const list = el('section', 'card plist');
  FULL_DAYS.forEach((name, i) => {
    const m = gymPlan[i];
    const r = el('button', 'plan-row' + (m ? '' : ' rest'));
    r.disabled = i >= PLAN_DAYS && !m; // Sunday stays a rest day
    const n = m ? m.reduce((t, x) => t + x.exercises.length, 0) : 0;
    r.innerHTML = `<span class="pd"></span><span class="pi"><b></b><small></small></span><span class="pc">${m ? '›' : i < PLAN_DAYS ? '+' : ''}</span>`;
    r.querySelector('.pd').textContent = DAYS[i];
    r.querySelector('b').textContent = m ? muscleTitle(i) : 'Rest';
    r.querySelector('small').textContent = m ? `${n} exercise${n === 1 ? '' : 's'}` : i < PLAN_DAYS ? 'Tap to add a workout' : 'Rest day';
    r.onclick = () => (m ? openGymForm(i) : startFrom(i));
    list.append(r);
  });
  box.append(list);
}

/* Bottom sheet */

function openSheet(title, build) {
  const wrap = el('div', 'sheet-wrap');
  const sheet = el('div', 'sheet');
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', title);
  const head = el('div', 'sheet-head');
  head.innerHTML = '<h3></h3><button type="button" class="icon-btn" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
  head.querySelector('h3').textContent = title;
  const close = () => {
    wrap.classList.add('out');
    setTimeout(() => wrap.remove(), 200);
  };
  head.querySelector('button').onclick = close;
  wrap.onclick = (e) => e.target === wrap && close();
  sheet.append(head);
  build(sheet, close);
  wrap.append(sheet);
  document.body.append(wrap);
  return close;
}

// Reps stepper with presets, shared by the active set and the edit sheet.
function stepper(get, set, target) {
  const box = el('div', 'stepper-box');
  const draw = () => {
    const v = get();
    const presets = [...new Set([...PRESETS, target])].sort((a, b) => a - b);
    box.innerHTML = `<div class="stepper"><button type="button" class="m" aria-label="One less rep">−</button><label><input type="number" inputmode="numeric" min="1" max="100" aria-label="Reps"><small>reps</small></label><button type="button" class="p" aria-label="One more rep">+</button></div><div class="presets">${presets.map((n) => `<button type="button" class="${n === v ? 'on' : ''}">${n}</button>`).join('')}</div>`;
    const input = box.querySelector('input');
    input.value = v;
    box.querySelector('.m').onclick = () => (set(Math.max(1, get() - 1)), draw());
    box.querySelector('.p').onclick = () => (set(Math.min(100, get() + 1)), draw());
    input.onchange = () => (set(Math.max(1, Math.min(100, Math.round(Number(input.value)) || 1))), draw());
    box.querySelectorAll('.presets button').forEach((b) => (b.onclick = () => (set(Number(b.textContent)), draw())));
  };
  draw();
  return box;
}

function editSetSheet(date, ex, s) {
  let v = setLogged(date, ex, s);
  openSheet(`Edit Set ${s + 1}`, (sheet, close) => {
    sheet.append(stepper(() => v, (n) => (v = n), ex.reps));
    const acts = el('div', 'sheet-acts');
    acts.innerHTML = '<button type="button" class="btn ghost">Clear set</button><button type="button" class="btn primary">Save</button>';
    acts.children[0].onclick = () => (saveGymSet(date, ex.muscle, ex.name, s, 0), close());
    acts.children[1].onclick = () => (saveGymSet(date, ex.muscle, ex.name, s, v), close());
    sheet.append(acts);
  });
}

/* Active workout */

function renderWorkout() {
  const box = $('gymWorkout');
  box.innerHTML = '';
  const date = gymToday();
  const list = planOf(todayIdx());
  wk.i = Math.max(0, Math.min(wk.i, list.length - 1));
  const ex = list[wk.i];
  const id = exId(ex);
  const finished = list.filter((e) => curSet(date, e) === -1).length;
  const cs = curSet(date, ex);
  const n = setCount(date, ex);
  const prev = lastSession(ex.muscle, ex.name, date);
  const prevReps = prev ? lastReps(prev) : [];

  // Suggestion for the current set: same set last time, else the last set they did, else the plan.
  if (cs !== -1 && wk.key !== `${id}|${cs}`) {
    wk.key = `${id}|${cs}`;
    wk.reps = prev ? prev.sets[cs] ?? prevReps[prevReps.length - 1] : ex.reps;
    wk.touched = false;
  }

  const top = el('div', 'flow-top');
  top.innerHTML = '<button type="button" class="icon-btn" aria-label="Back to Gym"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><b></b><span class="sub"></span>';
  top.querySelector('b').textContent = muscleTitle(todayIdx());
  top.querySelector('.sub').textContent = `${wk.i + 1} of ${list.length}`;
  top.querySelector('button').onclick = () => goGym('home');
  const bar = el('div', 'bar');
  bar.innerHTML = `<i style="width:${(finished / list.length) * 100}%"></i>`;

  const card = el('article', 'card wcard');
  card.innerHTML = '<div class="wname"><div><h2></h2><small></small></div></div><p class="wlast" hidden></p><div class="wsets"></div><div class="wctl"></div>';
  card.querySelector('h2').textContent = ex.name;
  card.querySelector('small').textContent = `${cap(ex.muscle)} · ${ex.sets} sets · Target ${ex.reps} reps`;
  const last = card.querySelector('.wlast');
  last.hidden = !prev;
  if (prev) last.textContent = `Last time: ${prevReps.join(', ')} reps`;

  const sets = card.querySelector('.wsets');
  for (let s = 0; s < n; s++) {
    const r = setLogged(date, ex, s);
    const skipped = wk.skipped.has(`${id}|${s}`);
    const row = el(r || skipped ? 'button' : 'div', 'wset' + (r ? ' done' : skipped ? ' skip' : s === cs ? ' cur' : ''));
    if (r) {
      row.innerHTML = `<span class="wchk">${TICK}</span><span>Set ${s + 1}</span><b>${r} reps</b><small>Edit</small>`;
      row.onclick = () => editSetSheet(date, ex, s);
    } else if (skipped) {
      row.innerHTML = `<span class="wchk"></span><span>Set ${s + 1}</span><b>Skipped</b><small>Undo</small>`;
      row.onclick = () => (wk.skipped.delete(`${id}|${s}`), wk.key = '', renderWorkout());
    } else {
      row.innerHTML = `<span class="wchk"></span><span>Set ${s + 1}</span><b>${s === cs ? 'Now' : ''}</b>`;
    }
    sets.append(row);
  }

  const ctl = card.querySelector('.wctl');
  const lastLogged = [...Array(n).keys()].reverse().find((s) => setLogged(date, ex, s));
  if (cs !== -1) {
    const tag = el('p', 'wtag' + (wk.touched ? ' adj' : ''));
    tag.textContent = wk.touched ? `Set ${cs + 1} · adjusted` : prev ? `Set ${cs + 1} · suggested from last time` : `Set ${cs + 1} · suggested from your plan`;
    const st = stepper(() => wk.reps, (v) => ((wk.reps = v), (wk.touched = true), (tag.textContent = `Set ${cs + 1} · adjusted`), tag.classList.add('adj')), ex.reps);
    const mark = el('button', 'cta');
    mark.type = 'button';
    mark.innerHTML = `${TICK}<span>Mark Set ${cs + 1} Done</span>`;
    mark.onclick = () => {
      wk.key = '';
      saveGymSet(date, ex.muscle, ex.name, cs, wk.reps);
    };
    ctl.append(tag, st, mark);
  } else {
    const p = el('p', 'wtag');
    p.textContent = 'Nothing left on this exercise.';
    ctl.append(p);
  }
  const small = el('div', 'wsmall');
  small.innerHTML = '<button type="button" class="skipset">Skip set</button><button type="button" class="repeat">Repeat last</button><button type="button" class="undo">Undo last</button><button type="button" class="addset">+ Add set</button>';
  small.querySelector('.skipset').hidden = cs === -1;
  small.querySelector('.skipset').onclick = () => (wk.skipped.add(`${id}|${cs}`), wk.key = '', renderWorkout());
  small.querySelector('.repeat').disabled = lastLogged === undefined || cs === -1;
  small.querySelector('.repeat').onclick = () => (wk.key = '', saveGymSet(date, ex.muscle, ex.name, cs, setLogged(date, ex, lastLogged)));
  small.querySelector('.undo').disabled = lastLogged === undefined;
  small.querySelector('.undo').onclick = () => (wk.key = '', saveGymSet(date, ex.muscle, ex.name, lastLogged, 0));
  small.querySelector('.addset').disabled = n >= 20;
  small.querySelector('.addset').onclick = () => ((wk.extra[id] = (wk.extra[id] || 0) + 1), (wk.key = ''), renderWorkout());
  ctl.append(small);

  const nav = el('div', 'flow-nav');
  const lastEx = wk.i === list.length - 1;
  nav.innerHTML = `<button type="button" class="btn ghost">Back</button><button type="button" class="btn primary"></button>`;
  nav.children[0].disabled = wk.i === 0;
  nav.children[0].onclick = () => ((wk.i -= 1), (wk.key = ''), renderWorkout());
  nav.children[1].innerHTML = lastEx ? `${TICK}<span>Finish Workout</span>` : '<span>Next Exercise</span><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';
  nav.children[1].onclick = () => (lastEx ? goGym('summary') : ((wk.i += 1), (wk.key = ''), renderWorkout()));

  box.append(top, bar, card, nav);
}

/* Summary */

function renderSummary() {
  const box = $('gymSummary');
  box.innerHTML = '';
  const date = gymToday();
  const st = dayState(date);
  const ti = todayIdx();
  const done = st.list.filter((e) => setCount(date, e) && [...Array(setCount(date, e)).keys()].some((s) => setLogged(date, e, s)));
  const unfinished = st.list.length - done.length;

  // Compare with the latest earlier day that trained any of today's muscles.
  const muscles = (gymPlan[ti] || []).map((m) => m.muscle);
  const repsOn = (d) => {
    let t = 0;
    for (const [k, r] of gymLogs) {
      const p = k.split('|');
      if (p[0] === d && muscles.includes(p[1])) t += r;
    }
    return t;
  };
  let prevDate = null;
  for (const k of gymLogs.keys()) {
    const p = k.split('|');
    if (p[0] < date && muscles.includes(p[1]) && (!prevDate || p[0] > prevDate)) prevDate = p[0];
  }

  const hero = el('div', 'sum-hero');
  hero.innerHTML = `<span class="sum-ok">${TICK}</span><h2>${st.status === 'done' ? 'Workout Complete' : 'Workout Saved'}</h2><p class="sub"></p>`;
  hero.querySelector('p').textContent = st.sets ? muscleTitle(ti) : 'No sets recorded yet';

  const tiles = el('section', 'card sum-tiles');
  tiles.innerHTML = `<div><b>${done.length}</b><small>Exercises</small></div><div><b>${st.sets}</b><small>Sets</small></div><div><b>${st.reps}</b><small>Total reps</small></div>`;

  const hi = el('section', 'card insight');
  const rows = [];
  if (unfinished) rows.push(['Not finished', `${unfinished} exercise${unfinished === 1 ? '' : 's'}`, 'left as they are']);
  if (prevDate) {
    const d = st.reps - repsOn(prevDate);
    rows.push(['Vs last session', `${d > 0 ? '+' : d < 0 ? '−' : ''}${Math.abs(d)} reps`, fmt(new Date(prevDate + 'T00:00'), { weekday: 'short', month: 'short', day: 'numeric' })]);
  } else rows.push(['Vs last session', 'First one', 'Nothing to compare yet']);
  rows.forEach(([a, b, c]) => {
    const r = el('div', 'irow');
    r.innerHTML = '<span class="idot"></span><span class="itext"><small></small><b></b></span><span class="isub"></span>';
    r.querySelector('small').textContent = a;
    r.querySelector('b').textContent = b;
    r.querySelector('.isub').textContent = c;
    hi.append(r);
  });

  const exs = el('section', 'card insight');
  done.forEach((e) => {
    const logged = [...Array(setCount(date, e)).keys()].map((s) => setLogged(date, e, s)).filter(Boolean);
    const r = el('div', 'irow');
    r.innerHTML = '<span class="itext"><small></small><b></b></span><span class="isub"></span>';
    r.querySelector('small').textContent = cap(e.muscle);
    r.querySelector('b').textContent = e.name;
    r.querySelector('.isub').textContent = `${logged.length}/${e.sets} sets · ${logged.join(', ')}`;
    exs.append(r);
  });

  const acts = el('div', 'flow-nav');
  acts.innerHTML = '<button type="button" class="btn ghost">View Progress</button><button type="button" class="btn primary">Done</button>';
  acts.children[0].onclick = () => document.querySelector('#tabbar button[data-tab="overall"]').click();
  acts.children[1].onclick = () => goGym('home');
  const back = el('button', 'wback');
  back.type = 'button';
  back.textContent = 'Back to workout';
  back.onclick = () => ((wk.i = 0), (wk.key = ''), goGym('workout'));

  box.append(hero, tiles, hi);
  if (done.length) box.append(exs);
  box.append(acts, back);
}

async function saveGymSet(date, muscle, exercise, set, reps) {
  if (date !== iso(new Date())) return;
  const key = gymKey(date, muscle, exercise, set);
  reps ? gymLogs.set(key, reps) : gymLogs.delete(key);
  renderGym();
  try {
    await api('/api/gym/logs', { method: 'PUT', body: { date, muscle, exercise, set, reps } });
  } catch (e) {
    console.error(e);
    await loadGym(); // resync with the server if the save failed
    renderGym();
  }
}

/* Starter templates: prefill the plan form, nothing is saved until Save. */

const STARTERS = [
  { name: 'Chest + Triceps', muscles: [{ muscle: 'chest', exercises: ['Bench press', 'Incline dumbbell press', 'Cable fly'] }, { muscle: 'triceps', exercises: ['Triceps pushdown', 'Overhead extension', 'Dips'] }] },
  { name: 'Back + Biceps', muscles: [{ muscle: 'back', exercises: ['Lat pulldown', 'Seated row', 'Barbell row'] }, { muscle: 'biceps', exercises: ['Barbell curl', 'Hammer curl', 'Preacher curl'] }] },
  { name: 'Shoulders', muscles: [{ muscle: 'shoulders', exercises: ['Shoulder press', 'Lateral raise', 'Rear delt fly'] }] },
  { name: 'Legs', muscles: [{ muscle: 'legs', exercises: ['Squat', 'Leg press', 'Leg curl'] }] },
];

function startFrom(day) {
  const free = freeDays();
  if (!free.length) return;
  const d = free.includes(day) ? day : free[0];
  openSheet('New workout', (sheet, close) => {
    const list = el('div', 'sheet-list');
    const scratch = el('button', 'sheet-item');
    scratch.innerHTML = '<b>Start from scratch</b><small>Pick muscles and exercises yourself</small>';
    scratch.onclick = () => (close(), openGymForm(d));
    list.append(scratch);
    STARTERS.forEach((t) => {
      const b = el('button', 'sheet-item');
      b.innerHTML = '<b></b><small></small>';
      b.querySelector('b').textContent = t.name;
      b.querySelector('small').textContent = `Starter template · ${t.muscles.reduce((n, m) => n + m.exercises.length, 0)} exercises`;
      b.onclick = () => (close(), openGymForm(d, t));
      list.append(b);
    });
    sheet.append(list);
  });
}

function openGymForm(day, tpl) {
  const cur = gymPlan[day];
  const free = freeDays();
  if (!cur && !free.length) return;
  const w = {
    day: cur || free.includes(day) ? day : free[0], // a new workout goes on a day that has none yet
    isNew: !cur,
    muscles: cur
      ? cur.map((m) => ({ muscle: m.muscle, exercises: m.exercises.map((e) => ({ ...e })) }))
      : tpl
        ? tpl.muscles.map((m) => ({ muscle: m.muscle, exercises: m.exercises.map((name) => ({ ...newExercise(), name })) }))
        : [{ muscle: 'chest', exercises: blankExercises() }],
  };
  for (const m of w.muscles) while (m.exercises.length < MIN_EXERCISES) m.exercises.push(newExercise());
  gymEditing = w;
  renderGym();
}

function renderGymForm() {
  const f = $('gymForm');
  const w = gymEditing;
  const num = (v, max) => Math.min(max, Math.max(1, Math.round(Number(v)) || 1));
  f.innerHTML = '';

  const day = el('label');
  const days = w.isNew ? freeDays() : [w.day]; // Monday to Saturday, no repeats
  day.innerHTML = `Day<select${w.isNew ? '' : ' disabled'}>${days.map((i) => `<option value="${i}"${i === w.day ? ' selected' : ''}>${FULL_DAYS[i]}</option>`).join('')}</select>`;
  day.querySelector('select').onchange = (e) => (w.day = Number(e.target.value));

  const seg = el('div', 'seg');
  seg.innerHTML = `<button type="button" class="${w.muscles.length === 1 ? 'on' : ''}">1 muscle</button><button type="button" class="${w.muscles.length === 2 ? 'on' : ''}">2 muscles</button>`;
  seg.children[0].onclick = () => {
    w.muscles = w.muscles.slice(0, 1);
    renderGymForm();
  };
  seg.children[1].onclick = () => {
    if (w.muscles.length < 2) w.muscles.push({ muscle: MUSCLES.find((m) => m !== w.muscles[0].muscle), exercises: blankExercises() });
    renderGymForm();
  };
  f.append(day, seg);

  w.muscles.forEach((m, i) => {
    const taken = w.muscles.filter((_, j) => j !== i).map((x) => x.muscle);
    const block = el('div', 'gym-fm');
    block.innerHTML = `<label>Muscle<select>${MUSCLES.map((n) => `<option value="${n}"${n === m.muscle ? ' selected' : ''}${taken.includes(n) ? ' disabled' : ''}>${n}</option>`).join('')}</select></label>
      <div class="xhead"><span>Exercise</span><span>Sets</span><span>Reps</span><span></span></div>`;
    block.querySelector('select').onchange = (e) => (m.muscle = e.target.value);
    m.exercises.forEach((x, j) => {
      const row = el('div', 'xrow');
      row.innerHTML = `<input type="text" maxlength="40" placeholder="e.g. Bench press" autocomplete="off" aria-label="Exercise name">
        <input type="number" inputmode="numeric" min="1" max="20" aria-label="Sets">
        <input type="number" inputmode="numeric" min="1" max="100" aria-label="Reps">
        <button type="button" class="xrm" aria-label="Remove exercise">×</button>`;
      const [name, sets, reps] = row.querySelectorAll('input');
      name.value = x.name;
      sets.value = x.sets;
      reps.value = x.reps;
      name.oninput = () => (x.name = name.value);
      sets.onchange = () => (x.sets = num(sets.value, 20));
      reps.onchange = () => (x.reps = num(reps.value, 100));
      const rm = row.querySelector('.xrm');
      rm.disabled = m.exercises.length <= MIN_EXERCISES;
      rm.onclick = () => {
        m.exercises.splice(j, 1);
        renderGymForm();
      };
      block.append(row);
    });
    const add = el('button', 'gym-btn ghost add-ex');
    add.type = 'button';
    add.textContent = '+ Add exercise';
    add.hidden = m.exercises.length >= MAX_EXERCISES;
    add.onclick = () => {
      m.exercises.push(newExercise());
      renderGymForm();
    };
    block.append(add);
    f.append(block);
  });

  const acts = el('div', 'acts');
  acts.innerHTML = '<button type="submit" class="gym-btn">Save</button><button type="button" class="gym-btn ghost next">Save &amp; plan next day</button><button type="button" class="gym-btn ghost cancel">Cancel</button>';
  acts.querySelector('.next').onclick = () => saveGymForm(true);
  if (!w.isNew) {
    const del = el('button', 'gym-btn danger');
    del.type = 'button';
    del.textContent = 'Remove';
    del.onclick = removeGymDay;
    acts.append(del);
  }
  acts.querySelector('.cancel').onclick = () => {
    gymEditing = null;
    renderGym();
  };
  f.append(acts);
}

$('gymForm').onsubmit = (e) => {
  e.preventDefault();
  saveGymForm(false);
};

// Saves the workout to its day. With next, opens a blank form for the
// next weekday that has no workout yet.
async function saveGymForm(next) {
  const w = gymEditing;
  const muscles = w.muscles.map((m) => ({ muscle: m.muscle, exercises: m.exercises.map((x) => ({ ...x, name: x.name.trim() })) }));
  const names = (m) => m.exercises.map((x) => x.name.toLowerCase());
  const problem = muscles.find((m) => m.exercises.length < MIN_EXERCISES)
    ? `Each muscle needs at least ${MIN_EXERCISES} exercises.`
    : muscles.find((m) => m.exercises.some((x) => !x.name))
    ? 'Give every exercise a name.'
    : muscles.find((m) => new Set(names(m)).size !== m.exercises.length)
      ? 'Each exercise name must be different within a muscle.'
      : '';
  if (problem) return showError(problem);
  const buttons = $('gymForm').querySelectorAll('button');
  buttons.forEach((b) => (b.disabled = true));
  try {
    await api(`/api/gym/plan/${w.day}`, { method: 'PUT', body: { muscles } });
    gymPlan[w.day] = muscles;
    gymDay = w.day;
    gymEditing = null;
  } catch (err) {
    console.error(err);
    showError("Couldn't save the workout — server not reachable.");
    buttons.forEach((b) => (b.disabled = false));
    return;
  }
  showError(null);
  if (next) {
    const after = [...Array(PLAN_DAYS).keys()].map((i) => (w.day + 1 + i) % PLAN_DAYS).find((d) => !gymPlan[d]);
    if (after !== undefined) {
      gymDay = after;
      openGymForm(after);
      return;
    }
  }
  renderGym();
}

async function removeGymDay() {
  const d = gymEditing.day;
  if (!confirm(`Remove the ${FULL_DAYS[d]} workout?`)) return;
  try {
    await api(`/api/gym/plan/${d}`, { method: 'DELETE' });
    delete gymPlan[d];
    gymEditing = null;
  } catch (err) {
    console.error(err);
    showError("Couldn't remove the workout — server not reachable.");
    return;
  }
  renderGym();
}

$('gymFirst').onclick = () => startFrom(gymDay);

/* ---------- Wiring ---------- */


// Replay the entrance animation on the visible tab: slide in from the side we came from.
function animateTab(dx) {
  const pane = $('tab-' + tab);
  pane.classList.remove('enter');
  pane.style.setProperty('--dx', dx + 'px');
  [...pane.children].forEach((c, i) => c.style.setProperty('--i', i));
  void pane.offsetWidth; // restart the animation
  pane.classList.add('enter');
  clearTimeout(animateTab.t);
  animateTab.t = setTimeout(() => pane.classList.remove('enter'), 900);
}

function positionGlide() {
  const b = document.querySelector('#tabbar button.on');
  const g = $('glide');
  if (!b) return;
  g.style.width = b.offsetWidth + 'px';
  g.style.transform = `translateX(${b.offsetLeft}px)`;
  requestAnimationFrame(() => g.classList.add('ready')); // no slide on first paint
}

document.querySelectorAll('#tabbar button').forEach((b) => {
  b.onclick = () => {
    const next = b.dataset.tab;
    if (next === tab) return;
    const dx = (TABS.indexOf(next) - TABS.indexOf(tab)) * 28;
    tab = next;
    document.querySelector('.app').scrollTop = 0;
    render();
    animateTab(dx);
  };
});
$('seg-weekly').onclick = () => {
  if (view === 'weekly') return;
  view = 'weekly';
  render();
  animateTab(-20);
};
$('seg-daily').onclick = () => {
  if (view === 'daily') return;
  view = 'daily';
  render();
  animateTab(20);
};
window.addEventListener('resize', positionGlide);

const shift = (days) => {
  weekStart = addDays(weekStart, days);
  load();
};
// On Progress > Daily the arrows move one day; everywhere else they move one week.
function step(n) {
  if (tab !== 'overall' || view !== 'daily') return shift(n * 7);
  selected = iso(addDays(new Date(selected + 'T00:00'), n));
  const wk0 = mondayOf(new Date(selected + 'T00:00'));
  if (iso(wk0) !== iso(weekStart)) {
    weekStart = wk0;
    load();
  } else render();
}
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('today').onclick = () => {
  weekStart = mondayOf(new Date());
  selected = iso(new Date());
  load();
};

if (isNative) {
  $('server').hidden = false;
  $('server').onclick = changeServer;
}

load();

// Opening animation: the logo draws itself, then the name and a greeting rise in. Tap to skip.
(() => {
  const splash = $('splash');
  const hour = new Date().getHours();
  $('greet').textContent = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  $('wordmark').innerHTML = [...'Daily Pulse'].map((ch, i) => `<span style="--i:${i}">${ch}</span>`).join('');
  const hide = () => {
    splash.classList.add('out');
    setTimeout(() => splash.remove(), 500);
  };
  splash.onclick = hide;
  setTimeout(hide, 2500);
})();

/* ---------- Notifications master switch ---------- */
// Notifications are switched off for now. Set to true to bring back the Control cards
// (hourly reminder and daily notifications). While false, the app cancels anything it scheduled earlier.
const NOTIFICATIONS_ENABLED = false;

/* ---------- Daily notifications (Android, scheduled on the phone, no server needed) ---------- */

(() => {
  const LN = window.Capacitor?.Plugins?.LocalNotifications;
  if (!LN || window.Capacitor.getPlatform() !== 'android') return;
  if (!NOTIFICATIONS_ENABLED) {
    // Clear what an earlier version scheduled on this phone.
    LN.cancel({ notifications: [101, 102, 103].map((id) => ({ id })) }).catch(() => {});
    return;
  }
  $('notifs').hidden = false;

  const DEFAULTS = [
    { id: 101, label: 'Morning', time: '08:00', on: false, title: 'Good morning', body: "A new day. Take a look at today's habits." },
    { id: 102, label: 'Evening', time: '18:00', on: false, title: 'Evening check', body: 'How are your habits going today?' },
    { id: 103, label: 'Bedtime', time: '22:00', on: true, title: 'Daily Pulse', body: "Hey, fill in today's work done." },
  ];
  const KEY = 'dailyNotifs';
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  // Only time and on/off are user settings; wording stays with the app.
  const list = DEFAULTS.map((d) => ({ ...d, ...(saved[d.id] || {}) }));
  const persist = () => localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(list.map((n) => [n.id, { time: n.time, on: n.on }]))));

  async function allowed(ask) {
    let p = await LN.checkPermissions();
    if (p.display !== 'granted' && ask) p = await LN.requestPermissions();
    return p.display === 'granted';
  }

  // Cancel every daily notification, then schedule the ones that are on. Safe to run repeatedly.
  async function apply() {
    try {
      await LN.cancel({ notifications: list.map((n) => ({ id: n.id })) });
      const on = list.filter((n) => n.on);
      if (!on.length || !(await allowed(false))) return;
      await LN.schedule({
        notifications: on.map((n) => {
          const [hour, minute] = n.time.split(':').map(Number);
          return { id: n.id, title: n.title, body: n.body, schedule: { on: { hour, minute }, allowWhileIdle: true } };
        }),
      });
    } catch (e) {
      console.error(e);
      showError("Couldn't schedule notifications.");
    }
  }

  function paint() {
    const box = $('notifRows');
    box.innerHTML = '';
    list.forEach((n) => {
      const row = el('div', 'nrow');
      row.innerHTML = `<span class="nt"><b></b><small></small></span><input type="time" aria-label="Time"><button type="button" class="switch" role="switch" aria-checked="${n.on}" aria-label="On"><i></i></button>`;
      row.querySelector('b').textContent = n.label;
      row.querySelector('small').textContent = n.body;
      const t = row.querySelector('input');
      t.value = n.time;
      t.disabled = !n.on;
      t.onchange = () => {
        if (!t.value) return (t.value = n.time);
        n.time = t.value;
        persist();
        apply();
      };
      row.querySelector('.switch').onclick = async () => {
        if (!n.on && !(await allowed(true))) return showError('Allow notifications for Habits in Android settings.');
        n.on = !n.on;
        persist();
        paint();
        apply();
      };
      box.append(row);
    });
  }

  paint();
  (async () => {
    // First launch: the bedtime reminder is on by default, so ask for permission once.
    if (!saved[103]) {
      await allowed(true);
      persist();
    }
    apply();
  })();
})();

/* ---------- Push reminder (Android only) ---------- */

(() => {
  const Push = window.Capacitor?.Plugins?.PushNotifications;
  if (!Push || window.Capacitor.getPlatform() !== 'android') return; // no plugin in a plain browser
  if (!NOTIFICATIONS_ENABLED) {
    // Tell the server to stop sending the hourly reminder to this phone.
    const old = JSON.parse(localStorage.getItem('reminder') || '{}');
    if (old.token && old.on) {
      api('/api/push', { method: 'PUT', body: { token: old.token, enabled: false, everyHours: old.every || 3, tzOffset: new Date().getTimezoneOffset() } })
        .then(() => localStorage.setItem('reminder', JSON.stringify({ ...old, on: false })))
        .catch(console.error);
    }
    return;
  }
  $('remind').hidden = false;
  $('tab-control').classList.add('has-remind');

  const KEY = 'reminder';
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  const state = { on: !!saved.on, every: saved.every || 3, token: saved.token || '' };
  const persist = () => localStorage.setItem(KEY, JSON.stringify(state));
  const paint = () => {
    $('remindOn').setAttribute('aria-checked', state.on);
    $('remindEvery').value = state.every;
    $('remindEvery').disabled = !state.on;
  };
  const sync = () =>
    state.token &&
    api('/api/push', { method: 'PUT', body: { token: state.token, enabled: state.on, everyHours: state.every, tzOffset: new Date().getTimezoneOffset() } }).catch((e) => {
      console.error(e);
      showError("Couldn't save the reminder — server not reachable.");
    });

  Push.addListener('registration', (t) => {
    state.token = t.value;
    persist();
    sync();
  });
  Push.addListener('registrationError', (e) => {
    console.error(e);
    state.on = false;
    persist();
    paint();
    showError("Couldn't set up push — is google-services.json in the app?");
  });

  async function enable() {
    let perm = await Push.checkPermissions();
    if (perm.receive !== 'granted') perm = await Push.requestPermissions();
    if (perm.receive !== 'granted') {
      showError('Allow notifications for Habits in Android settings.');
      return false;
    }
    await Push.register(); // fires 'registration' with the FCM token, which syncs to the server
    return true;
  }

  $('remindOn').onclick = async () => {
    const next = !state.on;
    if (next && !(await enable())) return;
    state.on = next;
    persist();
    paint();
    sync();
  };
  $('remindEvery').onchange = (e) => {
    state.every = Number(e.target.value) || 3;
    persist();
    paint();
    sync();
  };

  paint();
  if (state.on) Push.register(); // refresh token on launch in case it rotated
})();
