---
name: storymotion-run
description: Launch StoryMotion (API + Vite) on separate ports with a throwaway database and drive it in headless Chrome as Alex Admin / Dana Developer, with screenshots. Use to check a change in the real app (not just tests), or to walk a feature's quickstart in the browser.
---

# Run and drive StoryMotion in a browser

Verified on Windows 11 (Git Bash), Node 24.13.0, local Chrome, 2026-11-13 (005-admin-templates walkthrough).

## 1. Start a separate copy (leave the user's 3018/3019 alone)

The user often has their own `npm run api` (3019) and `npm run dev` (3018) running, possibly on older code. Do not stop them. Start a second copy on 3029/3028 with a scratch data folder, each in the background (`run_in_background: true`), with `< /dev/null`:

```bash
export PATH=/c/Users/Khalil_ABID/AppData/Local/nvm/v24.13.0:$PATH
DATA="<scratchpad>/sm-data"   # a throwaway folder: the user's data/ is never touched
STORYMOTION_API_PORT=3029 STORYMOTION_DATA_DIR="$DATA" STORYMOTION_ALLOWED_ORIGINS=http://127.0.0.1:3028 \
  node server/storymotion-api.cjs > "<scratchpad>/api.log" 2>&1 < /dev/null
```

```bash
STORYMOTION_API_URL=http://127.0.0.1:3029 npx vite --host 127.0.0.1 --port 3028 --strictPort \
  > "<scratchpad>/vite.log" 2>&1 < /dev/null
```

- `STORYMOTION_ALLOWED_ORIGINS` must name the Vite origin, or every POST is refused with `403 csrf`.
- Vite can take ~7 s to listen: check `netstat -ano | grep -E ":(3028|3029) .*LISTEN"` before driving.
- AI features call the real Claude CLI (`claude` on PATH): the style guide takes ~45 s, "Try it with AI" ~1 min, a 4-slide deck ~1.5 min. Run those scripts in the background.
- Stop both servers with TaskStop when done. A new session kills them: restart before retrying.

## 2. Drive it

Write a short `.mjs` script in the scratchpad and import the helpers from this folder (use a `file:///` URL on Windows):

```js
import { launch, signedIn, openBackOffice, clickText, waitText, shot, shotOf, upload, typeInto, deckFrame, slideLook, apiAs, waitGenerated } from "file:///d:/ipresent/.claude/skills/storymotion-run/drive.mjs";
const browser = await launch();
try {
  const alex = await signedIn(browser, "dev-admin");   // own incognito context = own cookie
  const dana = await signedIn(browser, "dev-user");
  await openBackOffice(alex, "Templates");
  await shot(alex, "templates-tab");
  console.log(await apiAs(dana, "/api/templates"));
} finally {
  await browser.close();
}
```

Run it with `SM_OUT=<scratchpad> node script.mjs < /dev/null` and **look at every screenshot** (Read the PNG). A blank frame is a failure.

## Gotchas found the hard way

- **Never start a command with a bare `cat > file`** (no heredoc): it waits on stdin forever. Write files with the Write tool.
- **Shell quoting**: `node -e '...'` breaks on apostrophes, and `\n` / `\W` inside it get mangled. Use the Write/Edit tools for file content.
- **Keys**: puppeteer rejects `"Control+A"`; use `keyboard.down("Control")`, `press("KeyA")`, `up("Control")` (done in `typeInto`).
- **Scrolling**: the back-office scrolls inside a panel, so `window.scrollTo` does nothing. Screenshot elements with `shotOf(handle, name)`.
- **Buttons with icons**: "■ Stop" has an icon character, so match with `endsWith` / `includes`, not equality (see `waitGenerated`).
- **Generation is done** only when the editor's Stop button is gone; status text is not reliable.
- **Slide iframes** (editor stage, template samples) are separate frames: use `deckFrame(page)` / `iframe.contentFrame()` and `window.ipx.go(n)` to change slides.
- **React boolean data attributes** render as `"true"` (e.g. `data-cancel="true"`).
- **Hidden file inputs**: use `upload(page, ".pptx", path)` (it finds `input[type=file][accept*=…]`); no click needed.
- `401 (Unauthorized)` console errors before sign-in are normal (filtered by `signedIn`).

## Test files

`app/storymotion/__tests__/helpers/template-fixtures.ts` builds sample files in memory: `makePptx({ title, themeColors, majorFont, minorFont, masterPicture, thumbnail, slides })`, `storyMotionExport()`, `oleFile()` (password-protected / old .ppt), `tinyPng()`. Write them to the scratchpad from a small `.ts` script run with `node` (import with a `file:///` URL).
