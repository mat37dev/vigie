# Contributing

Everything in this repository is written in English, except `README.fr.md` and `messages/fr.json`.

## Workflow

One issue, one branch, one pull request.

1. Open or pick an issue. Say what you take on.
2. Create a branch named `feat/<n>-<slug>` for a feature or `fix/<n>-<slug>` for a bug fix, where `<n>` is the issue number and `<slug>` a few words describing it, for example `feat/12-feed-collector` or `fix/23-phase-1-hardening`.
3. Commit with [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:`, `chore:`, `ci:`.
4. Open a pull request whose description contains `Closes #<n>`.
5. The `CI` check must be green before the pull request is merged.

## Running the checks

You need Node.js 22 or later.

```
npm ci
npm run lint
npm run typecheck
npm test
npm run packs:validate
npm run build
```

CI runs the same commands. Run them before opening a pull request.

CI also runs an end-to-end smoke test (`npm run test:e2e`, in `e2e/`) on a real Postgres and in a real browser: migrations, the account script, a collection from a local feed, sign-in, the inbox, sign-out. To run it yourself you need an empty Postgres and a build; it never reaches the network:

```
docker run -d --name vigie-e2e-pg -e POSTGRES_PASSWORD=vigie-e2e -e POSTGRES_DB=vigie_e2e -p 127.0.0.1:54329:5432 postgres:18
export DATABASE_URL=postgres://postgres:vigie-e2e@127.0.0.1:54329/vigie_e2e
export BETTER_AUTH_SECRET=e2e-only-secret-with-at-least-32-characters
export BETTER_AUTH_URL=http://127.0.0.1:3100
export PACKS_DIR=e2e/fixtures/packs
npx playwright install chromium
npm run build
npm run test:e2e
docker rm -f vigie-e2e-pg
```

The same job runs the tests in `tests/postgres/` (`npm run test:postgres`), about writes that happen at the same time: they need several connections, and the in-memory database of `npm test` has only one. They create a database of their own on the server and drop it at the end. A write that touches several items must lock them in the order given in `src/db/item-lock.ts`, and one that touches several sources starts with `lockSources` (`src/db/source-lock.ts`).

```
docker run -d --name vigie-test-pg -e POSTGRES_PASSWORD=vigie-test -p 127.0.0.1:54330:5432 postgres:18
export TEST_DATABASE_URL=postgres://postgres:vigie-test@127.0.0.1:54330/postgres
npm run test:postgres
docker rm -f vigie-test-pg
```

When the database schema changes, generate the migration with `npm run db:generate -- --name <short-name>` and commit the files it creates in `drizzle/`. Migrations are additive: never edit one that has been merged.

## Changing a pack

[packs/README.md](packs/README.md) describes every field. When a source brings noise, try an `exclude` list before removing it: at the top of `pack.yml` it applies to every source, on a source in `sources.yml` to that source only. It takes the same kind of terms as `terms` (whole words, case and accents ignored, `*` at the end for a prefix) and always wins, also with `filter: all`.

Before opening the pull request, run `npm run packs:validate`, then `npm run packs:check -- <pack>` to see how many entries of each source would be kept. The items already stored follow only when someone runs `npm run packs:refilter -- <pack>`: it shows the changes, writes them with `--apply`, and never touches an item a member kept, discarded, added or rescued.

When a pull request adds or removes sources, or changes the terms, say why in `readjustments` of `pack.yml` (its day, its number, a short summary in French and English): the method page of the pack publishes it. The monthly readjustment also updates `readjusted`. See [Readjustments](packs/README.md#readjustments).

## What the project keeps

Of a collected item, keep only the title, the link, the date, the source and the feed's short excerpt (500 characters at most). The excerpt is private and is not rendered on public pages. No secrets in the repository; `.env.example` lists the variables, with empty values.

## Styles

Styles use [Tailwind CSS](https://tailwindcss.com/) v4, as utility classes in the components. The design tokens (colours for light and dark, fonts, widths) live in `src/app/globals.css`; use them (`bg-paper`, `text-ink`, `bg-signal`, `max-w-page`...) rather than raw colour values. Class lists shared by several pages are in `src/components/ui.ts`. The fonts are self-hosted through `next/font` in `src/app/fonts.ts`. The preview images of shared links (`src/public/preview-image.tsx`) are drawn with the same fonts, kept as files in `assets/fonts` with their licence (SIL Open Font License), and repeat the colours they use.

## Translations

Every string shown in the interface exists in `messages/fr.json` and `messages/en.json`. A test checks that both files have the same keys and no empty value.

The browser does not receive all of them. A component that runs there (`"use client"`, or imported by one that does) finds only the namespaces listed on the `ClientMessages` of the nearest layout: `src/app/[locale]/layout.tsx` for the public pages, `src/app/[locale]/app/layout.tsx` for the member area. A test follows the imports and fails when a namespace is missing from a list, or no longer needed there; it says which one, and where.
