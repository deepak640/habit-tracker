# Habit Tracker

A daily habit tracker with weekly and daily progress charts. Check in each day (wake up at 6 AM, DSA practice, workout, or anything you add) and see how the week is going.

The project has two parts:

```
backend/   Node.js + Express + MongoDB API  -> deploy to Vercel
app/       Web UI + Android app (Capacitor) -> talks to the backend over HTTP
```

## Features

- **Dashboard**: pick a day from the week strip, see that day's completion percent, and tick habits off. Each habit shows seven dots for the week and a `n/7` count.
- **Control**: add and remove habits. This is the only place habits are changed. Also holds the reminder settings (see below) and the server address.
- **Diet**: chat with Gemini about your diet. History is kept in the database and the last 30 messages are sent as context. Needs `GEMINI_API_KEY`.
- **Gym**: plan a workout for each day, Monday to Saturday, then tick off sets as you do them.
  - Each day has one or two muscle groups (chest, biceps, triceps, back, shoulders, legs, arms) with at least 3 exercises, each with sets x reps.
  - The add flow only offers days that have no workout yet, can fill several days at once, and can plan the next day. The Add workout button sits below the day card.
  - Each set is shown as a chip. Enter the reps you did; 0 clears the set.
- **Overall**: a Weekly / Daily switch.
  - Weekly: this week's percent, the last 8 weeks as a bar chart, and a bar per habit.
  - Daily: the average of the days so far, the last 14 days as a bar chart, and a day-by-day grid per habit.
  - Gym report: progress for the gym workouts.
- **Reminders**: a push notification (Firebase Cloud Messaging) that lists the habits still pending. Pick how often it repeats from the dropdown on **Control**. It is sent between 08:00 and 22:00 local time and skipped once every habit is done.
- **Only today can be changed.** Past days are visible but locked, and future days are locked. The server enforces this too.
- Tab switches animate. Animations are turned off if the device has "reduce motion" enabled.

## Project structure

```
backend/
  app.js             Express app and API routes
  server.js          Local entry point (listens on a port)
  db.js              MongoDB connection (cached for serverless) and first-run seed
  api/index.js       Vercel entry point
  vercel.json        Routes every request to api/index.js
  push.js            Firebase Admin messaging (push reminders)
  models/            Habit, Log, GymPlan, GymLog, DietMessage and PushDevice schemas
  .env.example       Environment variables
app/
  public/            Web UI: index.html, style.css, app.js, config.js
  capacitor.config.json
  android/           Android project
```

## Run it locally

You need Node.js and MongoDB.

```bash
# 1. database (from the project root; creates the data folder if needed)
mkdir -p .data
mongod --dbpath .data

# 2. backend (in another terminal)
cd backend
npm install
npm start
```

Open http://localhost:3000. The backend also serves `app/public` when running locally, so this is the whole web app. On first run it creates three habits: Wake up at 6 AM, DSA practice and Workout.

`npm run dev` restarts the server when files change.

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `MONGO_URI` | `mongodb://127.0.0.1:27017/habit-tracker` | MongoDB connection string |
| `PORT` | `3000` | Port for local runs |
| `GEMINI_API_KEY` | none | Google AI Studio key for the Diet chat |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.6-flash` | Comma-separated models, tried in order when one is overloaded, missing or slow |
| `FIREBASE_SERVICE_ACCOUNT` | none | Firebase service account JSON on one line, for push reminders |
| `CRON_SECRET` | none | Long random string; the external cron calls `/api/push/cron?key=<this>` |

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `GET` | `/api/habits` | List habits |
| `POST` | `/api/habits` | Create a habit: `{ "name": "Read" }` |
| `DELETE` | `/api/habits/:id` | Delete a habit and its history |
| `GET` | `/api/logs?from=YYYY-MM-DD&to=YYYY-MM-DD` | Completed check-ins in a date range |
| `PUT` | `/api/logs` | Check in or out: `{ "habit": "<id>", "date": "YYYY-MM-DD", "done": true }` |
| `GET` | `/api/gym/plan` | Gym plan for all weekdays |
| `PUT` | `/api/gym/plan/:day` | Set a weekday's workout (`0` = Monday ... `6` = Sunday): `{ "muscles": [{ "muscle": "chest", "exercises": [{ "name": "Bench press", "sets": 3, "reps": 10 }] }] }` |
| `DELETE` | `/api/gym/plan/:day` | Remove a weekday's workout |
| `GET` | `/api/gym/logs?from=YYYY-MM-DD&to=YYYY-MM-DD` | Gym sets done in a date range |
| `PUT` | `/api/gym/logs` | Record reps for one set: `{ "date", "muscle", "exercise", "set", "reps" }`. `reps` 0 clears it |
| `GET` | `/api/diet` | Diet chat history |
| `POST` | `/api/diet` | Send a message, get the Gemini reply |
| `DELETE` | `/api/diet` | Clear the chat history |
| `PUT` | `/api/push` | Register a phone: FCM token, reminder interval and on/off |
| `GET` | `/api/push/cron?key=CRON_SECRET` | Send due reminders. Call it every minute from an external cron such as cron-job.org |

`PUT /api/logs` returns `403` for any day other than today. It allows one day either side of the server's date, because Vercel runs in UTC and a phone can be in any timezone.

There is no login. Anyone who knows the URL can read and change the data, so keep the link to yourself.

## Push reminders

1. Create a Firebase project, add the Android app, and put its `google-services.json` in `app/android/app/` (it is not tracked by git).
2. Generate a service account key and set it as `FIREBASE_SERVICE_ACCOUNT` (single-line JSON).
3. Set `CRON_SECRET` and have an external cron call `GET /api/push/cron?key=<CRON_SECRET>` every minute. Vercel cron on the free plan is too coarse for this.

## Deploy the backend to Vercel (live link)

Vercel cannot run MongoDB, so you need a hosted database.

1. **Create a MongoDB Atlas database.** Make a free cluster at https://www.mongodb.com/atlas, create a database user, and under *Network Access* allow `0.0.0.0/0` (Vercel's IP addresses change). Copy the connection string and add a database name, for example `.../habit-tracker?retryWrites=true&w=majority`.
2. **Push this project to GitHub.**
3. **Import it in Vercel** (https://vercel.com/new):
   - Set **Root Directory** to `backend`.
   - Add an environment variable `MONGO_URI` with the Atlas connection string.
   - Deploy.

   Or with the CLI: `cd backend && npx vercel`, then `npx vercel env add MONGO_URI` and `npx vercel --prod`.
4. **Check it.** Open `https://<your-project>.vercel.app/api/health` (should show `{"ok":true}`) and `/api/habits` (should list your habits).

## Android app

The app loads the UI from `app/public` and calls the backend.

### Point it at your backend

Edit `app/public/config.js`:

```js
window.APP_CONFIG = { apiUrl: 'https://<your-project>.vercel.app' };
```

If `apiUrl` is empty, the app uses `http://10.0.2.2:3000` on the emulator (your computer's local backend). On a real phone with a local backend, open **Control**, tap **Server** and enter `http://<computer-ip>:3000`. A URL entered there overrides `config.js`.

If the app cannot reach the server it shows a red message at the top with the address it tried, and tapping it lets you change the address.

### Build

You need the Android SDK and **JDK 21** (the Capacitor Android build does not work with other JDK versions).

```bash
cd app
npm install
npx cap sync android          # run again after any change in app/public
cd android
JAVA_HOME=/path/to/jdk-21 ./gradlew assembleDebug
```

The APK is written to `app/android/app/build/outputs/apk/debug/app-debug.apk`. You can also run `npm run open` in `app/` and build from Android Studio.

## Notes

- Dates are stored as local `YYYY-MM-DD` strings, one `Log` document per completed habit and day. Unchecking deletes the document.
- Weekly percent is out of a full 7 days, so a new week starts at 0% and fills as you check in.
- `capacitor.config.json` allows plain `http` so the app can reach a local server. Once you use an `https` backend you can turn that off.
