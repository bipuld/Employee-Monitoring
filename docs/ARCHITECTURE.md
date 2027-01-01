# How it fits together

```mermaid
flowchart LR
  P[Web portal<br/>React] -- REST and WebSocket --> D
  M[Phone app<br/>React Native] -- REST and WebSocket --> D
  A[Control panel<br/>/admin/] --> D
  subgraph D[Django]
    R[REST API] --- L[Live updates<br/>Channels] --- J[Background work<br/>Celery]
  end
  D --> DB[(Database)]
  J --> Mail[Email and push]
  J --> W[Weather]
  D --> Box[Company mailboxes<br/>IMAP and SMTP]
  D --> AI[Assistant<br/>optional]
```

## The server, `backend`

| App | Holds |
| --- | --- |
| `core` | Companies, people, roles, sign-in, invitations, notifications, messages, calls, live updates, the look of the control panel |
| `work` | Tasks, group tasks, steps, comments, history, alarms, the overview, the assistant |
| `days` | Bikram Sambat dates, festivals, events, reminders, weather |
| `inbox` | Company mailboxes. No email is stored in the database |

- **Companies stay apart.** Every query starts from the company of the person who asks. Something from another company answers 404, as if it did not exist.
- **Sign-in** gives a short access token and a longer refresh token. A new password signs out all other devices. Ten wrong passwords lock an account for 15 minutes.
- **Live updates.** One WebSocket for each open portal or app. A change in the database sends a small message, and the screens fetch what changed.
- **Background work** is done by Celery threads inside the server process, or by a separate worker with `WORKER_INSIDE=0`.
- **Redis** (`REDIS_URL`) holds the queue, the cache and the live updates. Without it all three live in memory. If it goes down, the cache falls back to memory and jobs run in a thread.
- **Cached figures** are kept for 20 seconds for each person. `core.cache.changed()` drops them when a task or a person of the company changes.
- **A group task** is one task with a part for each person. The group is finished when every part is finished. People who join a company later also get the open tasks for all staff.
- **The assistant** sees no private tasks. It gets an email or a message only when somebody presses its button there, and questions are answered from the tasks that person may see. It only suggests; a person saves. Each company can switch it off.

## Dates

`days/bs.py` and `portal/src/lib/bs.ts` hold the same table of month lengths (`mobile/src/lib/bs.ts` is a copy). Festivals that follow the moon are calculated in `days/festivals.py` and `days/sky.py`. When the government publishes a new year, compare the dates and add the year to `LISTED`.

## The portal and the phone app

Both keep server data in TanStack Query and small local state in Zustand. Company colour: `portal/src/lib/brand.ts` and `mobile/src/lib/theme.ts`.

In the browser the phone app rings only while its tab is open. On a real phone the alarm is handed to Android or iOS and rings with the app closed. That needs a build of the app, Expo Go is not enough. GitHub makes one after every change, see [DEPLOY.md](DEPLOY.md).
