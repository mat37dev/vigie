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

Early development. Phase 1: collection.

## Run it locally

You need Node.js 22 or later.

```
npm install
cp .env.example .env
npm run dev
```

The site is then available at http://localhost:3000, which redirects to `/fr`. The English version is at `/en`.

Checks:

```
npm run lint
npm run typecheck
npm test
npm run build
```

## Sign in

Sign-up is closed: accounts are created from the command line by someone with access to the database. Put the password in a file (never on the command line), then run:

```
USER_EMAIL=you@example.com USER_NAME="Your Name" USER_HANDLE=your-github-handle PASSWORD_FILE=./password.txt npm run user:create
```

The password must be 12 to 128 characters long. The handle is the member's GitHub handle, matched against the `owner` of the sources. Delete the password file afterwards. `DATABASE_URL` and `BETTER_AUTH_SECRET` (at least 32 characters) must be set. The login page is at `/fr/login` and `/en/login`.

## Not affiliated

Vigie is an independent project, not affiliated with Salesforce.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT, see [LICENSE](LICENSE).
