# Ankit's portfolio with a personal AI agent

Hosting: Vercel (free Hobby plan, website and API together). AI: Groq (free plan).
No React and no build step: plain HTML, CSS, JavaScript and a small FastAPI backend.

## Files

| File | What it is | When to edit |
|---|---|---|
| `data/profile.json` | Everything on the page and everything the agent knows | New job, project, skill |
| `agent.py` | The agent's rules (system prompt) and job fit scoring | Change how it answers |
| `app.py` | API: chat, job fit, limits, model fallback | Rarely |
| `web/` | The website: `index.html`, `styles.css`, `app.js` | Change the design |
| `web/assets/` | Your `photo.jpg` and `cover.jpg` | Now |
| `web/resumes/` | Your two resume PDFs | New resume |

## Step 1: add your photo and cover

1. Open your LinkedIn profile, save your photo (or use the original file).
2. Name it exactly `photo.jpg` and put it in `web/assets/`. Square, about 600 x 600.
3. Optional: add `web/assets/cover.jpg`, wide, about 1600 x 700. It shows softly behind your name.
4. To change the chat width, edit `--chat` at the top of `web/styles.css` (30vw means 30%).

Without them the site shows your initials and a gradient banner.
Names are case sensitive: `Photo.JPG` will not work.

## Step 2: check what will become public

- The two PDFs in `web/resumes/` contain your phone number. Anyone with the link can
  download them. To hide it, export copies without the number and use the same file names.
- Read `data/profile.json` once. Confirm your job titles match your official records.
- Your Google numbers (revenue, partner share, risk) will be on a public page.
  Make sure your employer's policy allows it, and remove any that it does not.

## Step 3: get a Groq API key

1. Go to https://console.groq.com/keys and sign in.
2. Create an API key and copy it. Never put it in the code, GitHub or a chat.

## Step 4: test on your computer (optional but recommended)

Needs Python 3.10 or newer. In a terminal, inside this folder:

    python -m venv .venv
    .venv\Scripts\activate            (Mac or Linux: source .venv/bin/activate)
    pip install -r requirements.txt uvicorn python-dotenv
    copy .env.example .env            (Mac or Linux: cp .env.example .env)

Open `.env`, paste your key after `GROQ_API_KEY=`, save, then run:

    uvicorn app:app --reload --env-file .env

Open http://127.0.0.1:8000

## Step 5: put the code on GitHub

With the website (no commands):

1. https://github.com/new , name it `portfolio`, create the repository.
2. Click "uploading an existing file".
3. Drag in the CONTENTS of this folder, so that `app.py` is at the top level.
4. Do not upload `.env` or `.venv`. Commit.

Or with git:

    git init
    git add .
    git commit -m "Portfolio with AI agent"
    git branch -M main
    git remote add origin https://github.com/ak8415129/portfolio.git
    git push -u origin main

## Step 6: deploy on Vercel

1. Sign in at https://vercel.com with your GitHub account (Hobby, free).
2. Add New, then Project, then import `portfolio`.
3. Framework preset should show FastAPI. Leave build settings empty.
4. Open Environment Variables and add `GROQ_API_KEY` with your key.
5. Click Deploy.

If you add or change the key later, redeploy (Deployments, three dots, Redeploy).

## Step 7: check it

- `https://YOUR-SITE.vercel.app/api/health` should show `"ai_configured": true`.
- Ask: "Is he fit for an IoT hardware role?"
- Paste one real job description for each kind of role you want.
- Open it on your phone and tap "Ask my AI".
- Open it in a private window, to confirm it works for people who are not signed in.

## Step 8: share it

Share the short production address (Project, then Domains), for example
`https://ankit-portfolio.vercel.app`. The long per-deployment addresses may ask visitors to log in.
You can rename the address under Settings, then Domains.

Role specific links:

- Software, AI roles: `https://YOUR-SITE.vercel.app/?view=software`
- Data, business analyst roles: `https://YOUR-SITE.vercel.app/?view=data`

For the link preview image, open `web/index.html`, replace `YOUR-SITE.vercel.app`
with your real address, and commit.

Referral message you can copy:

> Hi, I'm looking for [role] opportunities. My portfolio has an AI agent you can ask about
> my work, or paste a job description into to check the fit: [link]. If it looks relevant,
> would you be open to referring me?

## Updating later

Edit the file on GitHub and commit. Vercel redeploys by itself.
To teach the agent something new, add short true sentences to `agent.extra_facts`:

    "extra_facts": ["Notice period: ...", "Open to relocating to: ..."]

Anything there can be repeated to any visitor. JSON needs double quotes and no trailing commas.

## Free plan limits

- The default models are `openai/gpt-oss-120b`, then `openai/gpt-oss-20b` when the first is busy.
- Groq limits requests and tokens per minute and per day. Check yours at
  https://console.groq.com/settings/limits
- The four suggested questions are pre-written, so they use no AI quota.
- The app allows each visitor 8 messages a minute and 60 a day. This is best effort only.
- Vercel's Hobby plan is for personal, non-commercial use, which a portfolio is.
- This code does not store chats or job descriptions. Groq processes them to answer.

## Problems

| Symptom | Fix |
|---|---|
| "The AI agent is not set up yet" | Add `GROQ_API_KEY` in Vercel and redeploy |
| "At its free usage limit" every time | Vercel, then Logs. 401: wrong key. 404 or "decommissioned": set `GROQ_MODELS` to current models from console.groq.com. 429: wait |
| Page stuck on "Loading" | Check `profile.json` is valid JSON, then read the Vercel logs |
| Photo missing | File must be `web/assets/photo.jpg`, lower case |
| 404 on the whole site | `app.py` must be at the top level of the repository |
