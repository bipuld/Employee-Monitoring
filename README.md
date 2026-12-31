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

### The first sign-in

- **A company:** open the portal and choose *Start a new company*. You become its owner.
- **An administrator** for `/admin/`: `create-admin.bat`, or

  ```
  cd backend
  venv\Scripts\activate
  python manage.py createsuperuser
  ```

  When exactly one company exists, the administrator also becomes an owner of it.
- **Example data:** `python manage.py seed` fills an empty database with a demo company and prints its sign-ins. It only runs with `DEBUG=1`.

## Who signs in how

| Who | Signs in with |
| --- | --- |
| Owner and administrator | username and password |
| Everyone else | email and password |

Staff cannot register themselves. The owner invites them by email, and the invitation carries their role.

## What it does

- **Companies.** Each has its own staff, tasks, logo, colour, office location and email domain. Nobody sees another company.
- **Tasks** for one person, a few people, a desk or all staff. In a group everyone has a part of their own, so it is clear who has finished, who is blocked and who has not opened it.
- **Alarms** that ring in the portal and in the app until they are answered, with snooze.
- **Desks:** IT manager, ticket reservation, call, messenger and video. Whoever is free takes the work.
- **Nepali calendar** (Bikram Sambat 2000 to 2090) with festivals, public holidays and company events. Everyone is reminded.
- **Overview** for the owner: time, date in both calendars, weather at the office, open and late work, and progress.
- **Messages** with photos, files, voice and video calls.
- **Company mail:** staff with an address at the company's domain read and write their own mail in the app. Nobody else can, the owner included.
- **Assistant** (optional): makes tasks out of a sentence and sums up the day. See `.env.example`.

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
