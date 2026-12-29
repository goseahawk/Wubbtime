# wubbtime

A small web app that finds the next rehearsal time that works for the whole band (Kirk, Matt, Tony, Zach and Zack).

1. Open the link and tap your name.
2. Tap the days you're free in the next two weeks, and set your times for each.
3. Once all five of you have answered, the first time everyone is free together for at least an hour and a half shows
   at the top as the **next rehearsal**, with an **Add to calendar** button.

Until then, the top shows the best date so far, marked **Not final**: the first time that works for everyone who
has answered, and who it's still waiting on. If nothing lines up once everyone has answered, it shows the closest
options instead (for example "Everyone but Zach"), so you can sort it out.

All dates and times are Eastern Time, even on a phone set to another time zone.

Everyone's answers are saved in [`data/availability.json`](data/availability.json) in this repo. Every save is a
commit ("Kirk updated their times (free 3 of 14 days)"), so the history shows who changed what, and when.

## Set it up (one time, about 5 minutes)

The app runs on [Vercel](https://vercel.com) for free. Vercel keeps a GitHub key that lets the app save into this
repo; bandmates never see it, and only need the link.

### 1. Make a GitHub key

1. Open <https://github.com/settings/personal-access-tokens/new>.
2. **Token name:** `wubbtime`. **Expiration:** the longest you're comfortable with (when it runs out, saving
   stops until you make a new one: see [Troubleshooting](#troubleshooting)).
3. **Repository access:** *Only select repositories*, then pick `Wubbtime`.
4. **Permissions:** add **Contents** and set it to **Read and write**.
5. Click **Generate token** and copy it (it starts with `github_pat_`).

### 2. Put the app on Vercel

1. Open <https://vercel.com/new> and continue with GitHub.
2. Import `Wubbtime`. If it isn't listed, choose *Adjust GitHub App Permissions* and allow it.
3. Open **Environment Variables** and add two:

   | Key | Value |
   | --- | --- |
   | `GITHUB_TOKEN` | the key you copied |
   | `GITHUB_REPO` | your GitHub name and the repo, like `goseahawk/Wubbtime` |

4. Click **Deploy**.

Vercel gives you a link like `https://wubbtime.vercel.app`. Text it to the band. On a phone,
*Add to Home Screen* makes it open like an app.

## Change the band

Edit [`public/band.config.js`](public/band.config.js): the names, how many days ahead people fill in
(`daysAhead`, 14), the shortest rehearsal worth scheduling (`minHours`, 1.5 hours) and the time zone everything runs on
(`timeZone`, `America/New_York`). Vercel redeploys by itself after you push.

## How it works

| Where | What |
| --- | --- |
| `public/` | The page: plain HTML, CSS and JavaScript, no build step |
| `public/schedule.js` | Works out when everyone is free |
| `api/availability.js` | The Vercel function that reads and saves `data/availability.json` through the GitHub API |
| `data/availability.json` | Everyone's answers |

- A day counts when every member has answered for it and their free times overlap by at least `minHours`. Days
  someone answered for but didn't mark as free count as busy.
- A time today counts only if it hasn't started yet.
- "Today" and "now" come from the Eastern Time clock, not the phone's time zone. Saved times are plain clock times
  ("18:00-22:00") on that clock, and *Add to calendar* pins the event to it, so a phone set to Pacific time shows a
  7 PM rehearsal at 4 PM.
- Answers that are all in the past count as not answered, so after a couple of weeks the app asks everyone again.
- If two people save at the same moment, the second save is retried on top of the first, so nobody's answers are
  lost.
- Saves that only change `data/` don't make Vercel rebuild the site: `ignoreCommand` in `vercel.json` compares
  with the last deployed commit and skips the build only when nothing outside `data/` changed.
- There are no passwords: anyone with the link can change anyone's times. That keeps it simple for the band, and the
  commit history shows every change if something looks wrong.

## Run it on your computer

Needs [Node.js](https://nodejs.org) 18 or newer, and nothing else to install.

```sh
npm run dev   # http://localhost:3000, saving to data/availability.json on your computer
npm test
```

To try it against the real repo instead:
`GITHUB_TOKEN=github_pat_... GITHUB_REPO=goseahawk/Wubbtime npm run dev`.

## Troubleshooting

The app shows these messages at the top of the page:

- **"GitHub rejected the GITHUB_TOKEN"**: the key expired or was deleted. Make a new one (step 1), then in Vercel
  open the project's *Settings → Environment Variables*, edit `GITHUB_TOKEN`, and redeploy (*Deployments*, the
  newest one, *⋯ → Redeploy*).
- **"The GITHUB_TOKEN can't read …"**: the key doesn't include this repo, or lacks *Contents: Read and write*.
- **"Saving isn't set up yet"**: `GITHUB_TOKEN` isn't set in Vercel. Add it and redeploy.
- **"Set a GITHUB_REPO environment variable"**: add `GITHUB_REPO` (like `goseahawk/Wubbtime`) in Vercel and
  redeploy.
