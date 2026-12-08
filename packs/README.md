# Packs

A pack describes one watch: the terms it follows, the axes it is organised around, and the feeds it reads. Packs are plain YAML files; the collector and the site read them, nothing else defines a watch.

Each pack is a folder `packs/<id>/` with two files:

```
packs/
  web-performance/
    pack.yml       the watch itself
    sources.yml    the feeds it reads
```

Files directly under `packs/` (such as this README) are ignored. A folder without a `pack.yml` is an error.

## Conventions

- Every `id` (pack, axis, source) is a lowercase slug: letters and digits separated by single hyphens, matching `^[a-z0-9]+(-[a-z0-9]+)*$`.
- Fields shown as `{ fr, en }` are localized and both languages are required.
- Unknown fields are rejected, so a typo in a field name is reported instead of silently ignored.

## `pack.yml`

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | slug | yes | Must equal the folder name. |
| `name` | `{ fr, en }` | yes | Display name. |
| `description` | `{ fr, en }` | yes | One or two sentences on what the pack watches. |
| `terms` | list of strings | yes, at least one | Terms an item must mention to be kept by sources whose `filter` is `terms`. |
| `axes` | list | yes (may be empty) | Themes the pack is split into. Axis ids are unique within the pack. |
| `tags` | list of strings | no, default `[]` | Free-form labels for the pack. |

Each entry of `axes`:

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | slug | yes | Unique within the pack. |
| `name` | `{ fr, en }` | yes | Display name. |
| `keywords` | `{ fr: [...], en: [...] }` | yes | Words that place an item on this axis, per language. Either list may be empty. |
| `queries` | list of strings | no, default `[]` | Search queries associated with the axis. |

## `sources.yml`

The file has a single key, `sources`, holding a list (which may be empty). Source ids are unique within the pack.

| Field | Type | Required | Description |
|---|---|---|---|
| `id` | slug | yes | Unique within the pack. |
| `name` | string | yes | Display name of the source. |
| `url` | string | yes | Feed URL, `http` or `https`. |
| `type` | `rss` | yes | Feed kind. Only `rss` is supported. |
| `lang` | `fr` or `en` | yes | Language of the feed. |
| `category` | see below | yes | Kind of source. |
| `method` | `push` or `pull` | yes | How the feed is collected. |
| `owner` | string | yes | GitHub login of the member responsible for the source: alphanumeric characters and single hyphens, 1 to 39 characters. |
| `filter` | `terms` or `all` | no, default `terms` | `terms` keeps only items that match the pack terms; `all` keeps every item. |

Categories: `press`, `experts`, `video-podcast`, `events`, `communities`, `official`, `search`.

## Full example

`packs/web-performance/pack.yml`

```yaml
id: web-performance
name:
  fr: Performance web
  en: Web performance
description:
  fr: Mesures, outils et pratiques pour des sites web rapides.
  en: Measurements, tools and practices for fast websites.
terms:
  - web performance
  - core web vitals
  - largest contentful paint
axes:
  - id: metrics
    name:
      fr: Métriques
      en: Metrics
    keywords:
      fr: [métrique, mesure]
      en: [metric, lcp, inp, cls]
    queries:
      - core web vitals
  - id: tooling
    name:
      fr: Outils
      en: Tooling
    keywords:
      fr: [outil, audit]
      en: [tool, audit, lighthouse]
tags:
  - frontend
```

`packs/web-performance/sources.yml`

```yaml
sources:
  - id: web-dev
    name: web.dev blog
    url: https://web.dev/blog/feed.xml
    type: rss
    lang: en
    category: official
    method: pull
    owner: octocat
  - id: perf-weekly
    name: Perf Weekly
    url: https://example.org/perf-weekly/feed.xml
    type: rss
    lang: en
    category: experts
    method: pull
    owner: octocat
    filter: all
```

## Adding a pack

1. Create the folder `packs/<id>/`, with an id that follows the slug rule.
2. Write `pack.yml` and `sources.yml` as described above. Set `id` in `pack.yml` to the folder name.
3. Check the pack: `npm run packs:validate` prints `<n> packs, <m> sources` on success. On failure it prints the offending file and field and exits with code 1.
4. Open a pull request. CI runs the same validation.
