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

When the database schema changes, generate the migration with `npm run db:generate -- --name <short-name>` and commit the files it creates in `drizzle/`. Migrations are additive: never edit one that has been merged.

## What the project keeps

Of a collected item, keep only the title, the link, the date, the source and the feed's short excerpt (500 characters at most). The excerpt is private and is not rendered on public pages. No secrets in the repository; `.env.example` lists the variables, with empty values.

## Styles

Styles use [Tailwind CSS](https://tailwindcss.com/) v4, as utility classes in the components. The design tokens (colours for light and dark, fonts, widths) live in `src/app/globals.css`; use them (`bg-paper`, `text-ink`, `bg-signal`, `max-w-page`...) rather than raw colour values. Class lists shared by several pages are in `src/components/ui.ts`. The fonts are self-hosted through `next/font` in `src/app/fonts.ts`.

## Translations

Every string shown in the interface exists in `messages/fr.json` and `messages/en.json`. A test checks that both files have the same keys and no empty value.
