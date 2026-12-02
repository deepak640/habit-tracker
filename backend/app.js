const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const Habit = require('./models/Habit');
const Log = require('./models/Log');
const DietMessage = require('./models/DietMessage');
const Meal = require('./models/Meal');
const DietProfile = require('./models/DietProfile');
const { cleanMedia, totalsOf, cleanMeal, cleanProfile, contextBlock, askGemini } = require('./diet');
const PushDevice = require('./models/PushDevice');
const GymPlan = require('./models/GymPlan');
const GymLog = require('./models/GymLog');
const { MUSCLES } = GymPlan;
const { messaging } = require('./push');
const { connect } = require('./db');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const app = express();
app.set('trust proxy', 1); // behind Vercel's proxy: use the real client address for rate limits

app.use((req, res, next) => {
  // The Android app and any separately hosted web UI call this API cross-origin.
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,x-app-key',
  });
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
app.use('/api/diet', express.json({ limit: '4mb' })); // photos and voice arrive as base64
app.use(express.json());

// Local convenience: serve the web UI from ../app/public when that folder exists.
// It is absent when only backend/ is deployed (e.g. on Vercel), so this is skipped there.
const uiDir = path.join(__dirname, '..', 'app', 'public');
if (!process.env.VERCEL && fs.existsSync(uiDir)) app.use(express.static(uiDir));

app.get('/', (req, res) => res.json({ ok: true, service: 'habit-tracker-api' }));

// Every /api route needs the database; connect lazily so serverless cold starts work.
app.use('/api', async (req, res, next) => {
  try {
    await connect();
    next();
  } catch (err) {
    next(err);
  }
});

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.get(
  '/api/habits',
  wrap(async (req, res) => {
    res.json(await Habit.find().sort({ order: 1, createdAt: 1 }));
  })
);

app.post(
  '/api/habits',
  wrap(async (req, res) => {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name is required' });
    const order = await Habit.countDocuments();
    const habit = await Habit.create({ name, emoji: req.body.emoji || '✨', order });
    res.status(201).json(habit);
  })
);

app.delete(
  '/api/habits/:id',
  wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'invalid id' });
    await Habit.findByIdAndDelete(req.params.id);
    await Log.deleteMany({ habit: req.params.id });
    res.status(204).end();
  })
);

// Logs for a date range (inclusive): /api/logs?from=YYYY-MM-DD&to=YYYY-MM-DD
app.get(
  '/api/logs',
  wrap(async (req, res) => {
    const { from, to } = req.query;
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
      return res.status(400).json({ error: 'from and to must be YYYY-MM-DD' });
    }
    const logs = await Log.find({ date: { $gte: from, $lte: to } });
    res.json(logs.map((l) => ({ habit: l.habit, date: l.date })));
  })
);

const isoDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Only today can be changed. Allow one day either side: hosts like Vercel run in UTC,
// and a phone can be in any timezone, so the server's "today" can differ by a day.
function isEditableDay(date) {
  const now = new Date();
  const day = (offset) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  return date >= day(-1) && date <= day(1);
}

// Set a check-in on or off: { habit, date, done }
app.put(
  '/api/logs',
  wrap(async (req, res) => {
    const { habit, date, done } = req.body;
    if (!mongoose.isValidObjectId(habit) || !DATE_RE.test(date)) {
      return res.status(400).json({ error: 'invalid habit or date' });
    }
    if (!isEditableDay(date)) return res.status(403).json({ error: 'only today can be changed' });
    if (done) await Log.updateOne({ habit, date }, { habit, date }, { upsert: true });
    else await Log.deleteOne({ habit, date });
    res.json({ habit, date, done: !!done });
  })
);

// ---- Gym plan and progress ----

const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

app.get(
  '/api/gym/plan',
  wrap(async (req, res) => {
    const plans = await GymPlan.find().sort({ day: 1 });
    res.json(plans.map((p) => ({ day: p.day, muscles: p.muscles })));
  })
);

// Set the workout for a weekday: { muscles: [{ muscle, exercises: [{ name, sets, reps }] }] }, one or two muscles.
app.put(
  '/api/gym/plan/:day',
  wrap(async (req, res) => {
    const day = Number(req.params.day);
    const input = Array.isArray(req.body.muscles) ? req.body.muscles : [];
    const muscles = input.map((m) => ({
      muscle: m.muscle,
      exercises: (Array.isArray(m.exercises) ? m.exercises : []).map((e) => ({
        name: String(e.name || '').trim(),
        sets: e.sets,
        reps: e.reps,
      })),
    }));
    const validExercises = (list) =>
      list.length >= 1 &&
      list.length <= 10 &&
      new Set(list.map((e) => e.name.toLowerCase())).size === list.length &&
      list.every((e) => e.name && e.name.length <= 40 && inRange(e.sets, 1, 20) && inRange(e.reps, 1, 100));
    const valid =
      inRange(day, 0, 6) &&
      muscles.length >= 1 &&
      muscles.length <= 2 &&
      new Set(muscles.map((m) => m.muscle)).size === muscles.length &&
      muscles.every((m) => MUSCLES.includes(m.muscle) && validExercises(m.exercises));
    if (!valid) return res.status(400).json({ error: 'invalid workout' });
    await GymPlan.updateOne({ day }, { day, muscles }, { upsert: true });
    res.json({ day, muscles });
  })
);

app.delete(
  '/api/gym/plan/:day',
  wrap(async (req, res) => {
    const day = Number(req.params.day);
    if (!inRange(day, 0, 6)) return res.status(400).json({ error: 'invalid day' });
    await GymPlan.deleteOne({ day });
    res.status(204).end();
  })
);

// Gym logs for a date range (inclusive): /api/gym/logs?from=YYYY-MM-DD&to=YYYY-MM-DD
app.get(
  '/api/gym/logs',
  wrap(async (req, res) => {
    const { from, to } = req.query;
    if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
      return res.status(400).json({ error: 'from and to must be YYYY-MM-DD' });
    }
    const logs = await GymLog.find({ date: { $gte: from, $lte: to } });
    res.json(logs.map((l) => ({ date: l.date, muscle: l.muscle, exercise: l.exercise, set: l.set, reps: l.reps })));
  })
);

// Record reps done for one set: { date, muscle, exercise, set, reps }. reps 0 clears the set.
app.put(
  '/api/gym/logs',
  wrap(async (req, res) => {
    const { date, muscle, exercise, set, reps } = req.body;
    const named = typeof exercise === 'string' && exercise.trim() && exercise.length <= 40;
    if (!DATE_RE.test(date) || !MUSCLES.includes(muscle) || !named || !inRange(set, 0, 19) || !inRange(reps, 0, 100)) {
      return res.status(400).json({ error: 'invalid set' });
    }
    if (!isEditableDay(date)) return res.status(403).json({ error: 'only today can be changed' });
    if (reps) await GymLog.updateOne({ date, muscle, exercise, set }, { date, muscle, exercise, set, reps }, { upsert: true });
    else await GymLog.deleteOne({ date, muscle, exercise, set });
    res.json({ date, muscle, exercise, set, reps });
  })
);

// ---- Diet coach (Gemini) ----

// Personal nutrition data needs the shared app key when APP_KEY is set (header x-app-key).
// With APP_KEY unset the routes stay open, as before, so nothing breaks until the key is added on the host.
function requireKey(req, res, next) {
  const key = process.env.APP_KEY;
  if (!key) return next();
  const sent = String(req.get('x-app-key') || '');
  const ok = sent.length === key.length && crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(key));
  return ok ? next() : res.status(401).json({ error: 'access key required' });
}

// Small best-effort limiter (per server instance): max hits per window per client address.
function limit(max, windowMs) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const id = req.ip || 'x';
    const list = (hits.get(id) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: 'too many requests, slow down' });
    list.push(now);
    hits.set(id, list);
    if (hits.size > 500) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    next();
  };
}

app.use(['/api/diet', '/api/meals', '/api/profile'], requireKey);

const DIET_CONTEXT = 30; // most recent messages sent to Gemini
const asDate = (v) => (DATE_RE.test(String(v || '')) ? String(v) : isoDay(new Date()));
const profileJson = (p) => {
  const o = p ? p.toObject() : {};
  delete o._id; delete o.__v; delete o.key; delete o.createdAt; delete o.updatedAt;
  return o;
};
const mealJson = (m) => ({ _id: m._id, date: m.date, name: m.name, source: m.source, items: m.items, totals: m.totals, createdAt: m.createdAt });

app.get(
  '/api/diet',
  wrap(async (req, res) => {
    const msgs = await DietMessage.find().sort({ createdAt: -1 }).limit(100);
    const ids = msgs.filter((m) => m.card).map((m) => String(m._id));
    const logged = ids.length ? await Meal.find({ messageId: { $in: ids } }) : [];
    const byMsg = new Map(logged.map((m) => [m.messageId, m]));
    res.json(
      msgs.reverse().map((m) => ({
        _id: m._id,
        role: m.role,
        text: m.text,
        createdAt: m.createdAt,
        ...(m.kind && m.kind !== 'text' ? { kind: m.kind } : {}),
        ...(m.card ? { card: m.card, logged: byMsg.has(String(m._id)) ? mealJson(byMsg.get(String(m._id))) : null } : {}),
      }))
    );
  })
);

// Send a message. retry:true drops the last coach reply first and answers the last user message again.
app.post(
  '/api/diet',
  limit(20, 60 * 1000),
  wrap(async (req, res) => {
    if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: 'GEMINI_API_KEY is not set' });
    const date = asDate(req.body.date);
    const media = cleanMedia(req.body);
    if (media.error) return res.status(400).json({ error: media.error });
    const kind = media.audio ? 'voice' : media.image ? 'photo' : 'text';
    const caption = String(req.body.text || '').trim().slice(0, 2000);
    let user;
    if (req.body.retry === true) {
      const last = await DietMessage.findOne().sort({ createdAt: -1 });
      if (last?.role === 'model') await DietMessage.findByIdAndDelete(last._id);
      user = await DietMessage.findOne({ role: 'user' }).sort({ createdAt: -1 });
      if (!user) return res.status(400).json({ error: 'nothing to retry' });
    } else if (kind === 'text') {
      if (!caption) return res.status(400).json({ error: 'text is required' });
      user = await DietMessage.create({ role: 'user', text: caption });
    } // photo and voice messages are saved after the coach answers, with the transcript or caption

    const [recent, profile, meals, plan] = await Promise.all([
      DietMessage.find().sort({ createdAt: -1 }).limit(DIET_CONTEXT),
      DietProfile.findOne({ key: 'me' }),
      Meal.find({ date }),
      GymPlan.findOne({ day: (new Date(date + 'T00:00').getDay() + 6) % 7 }),
    ]);
    const totals = totalsOf(meals.map((m) => m.totals));
    const workout = plan?.muscles?.length ? plan.muscles.map((m) => m.muscle).join(' + ') : '';
    const context = contextBlock({ profile, meals, totals, workout, date });
    const contents = recent.reverse().map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
    if (kind !== 'text') contents.push({ role: 'user', parts: caption ? [{ text: caption }] : [] });

    let out;
    try {
      out = await askGemini({ contents, context, media });
    } catch (err) {
      if (req.body.retry !== true && user) await DietMessage.findByIdAndDelete(user._id); // keep history free of unanswered messages
      return res.status(err.status || 502).json({ error: err.message });
    }
    if (kind !== 'text') {
      const text = kind === 'voice' ? out.heard || 'Voice message' : caption || 'Photo of my meal';
      user = await DietMessage.create({ role: 'user', text, kind });
    }
    const model = await DietMessage.create({ role: 'model', text: out.reply, ...(out.meal ? { card: { ...out.meal, source: kind } } : {}) });
    res.status(201).json({
      user: { _id: user._id, role: 'user', text: user.text, createdAt: user.createdAt, ...(user.kind && user.kind !== 'text' ? { kind: user.kind } : {}) },
      model: { _id: model._id, role: 'model', text: model.text, createdAt: model.createdAt, ...(model.card ? { card: model.card, logged: null } : {}) },
    });
  })
);

// Clears the conversation only; logged meals and goals are kept.
app.delete(
  '/api/diet',
  wrap(async (req, res) => {
    await DietMessage.deleteMany({});
    res.status(204).end();
  })
);

// ---- Meals: only saved when the user confirms a card ----

app.get(
  '/api/meals',
  wrap(async (req, res) => {
    const date = String(req.query.date || '');
    if (!DATE_RE.test(date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
    const meals = await Meal.find({ date }).sort({ createdAt: 1 });
    res.json({ date, meals: meals.map(mealJson), totals: totalsOf(meals.map((m) => m.totals)) });
  })
);

app.post(
  '/api/meals',
  limit(60, 60 * 1000),
  wrap(async (req, res) => {
    const date = String(req.body.date || '');
    const meal = cleanMeal(req.body);
    if (!DATE_RE.test(date) || !meal) return res.status(400).json({ error: 'invalid meal' });
    if (!isEditableDay(date)) return res.status(403).json({ error: 'only today can be changed' });
    const messageId = req.body.messageId ? String(req.body.messageId).slice(0, 40) : undefined;
    const source = ['text', 'voice', 'photo'].includes(req.body.source) ? req.body.source : 'text';
    try {
      const doc = await Meal.create({ date, name: meal.name, items: meal.items, totals: meal.totals, source, messageId });
      res.status(201).json(mealJson(doc));
    } catch (err) {
      if (err.code !== 11000 || !messageId) throw err;
      res.json(mealJson(await Meal.findOne({ messageId }))); // already logged: return it, do not duplicate
    }
  })
);

app.delete(
  '/api/meals/:id',
  wrap(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'invalid id' });
    await Meal.deleteOne({ _id: req.params.id });
    res.status(204).end();
  })
);

// ---- Goals and preferences ----

app.get(
  '/api/profile',
  wrap(async (req, res) => res.json(profileJson(await DietProfile.findOne({ key: 'me' }))))
);

app.put(
  '/api/profile',
  wrap(async (req, res) => {
    const { set, unset, error } = cleanProfile(req.body);
    if (error) return res.status(400).json({ error });
    const update = { $set: set };
    if (Object.keys(unset).length) update.$unset = unset;
    const p = await DietProfile.findOneAndUpdate({ key: 'me' }, update, { upsert: true, new: true, setDefaultsOnInsert: true });
    res.json(profileJson(p));
  })
);

// ---------- Push reminders ----------

// Phone registers (or updates) its FCM token, reminder time and on/off state.
app.put(
  '/api/push',
  wrap(async (req, res) => {
    const token = String(req.body.token || '').trim();
    if (!token) return res.status(400).json({ error: 'token is required' });
    const set = { enabled: req.body.enabled !== false };
    if (Number.isFinite(req.body.tzOffset)) set.tzOffset = req.body.tzOffset;
    if ([1, 2, 3, 4, 6].includes(req.body.everyHours)) set.everyHours = req.body.everyHours;
    await PushDevice.findOneAndUpdate({ token }, { $set: set }, { upsert: true });
    res.status(204).end();
  })
);

// Hit this every minute from an external cron (cron-job.org etc.) with ?key=CRON_SECRET.
// A device is due every `everyHours` hours between 08:00 and 22:00 local, unless all habits are done.
app.get(
  '/api/push/cron',
  wrap(async (req, res) => {
    if (!process.env.CRON_SECRET || req.query.key !== process.env.CRON_SECRET) return res.status(401).json({ error: 'unauthorized' });
    let fcm;
    try {
      fcm = messaging();
    } catch (err) {
      console.error('Firebase init', err.message);
      return res.status(500).json({ error: 'firebase init failed: ' + err.message.slice(0, 120) });
    }
    if (!fcm) return res.status(503).json({ error: 'FIREBASE_SERVICE_ACCOUNT is not set' });

    const now = Date.now();
    const habits = await Habit.find().sort({ order: 1, createdAt: 1 }).lean();
    let sent = 0;
    for (const d of await PushDevice.find({ enabled: true })) {
      const local = new Date(now - d.tzOffset * 60000).toISOString(); // shifted clock, read as UTC
      const day = local.slice(0, 10);
      const hour = Number(local.slice(11, 13));
      if (hour < 8 || hour >= 22) continue; // quiet hours
      if (d.lastSentAt && now - d.lastSentAt.getTime() < d.everyHours * 3600000 - 300000) continue; // 5 min slack so cron jitter doesn't skip a slot

      const done = new Set((await Log.distinct('habit', { date: day })).map(String));
      const left = habits.filter((h) => !done.has(String(h._id)));
      if (!left.length) continue; // nothing pending, no notification
      const notification = { title: 'Keep it up 💪', body: `Tasks you have left: ${left.map((h) => h.name).join(', ')}` };
      try {
        await fcm.send({ token: d.token, notification, android: { priority: 'high' } });
        d.lastSentAt = new Date(now);
        await d.save();
        sent++;
      } catch (err) {
        console.error('FCM', err.code);
        if (err.code === 'messaging/registration-token-not-registered') await d.deleteOne();
      }
    }
    res.json({ sent });
  })
);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'server error' });
});

module.exports = app;
