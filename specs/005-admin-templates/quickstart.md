# Quickstart: validate admin-managed templates (005-admin-templates)

## Prerequisites

- Node 24 (`nvm use 24.13.0`), dependencies installed.
- `npm run api` (port 3019) and `npm run dev` (port 3018).
- Sample files: the Capgemini Group PowerPoint template (or any corporate .pptx), and a
  StoryMotion HTML export (Export → HTML from any deck).
- Accounts: **Alex Admin** (`dev-admin`) and **Dana Developer** (`dev-user`).

## Automated

```bash
npm test          # includes templates-*.test.ts
npx tsc --noEmit -p .
```

Covered:
- every template-changing admin route refuses `user` (SC-003);
- migration 4 on 001–004 data, including the `activity_calls` rebuild;
- the readers on fixture files: palette and fonts from a .pptx theme; exact look from a
  StoryMotion export (SC-002); protected, damaged and non-presentation files refused;
- font substitution;
- draft vs published (users keep the published version until "Publish changes");
- conflicts, name uniqueness, the last-visible-template rule;
- the trail entries and merged keyset paging;
- the orphan purge keeps template blobs;
- generation gets the guide by template version, and a deck keeps its look after the template
  changes (SC-004);
- the public list never contains guides, sources or drafts.

## Manual walkthrough

1. **Upload a PowerPoint**: Alex → Back-office → **Templates** → **Upload** → the .pptx. Within
   2 minutes:
   - the draft shows a name, palette, fonts (substitutes marked "substitute for …"), the
     logo, the cover image, the instant sample, and a "Drafting style guide…" status that
     turns into the guide;
   - Dana's picker does not show it.
2. **Adjust**: change the name and an accent colour → the instant sample updates. Set the logo
   to "every slide (corner)", then back to "title and closing slides".
3. **Try it with AI**: generate the 3 sample slides; keep two of them as previews.
4. **Publish**: Dana reloads → the template is in the wizard picker and in the PowerPoint/PDF
   import picker, after the built-ins, with its previews.
5. **Generate**: Dana creates a deck with it: the palette, fonts and logo placement match, and
   the slides follow the guide's rules.
6. **Edit without publishing**: Alex changes the palette and saves → Dana's picker and her
   existing deck are unchanged. **Publish changes** → new decks use the new palette; Dana's
   existing deck still looks as before (open it, regenerate one slide, export to PowerPoint).
7. **HTML upload**: upload the StoryMotion export → palette and fonts match exactly; previews
   are the deck's own slides.
8. **Bad files**: a .docx, a password-protected .pptx and a 60 MB file each get a clear message
   and create nothing.
9. **Hide built-ins**: hide every built-in template → Dana sees only the uploaded one. Try to
   unpublish it → refused ("at least one template must stay available").
10. **Trail**: Activity trail, filtered to templates → upload, saves, publish, publish changes,
    hide and show, and the refused unpublish, with Alex's name and times.
11. **Not for users**: as Dana, `POST /api/admin/templates` from the console → `403`; `GET
    /api/templates` contains no guide or source.
