# Error Ledger

A study app for Singapore students: log the questions you get wrong, revise them, keep a streak and a study pet alive.

- `index.html`: the whole app (no build step)
- `api/config.js`: tiny Vercel function that gives the page its Supabase URL and anon key from Vercel's environment variables
- `supabase/schema.sql`: run once in Supabase to create the private `ledgers` table
- `dev.py`: run the app on your computer (`python3 dev.py`, then open http://localhost:5173). It reads `.env`
- `.env`: your keys for local use. Never uploaded (see `.gitignore`)
- `BUILD-PROMPT.md`: the full spec for a bigger future version

## Deploy

1. **Supabase → SQL Editor → New query**: paste `supabase/schema.sql` and click **Run**.
2. **Push this folder to GitHub** (a new private repository).
3. **Vercel → Add New → Project →** import the repository.
   - Framework preset: **Other**. Leave Build Command and Output Directory empty.
   - **Environment Variables:**

     | Name | Value |
     |---|---|
     | `SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
     | `SUPABASE_ANON_KEY` | Supabase → Project Settings → API → `anon` / publishable key |
     | `OWNER_EMAIL` | the email you'll log in with (shows the owner-only Test tools) |

   - Click **Deploy**. You get a link like `https://error-ledger.vercel.app`.
4. **Supabase → Authentication → URL Configuration**: set **Site URL** to your Vercel link and add it under **Redirect URLs** too (so confirmation and password-reset emails link back to your app).
5. Open your Vercel link, **Create account**, confirm the email, log in.
6. **Just for you?** Supabase → Authentication → Sign In / Providers → turn off **Allow new users to sign up**. Your account keeps working; nobody else can register.

Never put the Supabase **service_role** key or a Claude API key in Vercel's environment variables for this app: `/api/config` sends its values to the browser.

## Claude features

Notes, Check my work, Read it with Claude and fresh questions need a Claude API key and a small server function. They're switched off in this version, and the app works without them.
