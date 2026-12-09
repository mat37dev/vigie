# Vigie

Vigie est un moteur de veille technologique open source. Une veille est décrite par un pack, un ensemble de fichiers YAML qui liste les sources à suivre. Vigie collecte les éléments publiés par ces sources, permet aux membres d'une équipe de les trier dans une boîte privée, puis publie le résultat.

De chaque élément collecté, Vigie ne garde que le titre, le lien, la date, la source et l'extrait court fourni par le flux. L'extrait reste privé et n'est jamais affiché sur les pages publiques.

[English version](README.md)

## Le cycle de veille

```
définir -> sources -> collecter -> qualifier -> publier -> réajuster
   ^                                                          |
   +----------------------------------------------------------+
```

1. Définir le sujet de la veille et la question à laquelle elle répond.
2. Lister les sources qui valent d'être suivies.
3. Collecter leurs éléments depuis des flux et des API officielles.
4. Qualifier chaque élément : le garder, l'écarter, ou noter pourquoi il compte.
5. Publier ce qui a été gardé.
6. Réajuster le sujet et les sources d'après ce que la veille a montré.

## État du projet

Développement initial. Phase 1 : la collecte.

## Lancer en local

Il faut Node.js 22 ou plus récent.

```
npm install
cp .env.example .env
npm run dev
```

Le site est alors disponible sur http://localhost:3000, qui redirige vers `/fr`. La version anglaise est sur `/en`.

Vérifications :

```
npm run lint
npm run typecheck
npm test
npm run build
```

## Se connecter

Les inscriptions sont fermées : les comptes se créent en ligne de commande, par une personne qui a accès à la base. Définir `DATABASE_URL` et `BETTER_AUTH_SECRET` (au moins 32 caractères), puis appliquer les migrations :

```
npm run db:migrate
```

Écrire le mot de passe dans un fichier hors du dépôt (jamais sur la ligne de commande), par exemple `~/vigie-password.txt`, puis créer l'utilisateur. Dans un shell POSIX :

```
export USER_EMAIL=vous@example.com
export USER_NAME="Votre Nom"
export USER_HANDLE=votre-identifiant-github
export PASSWORD_FILE=~/vigie-password.txt
npm run user:create
```

Dans PowerShell :

```
$env:USER_EMAIL = "vous@example.com"
$env:USER_NAME = "Votre Nom"
$env:USER_HANDLE = "votre-identifiant-github"
$env:PASSWORD_FILE = "$HOME\vigie-password.txt"
npm run user:create
```

Le mot de passe fait de 12 à 128 caractères. L'identifiant est celui du membre sur GitHub, comparé au champ `owner` des sources ; il est stocké en minuscules et doit être unique. Supprimer ensuite le fichier du mot de passe. La page de connexion est sur `/fr/login` et `/en/login`.

Les tentatives de connexion sont limitées à 5 par 300 secondes, comptées par adresse client lue dans l'en-tête `X-Forwarded-For`. C'est fiable chez un hébergeur qui réécrit cet en-tête (Vercel le fait). Derrière un autre proxy, configurer les proxys de confiance de la bibliothèque d'authentification avant d'exposer le site. Définir `BETTER_AUTH_URL` avec l'origine à laquelle le site est servi.

## Mettre en ligne

Le site tourne chez tout hébergeur capable de faire fonctionner une application Next.js à côté d'une base Postgres. Sur Vercel :

1. Importer le dépôt et choisir `npm run build:vercel` comme commande de construction : elle applique les migrations en attente avant de construire.
2. Définir les variables d'environnement : `DATABASE_URL`, `BETTER_AUTH_SECRET` (une chaîne aléatoire d'au moins 32 caractères, différente de celle des autres environnements) et `BETTER_AUTH_URL` (l'origine à laquelle le site est servi, par exemple `https://example.org`).
3. Donner leur propre base aux déploiements d'aperçu, pour qu'une pull request ne migre ni ne lise jamais les données de production.
4. Choisir pour les fonctions une région proche de la base.
5. Créer les premiers utilisateurs avec `npm run user:create` (voir [Se connecter](#se-connecter)), `DATABASE_URL` pointant vers la base de production.

Ne jamais enregistrer une adresse de connexion ou un secret dans le dépôt : ils vont dans les réglages de l'hébergeur et dans les secrets du dépôt. La collecte planifiée (voir [Lancer la collecte](#lancer-la-collecte)) écrit dans la même base de production.

## Non affilié

Vigie est un projet indépendant, non affilié à Salesforce.

*Vigie is an independent project, not affiliated with Salesforce.*

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md) (en anglais).

## Licence

MIT, voir [LICENSE](LICENSE).
