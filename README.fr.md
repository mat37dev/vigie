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

Les inscriptions sont fermées : les comptes se créent en ligne de commande, par une personne qui a accès à la base. Mettre le mot de passe dans un fichier (jamais sur la ligne de commande), puis lancer :

```
USER_EMAIL=vous@example.com USER_NAME="Votre Nom" USER_HANDLE=votre-identifiant-github PASSWORD_FILE=./password.txt npm run user:create
```

Le mot de passe fait de 12 à 128 caractères. L'identifiant est celui du membre sur GitHub, comparé au champ `owner` des sources. Supprimer ensuite le fichier du mot de passe. `DATABASE_URL` et `BETTER_AUTH_SECRET` (au moins 32 caractères) doivent être définis. La page de connexion est sur `/fr/login` et `/en/login`.

## Non affilié

Vigie est un projet indépendant, non affilié à Salesforce.

*Vigie is an independent project, not affiliated with Salesforce.*

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md) (en anglais).

## Licence

MIT, voir [LICENSE](LICENSE).
