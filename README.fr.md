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

## Non affilié

Vigie est un projet indépendant, non affilié à Salesforce.

*Vigie is an independent project, not affiliated with Salesforce.*

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md) (en anglais).

## Licence

MIT, voir [LICENSE](LICENSE).
