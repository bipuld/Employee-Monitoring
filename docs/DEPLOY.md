# Going live with Neon and Render

## 1. Database: Neon

1. Sign up at neon.com and make a project. Region: **AWS Asia Pacific (Singapore)**.
2. Press **Connect**, switch **Connection pooling** off and copy the connection string.

The free plan gives 100 CU-hours a month, about 400 hours at the smallest size. `DATABASE_RESTS=1` in `render.yaml` lets the database sleep while nobody works. If the hours still run out, Neon stops the project until the next month or until you upgrade. The free plan holds 1 GB, photos and files included.

## 2. Server and portal: Render

1. Sign up at render.com with GitHub.
2. **New > Blueprint**, choose this repository. Render reads `render.yaml`.
3. Type the values it asks for, there and nowhere else:
   - `DATABASE_URL`: the string from Neon
   - `BREVO_API_KEY` and `EMAIL_FROM`: from a free account at brevo.com, for invitations and codes. Both can stay empty, then you copy the invitation links yourself.
4. Apply. The portal opens at the address that Render shows.
5. Keep a copy of the `SECRET_KEY` that Render made. The passwords of connected mailboxes are encrypted with it.

More values can be added under **Environment**: `GROQ_API_KEY` for the assistant, `ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS` for a domain of your own. All are explained in `backend/.env.example`.

### Redis and Celery

`render.yaml` also creates a free Redis (Render calls it Key Value). It holds:

- the **Celery queue**: emails, push messages, alarms, reminders and mailbox checks, run by 8 worker threads inside the server
- the **cache**: dashboard figures, desks, festivals, weather and sign-in limits
- the **live updates** between open portals and apps

If the server was made by hand and not from the Blueprint: **New > Key Value**, plan Free, region Singapore, policy `volatile-lru`. Copy its **Internal URL** into `REDIS_URL` of the server. A workspace can have one free Redis. It keeps nothing on disk, so queued jobs are lost if Redis itself restarts. The server keeps working without it.

Render has no free plan for a separate worker. On a paid plan, add a worker with the same settings that runs `celery -A config worker -B`, and set `WORKER_INSIDE=0` on both. `DATABASE_RESTS` then has to be removed.

What the free plan of Render means:

- It sleeps after 15 minutes without visitors, and the next visit takes about a minute. While it sleeps, the server sends no reminders and reads no mailboxes. Alarms already saved on a phone still ring.
- It blocks the ports of Gmail, so invitations go through Brevo. Emails that staff write in a mailbox connected with a password go through Brevo too, see [Mailboxes](#mailboxes). With **Continue with Google** (below) they go through Google.
- It has no shell.

To leave it, write `plan: 0.5c-512mb` in `render.yaml`. For full speed in the background also remove `DATABASE_RESTS`.

## 3. The first administrator

Run this on your own computer, in `backend`:

```
python live.py setup
python live.py createsuperuser
```

`live.bat` in the main folder opens a window for all of this. It asks for the link from Neon, or only for a new password when a link is saved, and connects. `live.py` is `manage.py` for the live database: `shell`, `query`, `changepassword` and the rest. `python live.py` lists them. `manage.py` itself always means your own computer.

The free plan of Render has no shell on the server. With an API key from [Render](https://dashboard.render.com/u/settings#api-keys) the same window shows the server instead: `live status`, `live logs -f`, `live deploys`, `live restart` and `live deploy`. The link and the key are kept in `backend/.env.live`, which git ignores. The key opens the whole Render account, so keep it to yourself.

A company does not need this: people open the portal and choose *Start a new company*.

## 4. The Android app

GitHub builds the app after every push and puts it under **Releases** as `staff-management.apk`. Open that page on the phone, download and install.

The app contains the address of the live server, written in `.github/workflows/android.yml`. After a move to another address, set it on GitHub under **Settings > Secrets and variables > Actions > Variables** as `API_URL`, then run **Actions > Android app > Run workflow**. Copy the address from Render: it adds letters when a name is already taken, and the plain name can belong to a stranger. The build checks that the server answers there before it publishes the app.

Staff only see the sign-in page. They come in through the invitation: accept it, choose a password, install the app, sign in.

- **Updates.** Each build gets a higher number. Installed apps ask the server when they are opened, and about every six hours while closed, and then say *Update available*. Android decides when exactly the closed app may ask, and always asks the person before it installs.
- **Invitations** have a part for Android and one for iPhone. The Android one has the download link, set in `APP_DOWNLOAD_URL`. The link only works for staff while the repository is public. For a private one, put the file somewhere public and change the value.
- **Signing.** Without a key of your own the app is signed with Expo's public test key, which is good for trying it, not for customers. Make a key once, keep it safe, and add the secrets `ANDROID_KEYSTORE` (the file in base64), `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS`. The key and the file must have the same password. Phones then have to install the app anew one time.
- **Calls on a sleeping phone.** An incoming call lights up the screen and rings over the lock screen, with *Answer* and *Decline*. Only Google can wake a phone whose app is closed, so this needs Firebase, which is free for this:
  1. At [console.firebase.google.com](https://console.firebase.google.com) create a project. Google Analytics is not needed.
  2. Add an **Android app** with the package name `com.staffmanagement.system` and download `google-services.json`.
  3. On GitHub, under **Settings > Secrets and variables > Actions**, add the secret `GOOGLE_SERVICES` with the whole content of that file.
  4. In Firebase, under **Project settings > Service accounts**, press **Generate new private key**. On Render, under **Environment > Secret Files**, add a file named `FIREBASE_KEY` with its whole content. This key is secret: never put it into the repository.
  5. Run **Actions > Android app > Run workflow**, and update the app on the phones.

  New tasks and messages then arrive on closed phones too. Alarms that the phone knows ring without all this. On Xiaomi, Oppo, Vivo and similar phones, also allow *Autostart* and *Show on lock screen* for the app in the phone's settings.

## iPhone

**From the home screen, free.** Staff open the system in Safari, press **Share** and then **Add to Home Screen**. It opens like an app and gives notifications for alarms, messages and calls while it is closed (iOS 16.4 or newer). The website explains it on every iPhone. An alarm is a notification there, it does not go on ringing. It comes from the server, so the server has to be awake: on Render's free plan it sleeps after 15 minutes without visitors.

**As an app from Apple.** This needs a membership of the Apple Developer Program, which is paid yearly.

1. In the Apple developer account, under **Identifiers**, register the app name (bundle ID) `com.staffmanagement.system` with **Push Notifications** and **Time Sensitive Notifications**. If the name is taken, choose another one and set it on GitHub as the variable `IOS_BUNDLE_ID`.
2. In App Store Connect, add a new app with this bundle ID.
3. In App Store Connect, under **Users and Access > Integrations**, make a team key with the role **Admin**. The file can be downloaded once.
4. On GitHub, under **Settings > Secrets and variables > Actions**, add `APPLE_TEAM_ID`, `APP_STORE_KEY_ID`, `APP_STORE_ISSUER_ID` and `APP_STORE_KEY` (the content of the file in base64).
5. Run **Actions > iPhone app > Run workflow**. The app appears in TestFlight, where staff are invited by email or by a public link.
6. On Render, set `IPHONE_APP_URL` to that link. The iPhone button in the invitations then opens it.

In this app the phone keeps the alarms itself, so they also come while the server sleeps. Apple allows no endless ringing: each alarm sounds three times, a minute apart.

## Assistant

The assistant runs on open models through Groq's free plan: `gpt-oss-120b` for text, `whisper-large-v3` for speech and `qwen3.8-27b` for photos. One key is enough for all of them.

1. Make a key at [console.groq.com/keys](https://console.groq.com/keys). No card is needed.
2. On Render, open the service, then **Environment**, and add `GROQ_API_KEY`. Render restarts the server.
3. In Groq's **Data Controls**, switch on **Zero Data Retention**, so that no texts, recordings or photos are kept there.

The limits of the free plan are shown at [console.groq.com/settings/limits](https://console.groq.com/settings/limits). They count for the key, so all companies on the server share them. When the large model has reached its limit, `gpt-oss-20b` takes over, then `qwen3.8-27b`, and after that people are asked to try again later. For many companies, use a paid plan there. `AI_URL`, `AI_MODELS`, `AI_VOICE_MODELS` and `AI_PHOTO_MODELS` switch to another service. With `off` for the last two, the microphone or the camera button is hidden.

Recordings are at most one minute long. Recordings and photos go to Groq to be read and are not stored on this server. `qwen3.8-27b` is a preview model there, so Groq can replace it at short notice; then set `AI_PHOTO_MODELS` to its successor.

Each owner can switch the assistant off for their company, under **Settings > AI assistant**.

## Mailboxes

Staff write their email address and its password, and the server finds the mail server (`backend/inbox/servers.py`). It works with the webmail of a web host (cPanel and others), Zoho, Yahoo, iCloud and Gmail. Yahoo, iCloud and Gmail want an app password instead of the usual one. Microsoft (Outlook, Hotmail, Microsoft 365) no longer takes passwords from other programs, so it does not work.

**Sending where the mail ports are blocked.** With `BREVO_API_KEY` set, the server sends these emails through Brevo. They show the person's name, come from `EMAIL_FROM`, and answers go to the person's own mailbox. To send from the own address instead, authenticate the company's domain at Brevo (Senders, domains, IPs, then Domains) by adding the DNS records it shows. The person's address in the system must be the same as the mailbox. One company can send `RELAY_PER_DAY` emails a day this way, 80 by default, because the free plan of Brevo has 300 a day for everything.

A domain can have webmail and still receive its new mail somewhere else, for example at Google. Then the webmail opens but stays without new emails, and the app says so. The MX record of the domain decides.

### Continue with Google

With this, staff with Gmail or Google Workspace agree on Google's page and write no password. Without it they need an app password. It is set up once, for all companies on this server.

1. Open the [Google Cloud console](https://console.cloud.google.com/) with an administrator account of the company and make a project.
2. **APIs & Services > Library**: enable **Gmail API**. The app sends through it.
3. **Google Auth Platform**: fill in the name and the support email. **Audience**: choose **Internal** if only your own company uses this server. Nothing has to be reviewed then.
4. **Clients > Create client > Web application**. Authorized redirect URI: `https://YOUR-SERVER/api/mail/google/back/`, with the slash at the end.
5. Copy the client ID and the secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on Render.

For companies outside your own organisation the audience has to be **External**. Until Google has reviewed the app, people see a warning and at most 100 people can connect, counted over the whole life of the project. While it is in *Testing*, Google ends each connection after seven days. The review for reading mail includes a security assessment and can take weeks.

## Calls between mobile networks

Two phones on the same Wi-Fi find each other. Between mobile networks there is often no direct way, and the call stays at *Connecting*. A relay solves it. In the [Cloudflare dashboard](https://dash.cloudflare.com/) open **Realtime > TURN**, create a key, and copy its ID and token into `TURN_KEY_ID` and `TURN_KEY_TOKEN` on Render. A relay of your own (coturn) works too: `TURN_URL` and `TURN_SECRET`.

## Every later change

Push to `main`. GitHub runs the tests on PostgreSQL and starts the server the way Render does. Only when that passes, Render puts it live.

## Good to know

- Keep one instance while the worker runs inside the server, or the schedule runs twice.
- Photos and files are kept in the database, so watch its size.
- Make backups of your own with `pg_dump`.
- Calls between some mobile networks need a relay, see below.
