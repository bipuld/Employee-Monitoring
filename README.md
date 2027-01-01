# Staff Management System

Tasks, alarms, messages, company mail and a Nepali calendar for the staff of any company.

| Part | Made with | Folder |
| --- | --- | --- |
| Server and control panel | Python 3.13, Django 6, Django REST Framework, Channels, Celery | `backend` |
| Web portal | React 19, TypeScript, Vite | `portal` |
| Phone app | React Native, Expo | `mobile` |

## Start on Windows

You need Python 3.13 and Node.js LTS.

1. `setup.bat` installs everything into this folder. Once is enough.
2. `start.bat` starts the server and the phone app and opens the portal.

| Page | Address |
| --- | --- |
| Portal | http://localhost:8000 |
| Control panel | http://localhost:8000/admin/ |
| Phone app in the browser | http://localhost:8081 |
| API, for administrators | http://localhost:8000/api/docs/ |

### With your own commands

Each in its own terminal, in PowerShell:

```
cd backend
python manage.py runserver
```

`manage.py` uses the Python in `backend/venv` by itself. To activate it for `pip` and other commands: `.\venv\Scripts\Activate.ps1` in PowerShell, or `venv\Scripts\activate.bat` in the Command Prompt. PowerShell refuses scripts until you allow them for one window with `Set-ExecutionPolicy -Scope Process Bypass`.

```
cd portal
npm.cmd run dev
```

```
cd mobile
npx.cmd expo start --web --port 8081
```

The portal is then at http://localhost:5173 and shows every change at once.

### On an Android phone

GitHub builds the app after every change. Open **Releases** of this repository on the phone and install `staff-management.apk`. Going live is described in [docs/DEPLOY.md](docs/DEPLOY.md).

### The first sign-in

- **A company:** open the portal and choose *Start a new company*. You become its owner.
- **An administrator** for `/admin/`: `create-admin.bat`, or

  ```
  cd backend
  venv\Scripts\activate
  python manage.py createsuperuser
  ```

  This account runs the whole system from `/admin/`, over all companies. It belongs to none of them, so it does not open the portal or the app.
- **Example data:** `python manage.py seed` fills an empty database with a demo company and prints its sign-ins. It only runs with `DEBUG=1`.

## Who signs in how

| Who | Signs in with |
| --- | --- |
| System administrator (`/admin/`) | username or email, and password |
| Owner | username or email, and password |
| Everyone else | email and password |

Staff cannot register themselves. The owner invites them by email, and the invitation carries their role.

## What it does

- **Companies.** Each has its own staff, tasks, logo, colour, city for the weather and email domain. Nobody sees another company.
- **Tasks** for one person, a few people, a department or all staff. In a group everyone has a part of their own, so it is clear who has finished, who is blocked and who has not opened it.
- **Files and approval.** Tickets, receipts and letters stay with their task, up to 10 MB each. A task can need approval: "Done" then waits until the person who gave it, or a manager, accepts the work or sends it back with what is missing.
- **Alarms** that ring in the portal and in the app until they are answered, with snooze.
- **Departments:** every company starts with IT manager, ticket reservation, call, messenger, video and staff. The owner adds, renames and removes them. Whoever is free takes the work. Only the IT managers have more rights than other staff.
- **Nepali calendar** (Bikram Sambat 2000 to 2090) with festivals, public holidays and company events. Everyone is reminded.
- **Overview** for the owner: time, date in both calendars, weather at the office, open and late work, and progress.
- **Messages** with photos, files, voice and video calls.
- **Company mail:** staff open their own mailbox in the app with its address and password, be it webmail, Gmail, Zoho or another one. The mail server is found by itself. With Google they can also sign in without a password. They write, answer and forward with files, copies and suggested addresses. Nobody else can, the owner included.
- **Assistant** (optional): answers questions about the work, makes tasks out of a sentence, speech, a photo or an email, writes down spoken chat messages, sums up the day and long emails, drafts replies, and corrects or translates a text. It runs on open models with a free key from Groq. See [docs/DEPLOY.md](docs/DEPLOY.md#assistant).

There is no tracking of where staff are.

## Work on the code

```
cd backend && venv\Scripts\python.exe manage.py test --parallel 3
cd portal  && npm run dev        # http://localhost:5173, passes API calls on to port 8000
cd portal  && npm run build      # what port 8000 serves
cd mobile  && npm run typecheck
```

Settings are in `backend/.env`, explained in `backend/.env.example`. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DEPLOY.md](docs/DEPLOY.md).

## Sources

- Holidays of 2083: Nepal Gazette, part 5, volume 75, number 67. Later years are calculated and marked as expected; the owner can move a festival.
- Weather: [MET Norway](https://www.met.no/en), CC BY 4.0. The name has to stay visible.
- Photos behind the weather card: from Wikimedia Commons and free for any use: "Machapuchare from Pokhara" (public domain), and "Early morning light at the top of Poon Hill1", "Kanchenjunga South Peak" and "Cloud touching the tip of the mountain" (CC0).
