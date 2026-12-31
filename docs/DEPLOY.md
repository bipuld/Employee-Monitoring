# Going live with Render and Neon

One server process is enough for a small company, and needs no Redis.

1. **Neon:** make a project and copy the connection string. Use the direct one, without `-pooler`.
2. **Render:** New > Blueprint, choose this repository. `render.yaml` describes the service.
3. Render asks for the values that are not in the code. Type them there, never into a file:
   - `DATABASE_URL`: the string from Neon
   - `BREVO_API_KEY` and `EMAIL_FROM`: for invitations and codes. Render's free plan blocks the usual mail ports, so an email service that works over HTTPS is needed.
   - `ANTHROPIC_API_KEY`: optional, for the assistant
4. Render makes `SECRET_KEY` itself. Keep a copy of it, mailboxes are encrypted with it.
5. When it is up, open the service's Shell and run `python manage.py createsuperuser`. Where there is no Shell, run the same on your own computer with `DATABASE_URL` set to Neon for that one command.

## Good to know

- A free service on Render sleeps when nobody uses it. While it sleeps there are no reminders, late notices or weather. For daily work choose a plan that stays on.
- Keep one instance. More than one needs `REDIS_URL`.
- Photos and files are kept in the database, so watch its size.
- Neon keeps a short history. Make backups of your own with `pg_dump` as well.
- Calls between some mobile networks need a TURN server: `TURN_URL` and `TURN_SECRET`.
- Phone app: put the address of the server into `mobile/src/lib/config.ts` through `EXPO_PUBLIC_API_URL`, then build it.
