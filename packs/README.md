# Packs

A pack describes one watch: the terms it follows, the axes it is organised around, and the feeds it reads. Packs are plain YAML files; the collector and the inbox read them, nothing else defines a watch. This page is enough to write a pack without reading the code.

Each pack is a folder `packs/<id>/` with two files:

```
packs/
  home-gardening/
    pack.yml       the watch itself: terms and axes
    sources.yml    the feeds it reads
```

Files directly under `packs/` (such as this README) are ignored. Every folder under `packs/` is read as a pack: a folder without `pack.yml` or `sources.yml` is an error, and an invalid file in any pack stops the whole collection, so check before you merge (see [Checking a pack](#checking-a-pack)).

## How a pack works

1. The collector reads each source of the pack and takes its most recent entries (see [What the collector reads](#what-the-collector-reads)).
2. For each entry it tests the title and excerpt against the pack `terms`. This is the gate: an entry that fails is stored as `filtered` and stays out of the inbox, unless the source has `filter: all`. An entry that holds a term of an `exclude` list fails the gate in every case.
3. Independently of the gate, it labels the entry with every axis one of whose keywords appears in the text. Axes never hide anything.
4. Entries that pass are stored as `new` and appear in the inbox, where members discard them or keep them.

An item has one of five states: `new` (in the inbox), `filtered` (kept for 90 days so you can tune the terms), `discarded` (its excerpt is deleted after 90 days), `retained`, and `expired` (nobody sorted it within 60 days: it left the inbox and its excerpt was deleted).

Each item also keeps the pack `terms` found in it, so the readjustment page can tell how many of the items a term let in were kept (see [The terms recorded on an item](#the-terms-recorded-on-an-item)).

## Conventions

- Every `id` (pack, axis, source) is a lowercase slug: letters and digits separated by single hyphens, matching `^[a-z0-9]+(-[a-z0-9]+)*$`.
- Fields shown as `{ fr, en }` are localized and both languages are required.
- Unknown fields are rejected, so a typo in a field name is reported (`colour: unknown field`) instead of silently ignored.
- The **Effect** column below says what a field is used for: *behaviour* changes what is collected or how it is sorted, *display* is shown in the interface, *descriptive* is only stored with the pack and is not read by the collector or the interface today.

## `pack.yml`

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `id` | slug | yes | behaviour | Must equal the folder name. Items are stored per pack, so renaming it starts a new pack. |
| `name` | `{ fr, en }` | yes | display | Name of the pack, shown on the inbox tabs and the sources page. |
| `description` | `{ fr, en }` | yes | descriptive | One or two sentences on what the pack watches. |
| `question` | `{ fr, en }` | no | display | The question the watch answers, shown at the top of the pack's pages and of its card on the home page. Without it, they show the description. |
| `decision` | object | no | display | What the watch concludes, with what supports it, shown on the pack's decision page. Without it, there is no such page and the method page says that the decision is pending. See [Decision](#decision). |
| `readjusted` | `YYYY-MM-DD` | no | display | The day the sources were last readjusted. Update it in the pull request of each readjustment: the private area reminds the next one a month later, and the method page shows it. |
| `readjustments` | list | no | display | What each readjustment changed and why, shown in the log of the pack's method page. See [Readjustments](#readjustments). |
| `terms` | list of strings | yes, at least one | behaviour | The gate: for a source with `filter: terms`, an entry must contain one of them. See [How terms match](#how-terms-match). |
| `exclude` | list of strings | no | behaviour | Terms that reject an entry of any source of the pack, even one that matches `terms` or comes from a source with `filter: all`. Same rules as `terms`. See [Excluding terms](#excluding-terms). |
| `axes` | list | yes (may be empty) | behaviour | Themes the pack is split into. Axis ids are unique within the pack. |
| `tags` | list of strings | no, default `[]` | descriptive | Free-form labels for the pack. |
| `dates` | list | no | display | Key dates of the watch (releases, events, end of support), shown on the pack's calendar page and in its calendar feed. See [Key dates](#key-dates). |

Each entry of `axes`:

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `id` | slug | yes | behaviour | Unique within the pack. It is the value stored on the items. |
| `name` | `{ fr, en }` | yes | display | Label shown on the items of the inbox. |
| `keywords` | `{ fr: [...], en: [...] }` | yes | behaviour | Words that place an item on this axis. Both keys are required, either list may be empty. Both lists apply to every item, whatever its language. |
| `queries` | list of strings | no, default `[]` | descriptive | Search queries associated with the axis, for people who look for sources by hand. |

Every term, excluded term and keyword must be a non-empty string.

### Key dates

Each entry of `dates` is one day, or several days in a row. Write a day as `YYYY-MM-DD`, without quotes.

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `id` | slug | yes | behaviour | Unique within the pack. Calendar apps recognise the event by it: change the day or the label, keep the id, and subscribers see the event move instead of a second one. |
| `date` | day | `date`, or `start` and `end` | display | The day, for a date that lasts one day. |
| `start`, `end` | day | `date`, or `start` and `end` | display | The first and last day, both included, for a date that lasts several days. `end` may equal `start`, not come before it. |
| `label` | `{ fr, en }` | yes | display | What happens, in a few words: `Spring seed swap`. |
| `link` | string | no | display | Where to read more, `http` or `https`. |
| `axis` | slug | no | display | One of the pack's axis ids; the calendar links the date to the pack page filtered by that axis. |

Dates are days in France, with no time: the calendar page counts a date as upcoming until its last day is over in Paris, and the feed writes all-day events. Like the rest of the pack, they reach the site at the next collection, which copies the files into the database.

```yaml
dates:
  - id: seed-swap-2027
    date: 2027-03-13
    label:
      fr: Bourse aux graines de printemps
      en: Spring seed swap
    link: https://seeds.example.org/swap
    axis: sowing
  - id: garden-show-2027
    start: 2027-06-04
    end: 2027-06-06
    label:
      fr: Salon du jardin
      en: Garden show
```

This extends the `home-gardening` pack of [the example below](#a-small-example): `sowing` is one of its axes.

`packs:validate` reports a date written another way (`dates[0].date: must be a date written YYYY-MM-DD`), a day that does not exist (`is not a real date`), a date with both forms or neither, a `start` without an `end`, an `end` before the `start`, a duplicate id, and an axis the pack does not have (`dates[0].axis: unknown axis "design", must be one of the pack axes`).

### Readjustments

The public method page of a pack lists what changed in its sources, the newest first. The sources added and removed, and their dates, come from the database: they show without writing anything here. `readjustments` adds the reason. Each entry is one pull request:

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `date` | day | yes | display | The day the pull request is merged, `YYYY-MM-DD`, without quotes. |
| `pr` | number | yes | display | The number of the pull request, without `#`; the log links to it. A number appears once in the list. |
| `summary` | `{ fr, en }` | yes | display | What changed and why, in a sentence or two. It is public. |

```yaml
readjusted: 2027-04-02
readjustments:
  - date: 2027-04-02
    pr: 42
    summary:
      fr: Retrait du forum, dont rien n'a été gardé en un mois.
      en: The forum is removed, nothing was kept from it in a month.
```

The number is only known once the pull request is open: add the entry in a second commit.

How the log is built:

- Days are days in Paris. The sources added on the first day of the pack are its creation, not a readjustment.
- The database dates a change at the collection that follows the merge. A change is put under the latest entry of its day or of the two days before; without one, it is listed on its own day, with no reason. Several entries of one day are shown together, with the sources of that day.
- An entry with no source added or removed is shown with its summary: use it for a change of terms or keywords.
- A source put back with the same `id` loses its removal date, so the removal leaves the log: the entry stays, and a new one can say that the source is back.
- A removed source shows its keep rate over its last 30 days, the day of the removal included: the items kept, divided by those kept and discarded, by the date of the decision. When nothing was sorted, or nothing received, the log says so instead of giving a rate.
- The sources removed because the whole pack was archived are not listed.

### Decision

A watch starts from a question and ends with a decision. `decision` adds a **Decision** tab to the public pages of the pack: one page that gives the `question`, what the watch found with its impact, then the decision.

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `status` | `draft` or `final` | yes | display | `draft` while the watch is under way: the page is public and marked as provisional. `final` once the decision is made. |
| `date` | day | yes | display | The day the decision was made, or the day the draft last changed, `YYYY-MM-DD`, without quotes. |
| `text` | `{ fr, en }` | yes | display | The decision and its reasons. It is Markdown, like the articles; start the text with a vertical bar, as below, to write several paragraphs with an empty line between two. |
| `evidence` | list of addresses | for `final` | display | The kept items and published articles of the pack that support the decision, in the order they are read. A draft may have none yet. |

A complete example, for the `home-gardening` pack of [the example below](#a-small-example):

```yaml
question:
  fr: Faut-il passer le potager en planches surélevées cette année ?
  en: Should the vegetable garden move to raised beds this year?
decision:
  status: draft
  date: 2027-03-30
  text:
    fr: |
      Oui, pour **la moitié du potager** dès ce printemps.

      Le sol argileux retarde les semis de trois semaines, et les essais lus montrent qu'une planche se réchauffe plus tôt. L'autre moitié reste en pleine terre, pour comparer.
    en: |
      Yes, for **half of the garden**, from this spring.

      The clay soil delays sowing by three weeks, and the trials we read show that a raised bed warms up earlier. The other half stays in the ground, to compare.
  evidence:
    - https://vigie.example.org/fr/items/128
    - https://vigie.example.org/fr/items/131
    - https://vigie.example.org/fr/packs/home-gardening/articles/planches-et-sol-argileux
```

To name an item or an article, open its page on the site and copy the address from the browser:

- an item: its public page, reached from the Selection tab (`/fr/items/128`), or its sheet in the members' area (`/fr/app/items/128`);
- an article: its public page (`/fr/packs/<pack>/articles/<slug>`), so publish it first.

Only the path counts. The site and the language are ignored: the French address also serves the English page, and `/fr/items/128` alone is enough. List a page once, in one language.

What the page shows of the evidence comes from the database when it is read. An item shows its title, source, date, summary, impact and the sentence on that impact, as written in its sheet. An article shows its title, its date, its first lines and the highest impact among the items it cites. The excerpt of the feed never appears.

**An item that does not exist, is no longer kept or belongs to another pack, and an article that is not published, are left out of the page**, without an error for the visitor. `packs:validate` cannot see it, as it has no database. The members see it in the private area: the number of hidden elements appears in the state of the watch on the Today page, and the sources page lists each address with the reason. The collector also prints them, in its log and in the summary of the run. Look at the sources page after the collection that follows the merge.

`packs:validate` reports an unknown status (`decision.status: must be "draft" or "final"`), a missing language, a date that does not exist, an address that is neither an item nor an article (`decision.evidence[0]: must be the address of a kept item, ...`), an article of another pack, a page listed twice, and a final decision without evidence.

Like the rest of the pack, the decision reaches the site at the next collection, which copies the files into the database.

## `sources.yml`

The file has a single key, `sources`, holding a list (which may be empty). Source ids are unique within the pack.

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `id` | slug | yes | behaviour | Unique within the pack. The source is stored as `<pack>/<id>`. `manual` is reserved: it is the source of the items members add by hand, which is never fetched. |
| `name` | string | yes | display | Name of the source, shown on the items and on the sources page. |
| `type` | `rss`, `sec-filings`, `stock-move` or `hn-search` | yes | behaviour | What the source is and how it is read. See [Source types](#source-types). |
| `url` | string | for `rss` only | behaviour | Feed URL, `http` or `https`. Redirects are followed. The other types build their address from their own fields and reject a `url`. |
| `lang` | `fr` or `en` | yes | descriptive | Language of the source. Its items take it when their text does not tell theirs (see [The language of an item](#the-language-of-an-item)), and `packs:check` counts the French sources that answered; it does not change how entries are filtered. |
| `category` | see below | yes | descriptive | Kind of source. `packs:check` counts the distinct categories among the sources that answered. |
| `method` | `push` or `pull` | yes | descriptive | How the source reaches you. It does not change how the feed is fetched. |
| `owner` | string | yes | behaviour | GitHub login of the member who looks after the source: letters, digits and single hyphens, 1 to 39 characters. See [Owners](#owners). |
| `filter` | `terms` or `all` | no, default `terms` | behaviour | `terms` stores an entry as `new` only if it matches the pack `terms`; `all` stores every entry as `new`. Either way, an excluded entry is stored as `filtered`. |
| `exclude` | list of strings | no | behaviour | Terms that reject an entry of this source, added to the `exclude` list of the pack. See [Excluding terms](#excluding-terms). |
| `showcase` | `true` or `false` | no, default `true` for `category: official`, `false` otherwise | display | Whether the source's items appear in the pack's official feed: the public list of what the source publishes, shown as it arrives, before anyone sorted it. Items that do not pass the filter or that a member discarded never appear. Set `true` on an official channel filed under another category, `false` on an official source too noisy to show unsorted. Only the title, link, date, source, format and axes are shown, never the excerpt. |

Categories: `press`, `experts`, `video-podcast`, `events`, `communities`, `official`, `search`.

### Source types

Every type takes the fields above; the fields of one type are rejected on another (`sources[0].cik: unknown field` on a feed).

#### `rss`

A feed, at its `url`. It covers RSS, Atom, RDF and JSON Feed: the format is detected from the content, and YouTube channel feeds (Atom) work.

#### `sec-filings`

The filings of one company with the US Securities and Exchange Commission (SEC): earnings, buybacks and changes of officers appear there first. Each filing of a chosen form becomes an entry.

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `cik` | digits | yes | behaviour | The company's Central Index Key, found on its EDGAR page: `0001108524` for Salesforce. Leading zeros may be written or left out (`1108524`); it is kept as 10 digits. |
| `forms` | list of strings | no, default `[8-K, 10-Q, 10-K]` | behaviour | The forms to keep, compared ignoring case. An amendment is a form of its own: add `8-K/A` to get the amended 8-Ks. |

```yaml
  - id: salesforce-filings
    name: Salesforce at the SEC
    type: sec-filings
    cik: "0001108524"
    forms: [8-K, 10-Q, 10-K]
    lang: en
    category: official
    method: pull
    owner: octocat
```

- The collector reads the company's submissions index, `https://data.sec.gov/submissions/CIK<cik>.json`, once per run: well within the SEC's fair-access rate.
- The SEC asks automated clients to name a contact, so these sources need the setting `SEC_CONTACT` (an e-mail address or an `http(s)` address, never in the repository; see `.env.example`). It is sent in the User-Agent of these requests only, as `Vigie/0.1 (<contact>)`. Without it the source fails with `SEC_CONTACT is not set` and the other sources are not affected. The SEC refuses any User-Agent that mentions GitHub (`HTTP 403`), which is why the project's address is left out and why the contact must not be on `github.com`.
- With `filter: terms`, a filing passes when a pack term appears in its title or excerpt, for example `results of operations` for earnings. Use `filter: all` to take every filing of the chosen forms.

#### `stock-move`

The daily close of one share listed in the US. A trading day whose close moved by `threshold` percent or more from the previous close, up or down, becomes an item to triage. There is no live price: only sessions that are over are read.

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `symbol` | string | yes | behaviour | The ticker, in capitals, as Yahoo Finance writes it: `CRM`, `BRK-B` (a class share takes a hyphen). Up to 12 letters, digits, `-` or `.`. |
| `threshold` | number | no, default `5` | behaviour | The move, in percent, from which a day becomes an item: more than 0 and at most 50. A move exactly at the threshold counts. |

```yaml
  - id: salesforce-share
    name: Salesforce share (CRM)
    type: stock-move
    symbol: CRM
    threshold: 5
    lang: en
    category: official
    method: pull
    owner: octocat
    filter: all
```

- The data comes from Yahoo Finance's chart service, `https://query1.finance.yahoo.com/v8/finance/chart/<symbol>?range=1mo&interval=1d`: free and without a key, but not an official service, so it may change or refuse requests; a failure is reported like any other.
- Each run looks at the closes of the last 10 trading days whose session is over (16:00 in New York) and compares each with the previous available close. A holiday or a day without a close is skipped, so the day after it is compared with the last close before it. A share listed outside the US is refused (`not a US listing`).
- The title is neutral, `CRM +5.2 % on 2026-12-08` or `CRM −6.1 % on 2026-12-08` (with a real minus sign); the excerpt is `Close 174.69 (previous 183.38)`. The title does not hold the company's name, so with `filter: terms` a move passes only if a pack term is the ticker: use `filter: all`.

#### `hn-search`

The newest stories of Hacker News that match a search, read from its official search service (Algolia).

| Field | Type | Required | Effect | Description |
|---|---|---|---|---|
| `query` | string | yes | behaviour | The search, up to 200 characters. Words are all required; `"…"` asks for an exact phrase (quote the whole value in YAML: `'"web design"'`). |
| `points` | whole number | no | behaviour | Only stories with at least that many points. Without it, every new story counts. |

```yaml
  - id: hn-figma
    name: "Hacker News search: Figma"
    type: hn-search
    query: Figma
    points: 20
    lang: en
    category: communities
    method: pull
    owner: octocat
    filter: terms
```

- The data comes from `https://hn.algolia.com/api/v1/search_by_date`, free and without a key. Only stories are read (no comments), the 50 newest, and typo tolerance is off, so `Figma` does not also bring back `Sigma`.
- The search looks at the title, the link, the author and the text of a story, so an "Ask HN" or "Show HN" that only mentions the query in its text is found too; `filter: terms` then checks the pack terms on the title and that text.
- `points` is read when the collector runs: a story that reaches the threshold a few hours after it was posted is collected at the next run, within the age limit.

## How terms match

The same matching is used for `terms` and for axis `keywords`. The text tested is the title followed by the excerpt (both cleaned of HTML tags, entities decoded). The excerpt is the feed's short description, cut to 500 characters, and the title is cut to 300: what comes after is not seen.

| Rule | Behaviour |
|---|---|
| Case | Ignored: `LWC` matches `lwc`. |
| Accents | Ignored: `résultats` matches `RESULTATS`, and the reverse. Ligatures such as `œ` are not expanded: `œuvre` does not match `oeuvre`. |
| Apostrophes | The typographic apostrophes `’` `‘` `ʼ` and the backtick are read as `'`: `l'agent` matches `l’agent`. |
| Hyphens | A hyphen that joins two words and a space match each other, in the term and in the text: `record-triggered flow` and `record triggered flow` are the same term and match both spellings, so write one of them. The typographic hyphens `‐` `‑` and the en dash `–` count as hyphens. A dash used as punctuation does not: with a space beside it (`Salesforce - Flow`), doubled (`--`), or an em dash (`—`), it stays a break between words. A word written in one piece is another term: `e-mail` matches `e mail`, not `email`. |
| Whole words | A match must start and end at a word boundary, meaning the start or end of the text or a character that is not a letter or a digit. `flow` matches `Flow`, `e-flow` and `flow_x`, not `workflow` or `flows`. Digits count as letters: `lwc` does not match `lwc2`. |
| Prefix | A single `*` at the very end of a term lifts the end boundary: `agent*` matches `agent`, `agents`, `Agentforce`, but not `reagent`. A `*` anywhere else, or a term that is only `*`, is refused by the check: write each form in full (`flux lancé automatiquement`, `flux lancés automatiquement`). |
| Several words | `core web vitals` matches when the words appear in this order, separated only by whitespace of any length (spaces, line breaks) or by one hyphen: `core web-vitals` matches too. Any other punctuation between them breaks the match: `core web, vitals` does not match. The title and the excerpt are joined by a space, so a phrase can span the end of the title and the start of the excerpt. |
| Languages | `terms` is one list, and the French and English keywords of an axis are tested together on every item. A French article is tested against English terms and the reverse; list the terms of both languages if you want both. |
| Symbols | Terms may contain symbols (`c#`, `c++`, `node.js`); they are matched literally, except the hyphen (see above). |

### The gate and the axes

- `terms` decide whether an entry enters the inbox, only for sources with `filter: terms`. A source with `filter: all` skips the terms: use it for a feed that is wholly on topic, with an `exclude` list if part of it is noise.
- Axis `keywords` only label. They are tested on every entry, whatever the filter, and the matching axis ids are stored in the pack's order. An entry that matches no axis is still kept, with no label, and an entry that matches an axis but no term is still filtered out when the source uses `filter: terms`. So a keyword that you want to open the gate must also be a term.

### Excluding terms

`exclude` rejects the entries that hold one of its terms, in the title or the excerpt. Write it in `pack.yml` for a subject no source should bring, in `sources.yml` for the noise of one feed:

```yaml
# pack.yml
exclude:
  - garden centre shares
  - stock market
```

```yaml
# sources.yml
  - id: green-thumb
    # ...
    filter: all
    exclude: [giveaway*, sponsored]
```

- The matching rules are those of `terms`: whole words, case and accents ignored, a hyphen like a space, `*` at the end of a term for a prefix.
- An exclusion always wins: over a pack term that matches (even the same term, written in both lists), and over `filter: all`. The entry is stored as `filtered`, with the axes its text matches.
- An entry of a source is tested against the list of the pack and the list of the source together. The list of a source says nothing about the other sources: when another source of the pack gives the same address and does not exclude it, the item enters the inbox under that source (see [An item seen again](#an-item-seen-again)).
- An empty list excludes nothing. A link a member adds by hand is never excluded.
- An excluded word that also appears in good entries removes them too. Prefer a precise phrase, and look at what it would set aside with `packs:check` and the dry run of `packs:refilter`.

### The terms recorded on an item

The collector writes on each item the pack `terms` found in its title or excerpt (`matched_terms`), as `pack.yml` writes them and in its order. Two spellings of one term (`record-triggered flow` and `record triggered flow`) are recorded once, under the first.

| Item | Terms recorded |
|---|---|
| From a source with `filter: terms` | Every term found: any of them was enough to let the item in. None when the item was set aside for want of a term. |
| From a source with `filter: all` | The terms found, possibly none. They did not decide anything, so the item counts for no term on the readjustment page. |
| Rejected by an `exclude` list | The terms found: the exclusion won over them. |
| Added by hand | Nothing (null): nobody compared it with the terms, even when it brings back an item set aside. |
| Rescued by a member from the weekly sample | Unchanged: often none. A member let it in, so the item counts for no term on the readjustment page. |
| Promoted from `filtered` to `new` by a later fetch | Those of the copy that lets it in. |
| Already in the inbox or decided, seen again | Unchanged. |
| Stored before the terms were recorded | Nothing (null), until `packs:refilter` fills it for the items not sorted yet. |

`packs:refilter --apply` records the terms of today on the `new` and `filtered` items it examines. The items a member kept or discarded keep what was recorded when they came in: the readjustment page says how many of them have no terms rather than counting them as zero.

## What the collector reads

| Feed content | Link | Excerpt | Date |
|---|---|---|---|
| RSS | `link` | `description`, else `content:encoded`, else the media description | `pubDate`, else `dc:date` |
| Atom | the `alternate` link, else the first link | `summary`, else `content`, else the media description | `published`, else `updated` |
| RDF | `link` | `description`, else `content:encoded`, else the media description | `dc:date` |
| JSON Feed | `url`, else `external_url` | `summary`, else `content_text`, else `content_html` | `date_published`, else `date_modified` |

An entry without a title or without a link is skipped and counted as dropped. A link that is relative to the feed (`/posts/a`, `posts/a`, `//host/a`, `?id=3`) is read against the address of the feed; `xml:base` is not supported. A date that cannot be read, or that is more than 24 hours in the future, is treated as no date.

A `sec-filings` source gives one entry per filing of its forms:

| Title | Link | Excerpt | Date |
|---|---|---|---|
| `<company> files <form> (<day>)`, the day being the report date (the period of a 10-Q, the event of an 8-K), else the filing date; followed by `: <description>` when the primary document's description says more than the form | the filing's index page on `sec.gov`, which lists its documents | for an 8-K, its items with their names (`Item 2.02 Results of Operations and Financial Condition; Item 9.01 ...`); else empty | the time the SEC accepted the filing, else the filing date at midnight UTC |

A row of the index that is malformed (no accession number) is skipped and counted as dropped; a body that is not a submissions index is an error (`not a filings index`).

A `stock-move` source gives one entry per trading day that moved enough:

| Title | Link | Excerpt | Date |
|---|---|---|---|
| `<symbol> <+x.x %, or −x.x %> on <day>` | the share's daily prices on Yahoo Finance, with the day in the address (`https://finance.yahoo.com/quote/CRM/history?d=2026-12-08`), so that each day is its own item and a day seen again at the next run is a duplicate | `Close <close> (previous <previous close>)` | that day at 16:00 in New York |

An unknown symbol is an error (`HTTP 404 (no quote for this symbol)` or `no quote for this symbol`), and so is an answer that is not a price series (`not a quote series`). A day without a close is skipped without error; fewer than two closes give no entry.

An `hn-search` source gives one entry per story:

| Title | Link | Excerpt | Date |
|---|---|---|---|
| the story's title | the story's own link, so the same article brought by a feed is a duplicate rather than a second item; the discussion on Hacker News (`https://news.ycombinator.com/item?id=<id>`) for a story without a link | the text of an "Ask HN" or "Show HN" story, empty otherwise | when the story was posted |

A story without a title or an id is skipped and counted as dropped; an answer that is not a search answer is an error (`not a search answer`).

Of an item the collector keeps the title, the link, the date, the source and this short excerpt. The excerpt is private.

### The language of an item

Each item is French or English. The language is read from its title and its excerpt, by the small words of each language ("comment", "les", "d'un"; "how", "the", "don't"), and nothing is sent to a service. It decides what the language filters, the French and English chart and the report say; it does not change how entries are filtered.

In doubt, the item takes the `lang` of its source. That is the case when:

- the text has too few of these words: a version number, a product name, "Salesforce acquires Momentum";
- it mixes the two languages, or its title and its excerpt are not in the same one;
- it is in a third language.

An item added by hand keeps the language the member chose.

```
npm run items:relang
npm run items:relang -- --apply
```

`items:relang` reads the language of the stored items again, in every pack and every state. It is a dry run: add `--apply` to write the changes, all together in one transaction. Running it again changes nothing.

```
en → fr (1)
source                 title
home-gardening/alerts  Comment pailler vos massifs avant l'hiver

fr → en (0)
  none

2509 items examined, 1 would change language, 214 whose text does not tell
Nothing was written. To write these changes, run: npm run items:relang -- --apply
```

- Only the language is written. The items added by hand are not examined.
- The excerpt of an old item may be gone (see the limits below): its title alone is then read, and in doubt the item keeps the language it has.

### Limits

| Limit | Value |
|---|---|
| Entries taken per source and per run | the 50 most recent; entries without a date come after the dated ones. The entries beyond the 50 are left out and not counted anywhere. |
| Time allowed for one feed | 15 seconds, for the request and the download together |
| Size of a feed | 5 MiB; a larger one is an error (`body larger than 5 MB`). A SEC submissions index may weigh 20 MiB, as those of large companies exceed 4 MiB. |
| Age | An entry is ignored when it was published more than 14 days before the previous successful run of its source, or before now on the source's first run. Exactly 14 days is kept. Entries with no date are never too old. Ignored entries are not stored. |
| Duplicates | An entry whose canonical URL is already stored in the pack is not stored again, whichever source it comes from (see below). It is a *duplicate* when another source of the pack stored it first, and is counted once for each source that gives it afterwards. It is *known* when the same source gave it before, when another source gives it again at a later run, or when it repeats inside the batch. |
| Filtered items | Deleted 90 days after they were collected, unless a member rescued them. The daily counts of each source and the misses of the filter stay. |
| Unsorted items | They expire 60 days after they were collected, or last put back in the inbox: they leave it and their excerpt is deleted. |
| Discarded items | Their excerpt is deleted 90 days after the discard. The items stay. |
| Schedule | The scheduled workflow runs four times a day (at 08:17, 12:17, 16:17 and 20:17 UTC), so a new source or term takes effect at the next run. |

The canonical URL drops the fragment (`#...`), the tracking parameters and trailing slashes, and unwraps Google redirect links (`google.com/url?...`, as in Google Alerts feeds). The tracking parameters, in any case, are `utm_*`, `sc_*`, `fbclid`, `igshid`, `gclid`, `mc_cid` and `mc_eid` (Mailchimp), `_hsenc` and `_hsmi` (HubSpot), `mkt_tok` (Marketo), `trk` (LinkedIn) and `cmp`. The host is compared in lower case. Two addresses that differ only by `http` or `https`, or by a leading `www.`, are the same; the link stored is the first one given, with its own scheme and `www.`. The same address in two packs is stored once in each.

An entry that cannot be used is dropped: it has no link or no title (or a title that is only markup), or its link is not an `http` or `https` address (`mailto:`, `javascript:`, ...). Dropped entries are not stored; `npm run collect` and `packs:check` count them in a `dropped` column.

A source that fails (HTTP error, timeout, not a feed, missing setting, ...) is reported and retried at the next run; the other sources are not affected. After 5 failures in a row it is tried once a day at most, until it succeeds or its address changes. A site that asks to wait (429 or 503 with `Retry-After`) is left alone until then, two hours at most.

A feed that answers that nothing changed since the last run (304) is not read again, unless the settings of the source, or the `terms`, `exclude` or `axes` of the pack changed: a `filtered` item that new terms let in comes back at the next run even if its feed did not change.

### An item seen again

The first source to store an address keeps it. The one exception is a `filtered` item: when a later fetch returns the same address as passing, from another source of the pack with `filter: all` or from the same source after the terms or the exclusions changed, the item is promoted to `new` and takes the axes, recorded terms, source, title, excerpt, language and dates of the passing copy. A source that gives the address of a `new`, `discarded`, `retained` or `expired` item again never changes its state or its content.

When a source returns an address that another source of the pack stored, the item keeps its content and the source is added to the item's `also_seen_in` list, once. That entry is a *duplicate* in the run report and in the daily statistics of the source (`duplicate_count`). Every other entry that matches a stored address is *known*: it appears in the `known` column of the run report and is not stored in the statistics.

The run report adds up for each source: `fetched` = `new` + `filtered` + `duplicates` + `known` + `too old` + the entries `dropped` for an unusable link (`dropped` also counts what the connector left out, which is not in `fetched`). The counters are events of a source, not distinct items: an address that one source stored as filtered and another then promoted counts as filtered for the first and as new for the second.

### Links stored more than once

```
npm run items:rehash
npm run items:rehash -- --apply
```

Each item keeps a fingerprint of its address, which tells whether the pack already has a link. When the rules above change, `items:rehash` computes the fingerprints of the stored items again, in every pack, and merges the items that turn out to be the same link. It is a dry run: add `--apply` to write the changes, all together in one transaction. Running it again changes nothing.

```
same link, merged (1)
kept                             removed                          title
#101 new (home-gardening/a-feed)  #205 new (home-gardening/alerts)  Mulch your beds this winter

same link, left apart: a member worked on each (0)
  none

2509 items examined, 1893 hashes would change, 1 item would be removed
Nothing was written. To write these changes, run: npm run items:rehash -- --apply
```

- The item kept is the oldest of those worth the same. Before age come, in this order: a retained item; one still to sort or discarded with a sheet, a review, a citation in an article or a digest, or that a member added by hand; a discarded one; one still to sort; an expired one; and last a filtered one.
- What a member did is never deleted: a retained item, one with a sheet, a review or a citation, one added by hand, or a discard while the item kept is still to sort. When such an item is not the one kept, it stays as it is and is listed as left apart: new entries go to the item kept, and the members can sort out the other.
- An expired item does not bring a link back, nor take away one that is still to sort.
- The item kept gets the other sources of those removed ("Also seen in") and their read marks. If one of those removed was rescued from the weekly sample, the item kept counts as rescued. If one of those removed was put back in the inbox, the item kept waits from that day. Its address, its text and its other dates do not change, nor do the daily statistics of the sources.
- When a discarded item is merged into a retained or another discarded one, the trace of that discard goes with it.
- Run it after the new version is in place, not before: a collection by the old version would store the links again under their old fingerprint. If that happened, run it again, which merges them.
- A collection by the new version can run before it. The collector looks for a link under its former fingerprints too, so nothing already stored comes back as new. While `--apply` writes, collections and members wait for it, a few seconds at most.

## Owners

`owner` is the GitHub login of a member of the team, for example `octocat`. It is matched ignoring case with the handle given to that member when the account was created (`npm run user:create`). It drives:

- the "My sources" filter of the inbox, which lists only the items of the sources you own;
- the pack the inbox opens when no pack is chosen: the first one, in alphabetical order, where you own at least one source that is not removed, else the first pack;
- the Owner column of the sources page.

Nothing checks that a member with that login exists.

## Checking a pack

```
npm run packs:validate
npm run packs:check -- home-gardening
```

`packs:validate` reads every pack, needs neither network nor database, and prints `<n> packs, <m> sources` on success. On failure it prints the file and the problem and exits with code 1. It stops at the first invalid file, so fix and run again. Two examples:

```
home-gardening/sources.yml: sources[1].category: Invalid option: expected one of "press"|"experts"|...
```

```
home-gardening/pack.yml: colour: unknown field
```

The path of a field is written `axes[0].keywords.fr` or `sources[1].owner`, counting from zero. It also checks that the `id` equals the folder name and that ids are unique. CI runs it on every pull request.

`packs:check -- <id>` (without an id, every pack) fetches every source of the pack live and shows what a first collection would store. It goes through the same code as the collector (link normalisation, age limit counted from now, duplicates inside the batch, filter) and writes nothing:

```
source       status  entries  newest      new  filtered  too old  dropped
green-thumb  ok           50  2026-12-07   38         4        8        0
garden-news  ok           20  2026-12-08    3        17        0        0
old-blog     stale        12  2026-07-14    0         0       12        0
3 sources: 3 ok (1 stale), 0 French ok; categories among ok sources: 2 (experts, press)
```

- `entries` is how many usable entries the source gave (feed entries, filings), 50 at most; `newest` is the date of the most recent one, or `-` when no entry has a date.
- `new` is how many of them would be stored as `new` by a first run, with the source's own `filter` and the exclusions of the pack and of the source. A `terms` source with `0` new and many `filtered` means the terms do not fit that feed: fix the terms, or use `filter: all` if the feed is wholly on topic.
- `filtered` would be stored as `filtered`: no term matches, or an excluded term does. For a source with `filter: all`, they are the excluded entries. `too old` is refused by the age limit; `dropped` cannot be used (no link or title, or a link that is no `http(s)` address). Entries that repeat an address already given by the same source are in none of the columns.
- A source that answers but looks dead shows `stale` instead of `ok`: its most recent entry is older than 90 days, or no entry has a date (this includes a feed with no entry). Only feeds can be stale: a source of filings or of stock moves is quiet by nature. `stale` is not a failure: the source counts as ok in the last line, which also gives the number of stale sources.
- A failed source shows `error: <reason>` instead of `ok`, for example `HTTP 503`, `timeout after 15000 ms`, `not a feed`, `SEC_CONTACT is not set`, `no quote for this symbol` or `network error: ...`. It reads `.env`, like the collector, so `SEC_CONTACT` can be set there. The command still exits with code 0; it exits with code 1 only when a pack file is invalid or the pack id is unknown.
- The last line counts the sources that answered, how many of them are French, and which categories they cover.

## Changing packs over time

The collector copies the pack files into the database before every run, so the files are the source of truth.

| Change | What happens |
|---|---|
| Edit the `name`, `url`, `cik`, `forms`, `symbol`, `threshold`, `query`, `points`, `lang`, `category`, `method`, `owner` or `filter` of a source | Applied at the next run. Items already stored follow the new `name` and `owner` of their source; they keep the language they were collected with, until `items:relang` is run. |
| Rename a source `id` | The new id is a new source with no history; the old one is marked removed. Items stay attached to the old source. As both feeds return the same addresses, nothing is stored twice. |
| Remove a source from `sources.yml` | It is marked removed: no longer fetched, shown as removed on the sources page and in the [log of the readjustments](#readjustments). Its items stay in the inbox. |
| Add it back with the same `id` | The same source returns, with its history. The age limit counts from its last successful run before it was removed, so what it published meanwhile is collected, within the 50 most recent entries. |
| Add, change or remove a key date | Shown on the calendar page and in the feed after the next run. Subscribed calendar apps update the event with the same `id` at their next refresh. |
| Add, change or remove the decision | Shown on the decision page after the next run. Once removed, the page answers "not found" and its tab goes. |
| Change `terms`, `exclude`, keywords or axes | Applies to the entries collected from then on. Stored items are not re-evaluated by the collector: a `new` item stays in the inbox with its axes, an axis that no longer exists is shown on old items under its id. A `filtered` item is promoted only if a feed returns it again and it now passes. To apply the change to the stored items too, run `npm run packs:refilter`, see below. |
| Remove a pack folder | The pack is archived at the next run: no longer collected, its sources marked removed, gone from the private area (inbox, sources, retained items, digests, articles) and from the list of packs on the home page. Nothing is deleted: its public pages, items, digests and articles stay reachable by their address, with a note that the watch is archived. The run prints the archived packs. |
| Put the folder back | The pack is restored with its history and its sources, as if it had never left. |
| Rename a pack `id` | This is a new pack, which starts empty. The old one is archived as above and keeps its data. |

A run that finds no pack at all archives nothing: an empty or wrong `PACKS_DIR` is a mistake, not a wish to retire every pack.

### Changing the terms or the axes

```
npm run packs:refilter -- home-gardening
npm run packs:refilter -- home-gardening --apply
```

`packs:refilter -- <id>` re-evaluates the items already stored for a pack against its current `terms`, `exclude` lists and axis keywords. It is a dry run: it writes nothing and prints what would change. Add `--apply` to write the changes, all together in one transaction. It needs `DATABASE_URL` (it reads `.env`, like the collector), but it does not sync the pack: it reads the terms, exclusions and axes from the files, so a pack that was never synced simply has no item to examine.

```
filtered → new (1)
source                      title
home-gardening/garden-news  Quel terreau pour vos semis ?

new → filtered (0)
  none

axes changed (1)
source                      title                        axes
home-gardening/green-thumb  Mulch your beds this winter  soil → soil, sowing

home-gardening: 212 items examined, 1 would become new, 0 would be set aside, 1 would change axes, 0 would have only their recorded terms updated
Nothing was written. To write these changes, run: npm run packs:refilter -- home-gardening --apply
```

- It examines only the items of the pack in state `new` or `filtered`. An item a member decided on (`retained` or `discarded`), an item added by hand and an item rescued from the weekly sample are never touched: a member chose them.
- Each item is matched like the collector does, on its stored title and excerpt, with the `filter` mode of its source: the one in the pack files, or, for a source that was removed from them, the one stored when it was last synced. With `filter: all` an item passes unless it is excluded.
- The `exclude` list of the pack applies to every item examined, that of a source to the items of this source. The list of a source is only in the pack files: once the source is removed from them, its list no longer applies, and the items it had set aside can become `new` again. To keep such items out, move the terms to the `exclude` list of the pack before you apply.
- A `filtered` item that now passes becomes `new`, with its axes. A `new` item that no longer passes becomes `filtered`; as for any filtered item, it keeps the axes its text matches. When the state stays the same but the axes found are not the same set as the stored ones, the axes are updated.
- The terms found are recorded on every item examined (see [The terms recorded on an item](#the-terms-recorded-on-an-item)). Items of which only that changes are counted in the summary, not listed.
- Nothing else changes: the date of collection, the source, the other sources that gave the link and the statistics of the sources (which describe what happened when each run collected) stay as they were.
- The collector deletes a `filtered` item 90 days after it was collected. Only what is still stored can come back: an item already deleted returns only if a feed gives it again.
- Each section lists at most 50 items and counts the rest. Running the command again right after `--apply` finds nothing to change.
- It exits with code 0 once it ran, and with code 1 on a wrong argument (no pack id, an unknown pack or option) or a database error.

## A small example

A pack on an invented topic. The addresses use `example.org`; replace them with real feeds.

`packs/home-gardening/pack.yml`

```yaml
id: home-gardening
name:
  fr: Jardinage à la maison
  en: Home gardening
description:
  fr: Techniques, outils et calendrier du potager familial.
  en: Techniques, tools and seasonal calendar for a family vegetable garden.
terms:
  - vegetable garden
  - potager
  - compost*
  - raised bed*
  - seed*
axes:
  - id: soil
    name:
      fr: Sol et compost
      en: Soil and compost
    keywords:
      fr: [sol, compost*, terreau]
      en: [soil, compost*, mulch]
    queries:
      - how to improve clay soil
  - id: sowing
    name:
      fr: Semis
      en: Sowing
    keywords:
      fr: [semis, graine*]
      en: [sowing, seed*, seedling*]
tags:
  - hobby
```

`packs/home-gardening/sources.yml`

```yaml
sources:
  - id: green-thumb
    name: Green Thumb Weekly
    url: https://greenthumb.example.org/feed.xml
    type: rss
    lang: en
    category: experts
    method: pull
    owner: octocat
    filter: all        # a blog that only talks about gardening
  - id: garden-news
    name: Garden News
    url: https://garden-news.example.org/rss
    type: rss
    lang: en
    category: press
    method: pull
    owner: octocat     # filter defaults to terms: a general feed, the terms sort it
```

What the collector does with four entries:

| Entry | `green-thumb` (`all`) | `garden-news` (`terms`) |
|---|---|---|
| "Seedlings for a raised bed" | `new`, axis `sowing` | `new` (matches `raised bed*` and `seed*`), axis `sowing` |
| "Quel terreau pour vos semis ?" | `new`, axes `soil` and `sowing` | `filtered`: no term matches, although two axes do |
| "Mulch your beds this winter" | `new`, axis `soil` | `filtered`: `mulch` labels the axis but is not a term |
| "Weekend market roundup" | `new`, no axis | `filtered` |

The filtered entries are not lost. If `semis` were added to `terms`, the French article would pass the next time a feed returns it, or at once with `npm run packs:refilter -- home-gardening --apply`.

## Adding a pack

1. Create the folder `packs/<id>/`, with an id that follows the slug rule.
2. Write `pack.yml` and `sources.yml` as described above. Set `id` in `pack.yml` to the folder name, and give every source an `owner`.
3. Run `npm run packs:validate`, then `npm run packs:check -- <id>`, and adjust the terms until the `new` and `filtered` columns look right.
4. Open a pull request. CI runs the validation.
