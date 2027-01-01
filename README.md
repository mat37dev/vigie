# Vigie

Vigie is an open-source tech watch engine. A watch is described by a pack, a set of YAML files that lists the sources to follow. Vigie collects the items those sources publish, lets the members of a team sort them in a private inbox, and publishes the result.

Of each collected item, Vigie keeps only the title, the link, the date, the source and the short excerpt given by the feed. The excerpt stays private and is never shown on public pages.

[Version française](README.fr.md)

## The watch cycle

```
define -> sources -> collect -> qualify -> publish -> readjust
   ^                                                      |
   +------------------------------------------------------+
```

1. Define the subject of the watch and the question it answers.
2. List the sources worth following.
3. Collect their items from feeds and official APIs.
4. Qualify each item: keep, discard, or note why it matters.
5. Publish what was kept.
6. Readjust the subject and the sources from what the watch showed.

## Status

Early development. Phase 1, collection, is in place: the Salesforce watch is collected several times a day and sorted in the private inbox. The site is live at https://vigie-tech.vercel.app; its public pages come with the next phase.

## Packs

A watch is described by a pack: a folder of two YAML files under `packs/`. [packs/README.md](packs/README.md) explains every field, how terms match, how to exclude noise, what the collector reads and how to check a pack before opening a pull request, with a small example.

The `terms` of a pack say which entries to keep. An optional `exclude` list, in `pack.yml` for every source or on one source in `sources.yml`, says which to reject. It follows the same matching rules and always wins, also for a source that takes everything (`filter: all`): the entry stays out of the inbox.

## Run it locally

You need Node.js 22 or later.

```
npm install
cp .env.example .env
npm run dev
```

Fill in `.env` first (see the comments in `.env.example`). Next.js reads it, and so do the command-line scripts (`db:migrate`, `collect`, `packs:check`, `packs:refilter`, `items:rehash`, `items:relang`, `user:create`): they load `.env` from the current directory when it exists. A variable already set in the environment takes precedence over the file. In CI and on a host there is no `.env` and the variables come from the environment.

The site is then available at http://localhost:3000, which redirects to `/fr`. The English version is at `/en`.

Checks:

```
npm run lint
npm run typecheck
npm test
npm run packs:validate
npm run build
```

## Running the collector

The collector reads the packs in `packs/`, fetches every source and stores what is new. It needs `DATABASE_URL`, in the environment or in `.env`, and a migrated database. For a hosted Postgres that supports it, put `sslmode=verify-full` in the connection string: the `pg` driver warns that `sslmode=require` will change meaning.

```
npm run db:migrate
npm run collect
```

`db:migrate` can run from several places at once (your machine, the scheduled collection, the host's build): each run takes a lock in the database and a second one waits for the first. That lock needs a direct connection, not one through a connection pooler in transaction mode. A Neon pooled address (`…-pooler.…neon.tech`) is turned into the direct one automatically; for another provider whose `DATABASE_URL` goes through a pooler, set `MIGRATION_DATABASE_URL` to the direct address. The command prints which connection it used.

It prints one line per source (entries read, new items, links another source of the pack had already given (duplicates), entries already known, entries dropped because they cannot be used, errors) and exits with an error only when the run itself failed or every source failed; a source that is down is reported and does not stop the others. Running it twice in a row inserts nothing the second time. Entries published more than 14 days before the previous successful run of their source (before now, on a first run) are ignored.

Each run also tidies the database: items the terms set aside are deleted after 90 days, and so are the sessions past their expiry and the sign-in counters left untouched for a day. An item nobody sorted within 60 days expires: it leaves the inbox and its excerpt is deleted for good. Its link stays known, so a source giving it again does not bring it back. An item put back in the inbox has 60 days again. The excerpt of an item a member discarded is deleted for good 90 days after the discard; the item itself stays, for the counts and so that its link stays known. The excerpt of a kept item is not touched.

Two related commands need no database: `npm run packs:validate` checks the pack files, and `npm run packs:check -- <pack>` queries every source of a pack live and shows what a first collection would store.

After changing the terms, the exclusions or the axes of a pack, `npm run packs:refilter -- <pack>` shows how the items already stored would change (a dry run: it writes nothing); with `--apply` it writes the changes. It needs the database. See [packs/README.md](packs/README.md#changing-the-terms-or-the-axes).

After updating to a version that compares links differently (it now ignores `http` or `https`, `www.` and more tracking parameters), `npm run items:rehash` shows how many stored items would get a new fingerprint and which ones are the same link stored more than once (a dry run: it writes nothing); with `--apply` it writes the changes and merges those items. Run it once the new version is the one that collects. It needs the database. See [packs/README.md](packs/README.md#links-stored-more-than-once).

The language of an item, French or English, is read from its title and its excerpt, and is the one of its source in doubt (see [packs/README.md](packs/README.md#the-language-of-an-item)). `npm run items:relang` shows which stored items would change language under the current rules (a dry run: it writes nothing); with `--apply` it writes the changes. Run it once after updating from a version that gave every item the language of its source. It needs the database.

Besides feeds, a source can read the filings of a company with the US Securities and Exchange Commission (`type: sec-filings`, see [packs/README.md](packs/README.md#sec-filings)). The SEC asks automated clients to name a contact, so these sources need `SEC_CONTACT`, an e-mail address or a web address where the people who run the collection can be reached; without it they fail with `SEC_CONTACT is not set` and the other sources are collected as usual.

A source can also watch the daily close of a US share (`type: stock-move`, see [packs/README.md](packs/README.md#stock-move)): a day whose close moved by at least a threshold, 5 % by default, becomes an item to triage, with the change and the date. The prices come from Yahoo Finance, free and without a key; there is no live price display.

A source can also follow a Hacker News search (`type: hn-search`, see [packs/README.md](packs/README.md#hn-search)): the newest stories matching the query, optionally with a minimum of points, read from the official Hacker News search service, free and without a key.

### On a schedule

`.github/workflows/collect.yml` runs the collector four times a day (at 08:17, 12:17, 16:17 and 20:17 UTC) and can be started by hand from the Actions tab or with `gh workflow run Collect`. It applies pending migrations first, and its run summary lists every source. The job runs in a GitHub environment named `collect`, which holds the connection string. To use it in your own copy of the repository, create that environment, open it to the `main` branch only, so that a workflow started from another branch can never read the production database, and add the secret to it:

```
gh api -X PUT repos/<owner>/<repo>/environments/collect -F "deployment_branch_policy[protected_branches]=false" -F "deployment_branch_policy[custom_branch_policies]=true"
gh api -X POST repos/<owner>/<repo>/environments/collect/deployment-branch-policies -f name=main -f type=branch
gh secret set DATABASE_URL --env collect
gh secret set CRON_SECRET --env collect
gh variable set SITE_URL --env collect
```

(or Settings → Environments → New environment, with "Selected branches" set to `main`). If a pack has a `sec-filings` source, add the contact the same way (`gh secret set SEC_CONTACT --env collect`): as a secret, it stays out of the public run logs. `CRON_SECRET`, with the same value as on the host, and `SITE_URL`, the address of the site, let the run refresh the public pages when it ends (see [The cache of the public pages](#the-cache-of-the-public-pages)); without them it warns and nothing else changes.

No run is planned between 03:00 and 08:00 UTC: YouTube's channel feeds are often down at that time (from December 17 to 31, 2026, every run between 06:00 and 08:00 UTC got HTTP 503 from them). If the outage moves to other hours, another run of the day collects the videos.

GitHub treats scheduled runs as best effort: it may delay or skip many of them, and it disables scheduled workflows after 60 days without activity in the repository. A run asked for by hand is not skipped, so the site keeps a minimum itself: on Vercel, a cron job (`vercel.json`) calls `/api/cron/collect` each morning between 09:00 and 10:00 UTC, and the route starts the workflow when the last successful collection (one that finished with at least one source read) is more than 12 hours old. With these times, it mostly replaces a morning run that GitHub skipped. It needs two environment variables on the host:

- `CRON_SECRET`: a random string of at least 16 characters. Vercel sends it with each cron call; any other call is refused. The collection sends it too, to refresh the public pages.
- `GITHUB_DISPATCH_TOKEN`: a fine-grained personal access token (GitHub → Settings → Developer settings → Fine-grained tokens) limited to this repository, with the single permission *Actions: Read and write*, which lets it start workflows and nothing else. Give it an expiry date and note it, so it can be renewed in time.

Without them, the route answers with an error and nothing else changes: the GitHub schedule keeps running. `GITHUB_REPOSITORY` (`owner/name`) is optional, for a copy of the repository under another name. The sources page of the private area shows when the last collection ran and warns when none ran for more than a day.

A source that fails 5 times in a row is then tried once a day at most, until a success. The wait is 25 hours rather than 24, so each attempt comes later in the day than the one before: a feed that is only down at certain hours is not tried at those hours for ever. A source left alone at a run is `skipped` in the run summary: it counts neither as read nor as failed. Changing the address of a source in its pack, or putting it back, makes the next run try it.

A site that answers 429 or 503 with a `Retry-After` header is not failing, it asks to wait: the source is `postponed` in the run summary and on the sources page, counts neither as read nor as failed, and is left alone until the time given. The wait is two hours at most, whatever the header says, so it never costs the next planned run. A value that cannot be read, or in the past, is an ordinary failure. A source postponed again and again is not read either: it is down after two days, and its attempts are spaced, like any other.

The collector keeps the `ETag` and `Last-Modified` of the last answer whose items it stored, and sends them back. A site that answers 304 has nothing new: the source is `unchanged` in the run summary, which counts as read, with no entry. A feed is still read in full when the settings of the source or what the pack filters with (`terms`, `exclude`, `axes`) changed, after `packs:refilter --apply`, and at the first run of each day (UTC), in case a site wrongly answers that nothing changed. Share prices are always read in full.

Any Postgres reachable from GitHub works; the free tier of a hosted Postgres is enough. Use a separate database or branch for local development, so that tests of new sources never reach the data of the live site.

On your own server, `npm run collect:schedule` does the same without GitHub: it collects once at start, then at the times of `COLLECT_TIMES` (UTC, 08:17, 14:17 and 20:17 by default; this scheduler is punctual, so three runs a day are enough), and keeps running. The `scheduler` service of [Docker Compose](#self-hosting-with-docker-compose) uses it.

## Sign in

Sign-up is closed: accounts are created from the command line by someone with access to the database. Set `DATABASE_URL` and `BETTER_AUTH_SECRET` (at least 32 characters) in `.env` or in the environment, then apply the migrations:

```
npm run db:migrate
```

Write the password to a file outside the repository (never on the command line), for instance `~/vigie-password.txt`, and create the user. In a POSIX shell:

```
export USER_EMAIL=you@example.com
export USER_NAME="Your Name"
export USER_HANDLE=your-github-handle
export PASSWORD_FILE=~/vigie-password.txt
npm run user:create
```

These variables can also go in `.env`, with the full path of the password file (`~` is not expanded there). In PowerShell:

```
$env:USER_EMAIL = "you@example.com"
$env:USER_NAME = "Your Name"
$env:USER_HANDLE = "your-github-handle"
$env:PASSWORD_FILE = "$HOME\vigie-password.txt"
npm run user:create
```

The password must be 12 to 128 characters long. The handle is the member's GitHub login, matched against the `owner` of the sources; it is stored in lower case and must be unique. Delete the password file afterwards. The login page is at `/fr/login` and `/en/login`. Once signed in, a member changes their password on the account page (`/<locale>/app/account`, "Account" in the header): the current password, then the new one twice, with the same length rule; their other sessions are signed out.

Sign-in attempts, and attempts to change one's password, are each limited to 5 per 300 seconds, counted per client address. By default the address is read from the `X-Forwarded-For` header and trusted only when it holds a single address, which is reliable on a host that overwrites the header (Vercel does). Behind any other proxy, set `TRUSTED_PROXIES` before exposing the site (see [Self-hosting settings](#self-hosting-settings)). Set `BETTER_AUTH_URL` to the origin the site is served from.

## The inbox

Signing in opens the "Today" page (`/<locale>/app/today`), first in the header with the number of new items to sort: what there is to do in the member's packs (those where they own a source, or every pack when they own none). Today: sort the new items (those waiting for more than 4 days are counted apart, and those that expire within 7 days are announced), cross-check the kept sheets whose "cross-checked" criterion is not ticked, and review the sheets other members asked about. This week: publish the weekly digest, among today's tasks from Thursday. Also this week, when needed: look at the sources, in one task for all those that were not read for 2 days or more and those of the official feed that have gone silent (see below). Later: readjust the sources a month after the last readjustment (the `readjusted` date of `pack.yml`). Each task has its button to the right page, and a done task is ticked and greyed. Beside them: how many items the member sorted each day of the week, what each member did this week (see below), the state of the watch (the last collection, in red after 26 hours without one, failing sources, kept items, published digests) and the routine.

"The team this week" counts, for each member and over all the packs, the items sorted (kept or discarded, each one of a bulk discard included), the sheets written, the reviews done and the articles published, from Monday to Sunday in Paris time, like the digests. The members are in the order of their names. An item that expired or went back to the inbox is not counted, a sheet counts the week it was first written, whoever edits it later, and an article counts for the member who started it, the week it was published. The work of a deleted account is not shown.

The sources page lists every source with its state, the ones to look at first: **down** (not read once for 2 days or more, with at least two failures in a row), **silent** (it answers but gave no new link for 60 days, or none at all two weeks after its first reading), then those whose last attempt failed, then those **postponed** by their site (see [On a schedule](#on-a-schedule)). It also shows the failures in a row and the date of the last item that passed the filter. A feed whose links are all set aside by the terms, or duplicates, is not silent: a note under the date says so. The sources quiet by nature (filings, stock moves, Hacker News searches) are never called silent. Above the tables, a chart shows the last 30 collections, all packs together: the sources that failed, those that were read and the new items, each on its own scale, so that one failure among sixty sources stays visible. A dashed line marks more than 26 hours without a recorded collection; one that is cut short is not recorded.

Once signed in, each member sorts the items of a pack in the inbox: open an item from its title, then discard it or leave it for later (a discard can be undone for ten minutes). Each member has their own read status: an item becomes read when you open it from its title, and a button marks it read or unread by hand. Unread items carry a yellow dot, the count says how many are left, and the "Unread" filter shows only those. "Mark these as read" marks the items of the page you are looking at read, for you only, and can be undone for ten minutes. The undo bar can be closed; when the item changed in the meantime (put back in another tab, for instance), it says there is nothing left to undo. "My sources" keeps only the sources you own. When other sources of the pack brought the same link, the item says "Also seen in" with their names, in the inbox and on its page; the "Relayed" filter keeps only those items, a sign that the news matters. Each item shows its format, as a word with an icon and a colour: article, video, podcast, release, filing or market move. The collector reads it from the link (YouTube, Vimeo, Apple Podcasts, Spotify episodes, GitHub releases, release notes, changelogs), from the audio or video files the feed attaches, and from the source type; an item added by hand gets it from its link. When the view holds more than one format, a filter shows each with its count, such as "Videos (7)". The search field finds the items whose title or excerpt holds every word typed, ignoring case and accents as the pack terms do; it stays in the address with the other filters. On a computer, keyboard shortcuts sort faster: j and k move from item to item, o or Enter opens it, g keeps it, x discards it, m marks it read or unread, u undoes, 1 to 4 say why the last discard was made and ? shows the list; s selects the item, Shift with j or k extends the selection and Shift with x discards it. They never fire while you type in a field, and the help ("Keyboard shortcuts") can turn them off on this browser.

To sort several items at once, tick their boxes, or the one above the list for the whole page, then "Discard selected". A selection stops at the page shown: another page, search or filter starts from an empty one. "Discard all from this source", on each item, discards every item of its source still to triage, on every page and whatever the search and the filters. It first says how many that is, and discards only the items it counted: one collected in the meantime stays in the inbox. A single undo, for ten minutes, brings the whole batch back, except the items another member has decided on since. The items added by hand come from anywhere, so they have no such button.

After a discard, of one item or of many, the undo bar also asks why: off-topic, redundant, shallow or outdated, with a button or the keys 1 to 4. It is optional and never waited for: the discard is already done, and the next key goes on sorting. The reason goes on every item of the discard; pressing it again takes it back, and so does the undo. Only members see the reasons, on the readjustment page.

For a source without a feed (a LinkedIn post, a search result), "Add a link" puts an item in the inbox by hand: the link, its title (which a button can read from the page), where you found it, its language, the pack and optionally the axis. An address already stored in the pack is reported rather than added twice, except one the terms had set aside or that had expired, which comes back to the inbox; the item is shown with the source name you typed and counted under the pack's "Added by hand" source on the source health page.

To keep an item, choose "Keep": it opens the item's qualification sheet, with a summary of three lines at most, the six criteria of the reliability grid and their score out of 6, the impact and why, the pack axis it feeds, tags and cross-check links. Each error is shown next to its field without losing what you typed; once saved, you are back at the same place in the inbox and the item has left it. The sheet stays at the same address (`/<locale>/app/items/<id>`): there you can edit it, or put the item back in the inbox with its sheet.

The "Retained" page lists the kept items of a pack, the last kept first, with their score, impact, axis, tags, summary and who kept them. It filters by axis, tag, item language, sheet author and period (last 7 or 30 days); the filters stay in the address, so a view can be shared. Its search field also looks in the summary of the sheet. From there you can edit a sheet, or put the item back in the inbox, and come back to the same view.

For a second opinion, ask for a review at the bottom of a kept item's sheet, with an optional note: the other members see the count in the header and the sheet under "To review" on the "Retained" page, mark the review done with an optional note, and the history stays on the sheet. When the pack has a Discord webhook (see below), a message tells the channel that a review was asked, then that it was done.

The "Digests" page writes the weekly digest of a pack. "Start this week's digest" creates a draft in the chosen language, prefilled with the items kept during the current week (Monday to Sunday, Paris time), grouped by axis: each with its title, linking to its public page, and its summary. Members rewrite the Markdown text (with a preview), reorder or remove the cited items, then publish. A week has one digest per language. Editing a published digest is a correction: the public page shows its date.

To announce digests and reviews on Discord, create a webhook in the channel's settings (Integrations, Webhooks) and set its address in `DISCORD_WEBHOOK_URL_<PACK>`, the pack id in capitals with underscores (`DISCORD_WEBHOOK_URL_DESIGN_WEB` for `design-web`). When a digest of that pack is published (not when it is corrected), Vigie posts its title, the pack's name and the link to its public page, with mentions disabled. Only `https://discord.com/api/webhooks/…` (or `discordapp.com`) addresses are used. The post comes after publishing and gives up after 5 seconds: if it fails, the digest stays published, the member sees a notice, and the server log says why without the address. The same webhook receives a message when a member asks for a review and when another one marks it done (not when a request is withdrawn): the title of the item, the name of the member and the link to the sheet, which asks to sign in, in the language the member uses the site in. The notes of the review and the excerpt are never in it. It is posted after the answer to the member, who does not wait for it; a failure is only written to the server log, and nothing is sent again. The address is a secret: put it in the host's settings, never in the repository.

The "Articles" page is for long-form articles, in French or in English. Start one with a title and a language: its slug, the end of its public address, is made from the title (numbered if the pack already has it) and can be changed until it is published, then stays fixed. On its page, write the Markdown text (with the same preview as digests) and cite retained items of the pack: search them by title, then reorder or remove them. A draft is saved or published; editing a published article is a correction, dated on its public page.

Two members can edit the same article, digest or sheet. When one saves from a version the other has saved over since, the save is refused: the form keeps what was typed, says who saved the newer version and when, and shows what differs in it. The member then takes that version (what they typed stays in the browser as a draft) or replaces it with their text. A member who works alone never sees this, even with two tabs open. The name is only shown in the private area.

The source health page links to the readjustment table (`/<locale>/app/sources/readjustment`): for each source of a pack, over the last 30 or 90 days, the entries collected, those the terms set aside, the misses of the filter that members found (see below), the links another source of the pack also brought ("Shared": close to the collected count, the source adds little of its own), the items discarded and kept (by the date of the decision), those that expired because nobody sorted them within 60 days (by the date they left the inbox), and the retention rate, kept divided by kept and discarded, as on the method page: an expired item was never judged, so it stays out. Two more columns grade the items kept over the same window: the average score of their sheets on the reliability grid (out of 6) and the share of high impacts, each with the number of sheets it stands on, since a source can have 6 out of 6 on its only kept item. The lowest rates come first and each column can be sorted; a source with at least 10 entries collected and a rate below 10 % is marked "Low yield". Above the table, a chart draws the retention rate of each source as a bar, in the same order, with the number of sorted items it stands on and the 10 % threshold as a line; the sources with nothing sorted in the window have no rate and are listed under it. Removed sources keep their history, and the links added by hand count as one source. The page says exactly how each column is counted. Under it, two tables cover the same window: why the items of each source were discarded (off-topic, redundant, shallow, outdated, or no reason given), and the retention rate of each term of the pack, that is, of the items the term let into the inbox, the share that was kept. Each rate says on how many items it stands, and a term with fewer than 10 sorted items is marked "Few items" and comes after the others. Items from the sources that keep everything, items added by hand, items rescued and items sorted before the terms were recorded count for no term: the page says how many they are (see [packs/README.md](packs/README.md#the-terms-recorded-on-an-item)). "Download as CSV" exports the three tables in one file, for a report, separated by semicolons and with the rates and scores as plain numbers, as in the export below.

The items the terms set aside never reach the inbox, so a weekly sample shows what the filter misses (`/<locale>/app/sources/filtered`, linked from the two pages above). For each pack, the first visit of the week (Monday to Sunday, in Paris) picks 20 items at random among those collected and set aside in the 7 days before, or all of them when there are fewer. The sample is stored: it is the same for every member until Sunday, and an item is never picked twice. "Rescue" moves an item to the inbox, unread, with 60 days to be sorted, and counts as a miss of the filter for its source on that day. The miss stays counted whether the item is then kept, discarded or left to expire, and `packs:refilter` no longer touches the item. The item stays in the sample, with who rescued it and when. The misses are those found in a sample, not all those of the filter.

Once every item was looked at, "Mark the sample as reviewed", under the list, says so for all the members, with who did it and when: a page opened and closed counts for nothing. From four reviewed weeks, the page gives the share of misses of the pack, the items rescued out of the items reviewed, always with the number of items and an exact 95% margin (Clopper-Pearson), which stays honest when no miss was found: 0 of 80 gives "from 0% to 4.5%". It is a share of the items set aside, not of the good items lost, and an average of the weeks by the number of items reviewed, not weighted by how much each week set aside. A rescue made after the review still counts; an item let in by new terms, another source or a link added by hand before the review does not. Once a week is reviewed, its items stay counted even after they are deleted.

The source health page and the Retained page lead to the export for the report (`/<locale>/app/report`), for members only. For a pack and a period (whole days in Paris, both included; by default from the first collection to today), it gathers the sorting funnel, the items per axis, the keep rate per source, the kept items with their sheets (title, link, date, source, axis, impact, score, summary and the language it is written in, author), the readjustment log, the reasons of the discards and the rates per term. The figures are counted by the functions of the pages they come from. The page shows the document and copies it with its formatting, for Word or Google Docs; it also downloads as Markdown, or as CSV with every column (separated by semicolons, which Excel expects in French). The headings follow the language of the address, and each sheet keeps its own. The excerpts and e-mail addresses are never in it. Items the filter set aside are deleted after 90 days: over a longer period, the number collected comes from the daily count of each source.

## Public pages

What the members keep, and what the official sources publish, is readable without an account. The header links to the home page, to each pack still followed and to the shared method page.

The home page is the front page of the watch: four figures (items collected by every run, kept by the filter, kept and annotated by the members, and the last collection), then a card per pack with its question, the item the team kept last ("featured") and the latest three items of its official feed, marked unsorted. Below come the rising terms of each pack and its sorting funnel over 30 days, then a word on the open-source tool. The method page (`/<locale>/method`) explains the watch cycle in six steps, how the official feed differs from the selection, and the six criteria of the reliability grid, and links to the method page of each pack.

The page of a pack has six tabs. **News** (`/<locale>/packs/<pack>`) opens on the pack's question, the two items kept last, and the official feed: what the sources marked `showcase` publish (see [packs/README.md](packs/README.md)), at each collection, before anyone reads it, marked "unsorted", 20 per page, filtered by axis and by format, with the thumbnail of a YouTube video. An item the team kept carries the "Selected" mark. A column shows what is rising this week, the volume per day, the axes, the funnel and the next three key dates. **Trends** (`/<locale>/packs/<pack>/trends`) shows the same charts larger, with the French/English split, over the last 7, 30 (the default) or 90 days: `?window=7`, `30` or `90`, the longest since filtered items are deleted after 90 days. The rising terms always compare this week with the one before, and wherever they are named (home, News, Trends) each has a small bar per week over the last 8 weeks: how many titles past the filter hold it, counted over periods of 7 days that end today, by the same rule as the two figures beside it. A week the collection did not fully cover is a dash, not a 0, and so is the one of the first collection, which takes in two weeks of entries at once. Items past the filter are never deleted, so a past week does not fade. A bar of the axes opens the selection of that axis over the same period; the bars count the items past the filter and the selection only has the kept ones, which the page says. Below them, **What the team kept** splits the kept items of each axis by impact and lists their ten most frequent tags at most. These two count as the selection does, by the day an item was kept and the axis of its sheet, so each bar opens exactly the items it counts; the other charts go by the day of collection, which the page says. They need one sheet, not days of data. Every other chart follows the day in Paris (a window of 7 days is today and the 6 days before) and gives way to a "not enough data yet" notice while the pack has fewer than 7 days of items, 14 for the rising terms; its values are also given as tooltips, and as text to screen readers.

**Selection** (`/<locale>/packs/<pack>/selection`) lists the retained items, the last kept first, 20 per page: title, source, publication date, summary, score out of 6, impact, axis and tags. It filters by axis, tag, item language and period (last 7, 30 or 90 days in Paris, today included), and a search field finds the items whose title, summary, tags or source hold every word typed, ignoring case, accents and hyphens; the feed excerpt, which is private, is not searched. The filters and the search (`?q=`) stay in the address, so a filtered view can be shared; search engines are asked to leave search results out; an older pack address with a `tag`, `lang` or `period` filter redirects there. Each title opens the page of the item (`/<locale>/items/<id>`), to share or cite it: the link to the original, the pack and the axis, the summary, the six criteria met or not with the score, the impact and why, the tags, the cross-check links and the date it was kept. Only kept items have a page; any other address answers "not found". A summary written in the other language than the page carries a small language badge. Each kept item says who kept it, by first name only (the first word of the member's account name). The excerpt of the feed never appears on these pages, nor any other detail about the members.

The **Method and sources** tab (`/<locale>/packs/<pack>/method`) gives the question of the pack with its description, its axes with their keywords, and its sources grouped by category, with their language, push or pull, and their retention rate, the share of their sorted items that was kept (kept divided by kept and discarded, all time; items not sorted yet or filtered out do not count). The items added by hand appear as one source among the searches. The log of the readjustments follows, the newest first: the day, the sources added and removed, the keep rate of a removed source over its last 30 days, and the reason with a link to the pull request when `pack.yml` gives it (see [packs/README.md](packs/README.md#readjustments)). Sources removed from the pack are listed apart with the date. Owners, errors and runs stay on the private sources page.

The **Decision** tab (`/<locale>/packs/<pack>/decision`) shows once `pack.yml` has a `decision`; until then the method page says that it is pending. It reads as one chain: the question, the kept items and published articles that weigh on it with their impact, then the decision, marked as provisional or final. What is cited but not public any more is left out, and reported to the members on the Today and sources pages (see [packs/README.md](packs/README.md#decision)).

The **Calendar** tab (`/<locale>/packs/<pack>/calendar`) holds the key dates of the pack, written in its `pack.yml` (see [packs/README.md](packs/README.md#key-dates)): the upcoming ones first, from today in Paris time, with their axis and link, then the past ones, folded. "Subscribe in your calendar" opens the feed `/<locale>/packs/<pack>/calendar.ics` with the `webcal://` scheme, so a calendar app keeps the dates up to date; the same address downloads the file. Each date is an all-day event, labelled in the language of the address.

The **Digests** tab (`/<locale>/packs/<pack>/digests`) lists the published digests, the latest week first. A digest has its own page (`/<locale>/packs/<pack>/digests/<monday>-<lang>`, such as `2026-12-07-fr`): its text, the date of its last correction if any, a language badge when it is written in the other language, and the cited items still kept, each linking to its page. Drafts are never public. The Markdown is rendered without HTML, and only `http`/`https` links become links.

The Digests tab also links to the published articles (`/<locale>/packs/<pack>/articles`), the latest first. An article has its own page (`/<locale>/packs/<pack>/articles/<slug>`): its text, the date of its last correction if any, a language badge when it is written in the other language, and the cited items still kept. The page of a cited item lists the published articles and digests that cite it under "Cited in". Drafts are never public, and no author is named.

Three kinds of RSS 2.0 feed follow the watch, each with 50 entries at most, newest first, linked to their public pages in the language of the address:

- **a pack**, `/<locale>/packs/<pack>/feed.xml`: its retained items (with their summary, never the excerpt), published digests and published articles;
- **one axis of a pack**, `/<locale>/packs/<pack>/feed.xml?axis=<axis>`, with the id of the axis in `pack.yml`: the retained items of this axis only. Digests and articles cover the whole pack and have no axis, so they are in the feed of the pack and not in this one. An axis the pack does not have, an empty one or several at once answer 404;
- **the whole site**, `/<locale>/feed.xml`: what the feeds of the packs hold, together, with the name of the pack as a category. Archived packs are left out, as on the home page. It takes no axis: `?axis=` answers 404.

The home page links to the feed of the site, and the Selection tab to those of the pack and of its axes. They are also announced with `<link rel="alternate">` for feed readers: the site on the home page, the pack on its News and Selection tabs, with the axis when the page is filtered by one. An entry keeps the same id in every feed of a language, so a reader that follows several can tell it is the same. Feeds are refreshed like the public pages, and a reader may keep its copy for a quarter of an hour.

Each page has a title, a description and Open Graph tags, so a shared link shows a preview. Their absolute addresses use `SITE_URL`, or `BETTER_AUTH_URL` when it is not set.

The page of an item, an article or a digest has a "Share" button. It opens the share sheet of the browser with the title and the canonical address of the page, and nothing else; where there is none, as on a site served without HTTPS, it copies the address, or shows it when the browser refuses the copy. No third-party service is involved.

The home page, the news page of a pack, each article and each digest also have a preview image, shown as a large card: `/preview.png` after the address of the page, with the title, the name of the pack and the colours of the site, never the text of an article or an excerpt. A draft has none. An image is drawn once and kept for a month; a corrected title gives a new one, and an article or a digest that is withdrawn loses its own at once. A chat tool or a social network keeps its own copy for as long as it likes. Characters the fonts do not have (emoji, other scripts) are left out of the image; its alternative text keeps them.

`/sitemap.xml` lists the public pages in both languages, each with its address in the other one: the home page, the method page, every page of the packs still in the pack files (the decision page only once there is a decision), their kept items, and their published articles and digests. An archived pack is left out with everything it holds, as on the home page. `/robots.txt` points to it and keeps crawlers out of the member area, the sign-in page and the API. Both are written at request time, with the same origin as the shared links.

### The cache of the public pages

What the public pages, the feeds and the sitemap show is read from the database once, then kept in a cache shared by every instance of the site (`"use cache: remote"` in `src/public/cached.ts`), so a visit usually costs no query. The member area never goes through it, and no excerpt enters it.

A change shows at the next visit. What a member does (keep, correct a sheet, put back, discard, undo, rescue, add a link, save an article or a digest) expires the cache in the same action, and the scripts that change the database (`collect`, `packs:refilter --apply`, `items:rehash --apply`) call `POST /api/revalidate` when they end. Should such a call fail, an entry is never shown for more than 30 minutes; it is refreshed after 15.

Each entry carries the tag `public`, and what belongs to one pack also has `pack:<id>`. To force a refresh, after a change made by hand in the database for instance:

```
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://example.org/api/revalidate
```

This expires everything public. `-H "Content-Type: application/json" -d '{"tags": ["pack:salesforce"]}'` limits it to the tabs of a pack, its feed and its items; the home page, the list of packs and the sitemap mix the packs and only follow `public`. An unknown tag is refused, and so is a call without the secret.

The scripts find the site at `REVALIDATE_URL`, else `SITE_URL`, else `BETTER_AUTH_URL`. An address cannot fill the cache: an unknown pack, item, article, digest or tag is answered from what is already there, and combined filters and pages after the fifth are read from the database without being kept.

On Vercel the shared cache is the Runtime Cache. The free plan includes 1 million read units and 200,000 write units a month (8 KB each); past that it is paused until the period ends, not billed. On your own server the cache lives in the memory of the site, which suits one instance; to run several, give Next.js a shared [cache handler](https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheHandlers).

A new public read goes in `src/public/cached.ts` and is called from `src/public/request.ts`; a new action that changes something public wraps its command in `changePublicPages`.

## Deploying

The site runs on any host that can run a Next.js application next to a Postgres database. On Vercel:

1. Import the repository. `vercel.json` sets the build command to `npm run build:vercel`, which applies pending migrations before building, and runs the functions in Frankfurt (`fra1`); change the region there to stay close to your database. Each instance opens up to 10 connections and closes them after 5 seconds without a query (`src/db/client.ts`): with Neon, give the site the pooled address, which takes many more of them than the direct one.
2. Set the environment variables: `DATABASE_URL`, `BETTER_AUTH_SECRET` (a random string of at least 32 characters, different from any other environment) and `BETTER_AUTH_URL` (the origin the site is served from, for instance `https://example.org`). `SITE_URL` is optional: set it when shared links should use another origin. `DISCORD_WEBHOOK_URL_<PACK>` is optional too (see [The inbox](#the-inbox)). `CRON_SECRET` is needed by the morning check of the collection and by the refresh of the public pages after it (see [On a schedule](#on-a-schedule)).
3. Give preview deployments their own database, so that a pull request never migrates or reads the production data.
4. Create the first users with `npm run user:create` (see [Sign in](#sign-in)), with `DATABASE_URL` pointing at the production database.

Never commit a connection string or a secret: they belong in the host's settings and in the secrets of the `collect` environment. The scheduled collection (see [Running the collector](#running-the-collector)) writes to the same production database.

### Self-hosting settings

On Vercel nothing needs to be set. On your own server:

- **Behind a reverse proxy** (nginx, Caddy, Traefik), set `TRUSTED_PROXIES` to the address of the proxy as the app sees it, such as `172.18.0.2`, or a narrow range such as `172.18.0.0/16` for a Docker network; separate several entries with commas. The client is then the last address of the `X-Forwarded-For` chain that is not a trusted proxy, so an address a client writes in the header itself is ignored. Use the exact address or subnet of the proxy, not a broad private range that also covers clients. The proxy must append the client address to `X-Forwarded-For` (Caddy and Traefik do; with nginx, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`) and pass on the `Host` header. If your proxy puts the client address in a header of its own that it always overwrites, such as `X-Real-IP` or `CF-Connecting-IP`, set `IP_ADDRESS_HEADERS` to that name instead. A malformed entry makes authentication fail with an error that names it, rather than being ignored.
- **Without a proxy**, the app trusts the `X-Forwarded-For` header the browser sends (Next.js fills it with the connection's address only when it is missing), so a client can change its address to get past the sign-in limit. Keep such an instance on a network you trust, or put a proxy in front of it.
- **Plain HTTP**: session cookies are marked `Secure` only when `BETTER_AUTH_URL` starts with `https://`, so sign-in also works at `http://localhost:3000` or at a local network address such as `http://192.168.1.20:3000` (set `BETTER_AUTH_URL` to that address). Over plain HTTP, passwords and session cookies cross the network unencrypted: use it only on a network you trust, and serve the site over HTTPS anywhere else.
- **Your own packs**: the commands that read packs (`collect`, `packs:validate`, `packs:check`, `packs:refilter`) take them from the `packs/` folder of the checkout. Set `PACKS_DIR` to another folder, relative to the working directory or absolute, to keep your packs outside the repository.
- **Security headers**: every response carries a content security policy (scripts, styles, images, fonts and requests from the site only, except the thumbnails of YouTube videos in the official feed, from `i.ytimg.com`; inline scripts and styles are allowed because the prerendered pages hold inline scripts of Next.js that cannot get a per-request nonce; no plugins; no framing), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and a `Permissions-Policy` that turns off the camera, microphone, geolocation, payment and USB. When `BETTER_AUTH_URL` starts with `https://`, pages also send `Strict-Transport-Security` for one year. A proxy in front can add headers but should not replace these.

## Self-hosting with Docker Compose

`compose.yaml` runs your own watch on any machine with Docker and Compose v2. It has three services, built from this repository:

- `db`: Postgres 17. Its data lives in the `db-data` volume, and it is not published on the host.
- `app`: applies pending migrations, then serves the site on port 3000 of the container.
- `scheduler`: runs the collector once when it starts, then at 08:17, 14:17 and 20:17 UTC (`COLLECT_TIMES`). It reads the packs in `packs/` of your clone, so an edited pack is picked up at the next collection without a rebuild.

All three run as an unprivileged user and log to the standard output (`docker compose logs`).

### First start

```
git clone https://github.com/mat37dev/vigie.git
cd vigie
cp compose.env.example .env
```

Fill in `.env` (the comments say how): `POSTGRES_PASSWORD` (`openssl rand -hex 24`), `BETTER_AUTH_SECRET` (`openssl rand -base64 32`), and `BETTER_AUTH_URL`, the address you open the site at. `APP_PORT` sets the port of your machine, 3000 by default; keep it in line with `BETTER_AUTH_URL`. `CRON_SECRET` (`openssl rand -hex 24`) lets each collection refresh the public pages at once. `.env` is ignored by git and never enters the image. Then:

```
docker compose up -d --build
docker compose logs -f scheduler
```

The first collection takes about a minute. The site is then at http://localhost:3000. To collect again right away: `docker compose exec scheduler npm run collect`.

### Creating accounts

Write the password to a file on your machine, never on the command line, and pass it to the script through the standard input:

```
docker compose exec -T -e USER_EMAIL=you@example.com -e USER_NAME="Your Name" \
  -e USER_HANDLE=your-github-handle -e PASSWORD_FILE=/dev/stdin \
  app npm run user:create < ~/vigie-password.txt
```

Keep `-T`: it connects the file to the script instead of a terminal. The rules of [Sign in](#sign-in) apply (12 to 128 characters, a unique handle). Delete the file afterwards.

### Updating

```
git pull
docker compose up -d --build
```

The image is rebuilt and the app applies the new migrations when it starts. The data stays in the `db-data` volume.

### Backups

```
docker compose exec -T db pg_dump -U vigie -d vigie --format=custom > vigie-$(date +%F).dump
```

To restore a dump, stop the services that use the database first:

```
docker compose stop app scheduler
docker compose exec -T db pg_restore -U vigie -d vigie --clean --if-exists < vigie-2026-12-09.dump
docker compose start app scheduler
```

`docker compose down` keeps the data; `docker compose down -v` deletes it.

### Behind a proxy or on a local network

To serve the site over HTTPS behind a reverse proxy on the same machine, set `APP_PORT=127.0.0.1:3000` so that only the proxy reaches the app, set `BETTER_AUTH_URL` to the public `https://` address, and set `TRUSTED_PROXIES` to the address the app sees for the proxy. For a proxy on the same machine, that is the gateway of the Compose network, such as `172.18.0.1` (`docker network inspect vigie_default` shows it). On a local network without a proxy, set `BETTER_AUTH_URL` to the machine's address, such as `http://192.168.1.20:3000`. [Self-hosting settings](#self-hosting-settings) explains these settings and their risks.

## Not affiliated

Vigie is an independent project, not affiliated with Salesforce.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT, see [LICENSE](LICENSE).
