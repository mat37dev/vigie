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

Développement initial. La phase 1, la collecte, est en place : la veille Salesforce est collectée plusieurs fois par jour et triée dans la boîte privée. Le site est en ligne sur https://vigie-tech.vercel.app ; ses pages publiques arrivent avec la phase suivante.

## Packs

Une veille est décrite par un pack : un dossier de deux fichiers YAML sous `packs/`. [packs/README.md](packs/README.md) (en anglais) détaille chaque champ, la façon dont les termes sont comparés, comment exclure le bruit, ce que lit la collecte et comment vérifier un pack avant d'ouvrir une pull request, avec un petit exemple.

Les `terms` d'un pack disent quelles entrées garder. Une liste `exclude` facultative, dans `pack.yml` pour toutes les sources ou sur une source dans `sources.yml`, dit lesquelles rejeter. Elle suit les mêmes règles de comparaison et l'emporte toujours, même pour une source qui prend tout (`filter: all`) : l'entrée n'arrive pas dans la boîte à trier.

## Lancer en local

Il faut Node.js 22 ou plus récent.

```
npm install
cp .env.example .env
npm run dev
```

Renseigner d'abord `.env` (voir les commentaires de `.env.example`). Next.js le lit, et les scripts en ligne de commande (`db:migrate`, `collect`, `packs:check`, `packs:refilter`, `items:rehash`, `items:relang`, `user:create`) aussi : ils chargent le `.env` du dossier courant quand il existe. Une variable déjà définie dans l'environnement l'emporte sur le fichier. En CI et chez un hébergeur il n'y a pas de `.env` et les variables viennent de l'environnement.

Le site est alors disponible sur http://localhost:3000, qui redirige vers `/fr`. La version anglaise est sur `/en`.

Vérifications :

```
npm run lint
npm run typecheck
npm test
npm run packs:validate
npm run build
```

## Lancer la collecte

La collecte lit les packs du dossier `packs/`, interroge chaque source et enregistre ce qui est nouveau. Il lui faut `DATABASE_URL`, dans l'environnement ou dans `.env`, et une base à jour. Pour un Postgres hébergé qui le permet, mettre `sslmode=verify-full` dans l'adresse de connexion : le pilote `pg` prévient que le sens de `sslmode=require` va changer.

```
npm run db:migrate
npm run collect
```

`db:migrate` peut tourner depuis plusieurs endroits en même temps (votre poste, la collecte planifiée, la construction chez l'hébergeur) : chaque lancement prend un verrou dans la base et un second attend la fin du premier. Ce verrou demande une connexion directe, pas une connexion qui passe par un répartiteur de connexions (pooler) en mode transaction. Une adresse Neon avec pooler (`…-pooler.…neon.tech`) est changée automatiquement en adresse directe ; chez un autre fournisseur dont `DATABASE_URL` passe par un pooler, définir `MIGRATION_DATABASE_URL` avec l'adresse directe. La commande indique la connexion utilisée.

Elle affiche une ligne par source (entrées lues, nouveautés, liens qu'une autre source du pack avait déjà apportés (doublons), entrées déjà connues, entrées écartées car inutilisables, erreurs) et ne sort en erreur que si l'exécution elle-même a échoué ou si toutes les sources ont échoué ; une source en panne est signalée sans arrêter les autres. Deux lancements de suite n'insèrent rien la seconde fois. Les entrées publiées plus de 14 jours avant le dernier passage réussi sur leur source (avant maintenant, au premier passage) sont ignorées.

Chaque passage fait aussi le ménage dans la base : les infos écartées par les termes sont supprimées au bout de 90 jours, de même que les sessions expirées et les compteurs de tentatives de connexion inactifs depuis un jour. Une info que personne n'a triée en 60 jours expire : elle sort de la boîte à trier et son extrait est supprimé définitivement. Son lien reste connu, donc une source qui le redonne ne la fait pas revenir. Une info remise dans la boîte a de nouveau 60 jours. L'extrait d'une info écartée par un membre est supprimé définitivement 90 jours après cette décision ; l'info elle-même reste, pour les comptes et pour que son lien reste connu. L'extrait d'une info gardée n'est pas touché.

Deux commandes voisines se passent de base : `npm run packs:validate` vérifie les fichiers des packs, et `npm run packs:check -- <pack>` interroge en direct chaque source d'un pack et montre ce qu'un premier passage de collecte enregistrerait.

Après avoir changé les termes, les exclusions ou les axes d'un pack, `npm run packs:refilter -- <pack>` montre comment les infos déjà enregistrées changeraient (à blanc : rien n'est écrit) ; avec `--apply`, il écrit les changements. Elle a besoin de la base. Voir [packs/README.md](packs/README.md#changing-the-terms-or-the-axes).

Après le passage à une version qui compare les liens autrement (elle ignore maintenant `http` ou `https`, `www.` et davantage de paramètres de suivi), `npm run items:rehash` montre combien d'infos enregistrées changeraient d'empreinte et lesquelles sont un même lien enregistré plusieurs fois (à blanc : rien n'est écrit) ; avec `--apply`, il écrit les changements et fusionne ces infos. À lancer une fois que la nouvelle version est celle qui collecte. Elle a besoin de la base. Voir [packs/README.md](packs/README.md#links-stored-more-than-once).

La langue d'une info, français ou anglais, est lue dans son titre et son extrait ; en cas de doute, c'est celle de sa source (voir [packs/README.md](packs/README.md#the-language-of-an-item)). `npm run items:relang` montre quelles infos enregistrées changeraient de langue avec les règles actuelles (à blanc : rien n'est écrit) ; avec `--apply`, il écrit les changements. À lancer une fois après le passage depuis une version qui donnait à chaque info la langue de sa source. Elle a besoin de la base.

Outre les flux, une source peut lire les dépôts d'une société auprès de l'autorité boursière américaine, la SEC (`type: sec-filings`, voir [packs/README.md](packs/README.md#sec-filings)). La SEC demande aux clients automatisés de donner un contact : ces sources ont besoin de `SEC_CONTACT`, une adresse e-mail ou web où joindre les personnes qui font tourner la collecte ; sans elle, elles échouent avec `SEC_CONTACT is not set` et les autres sources sont collectées comme d'habitude.

Une source peut aussi suivre la clôture quotidienne d'une action cotée aux États-Unis (`type: stock-move`, voir [packs/README.md](packs/README.md#stock-move)) : un jour où la clôture a bougé d'au moins un seuil, 5 % par défaut, devient un élément à trier, avec la variation et la date. Les cours viennent de Yahoo Finance, gratuit et sans clé ; il n'y a pas d'affichage des cours en direct.

Une source peut enfin suivre une recherche Hacker News (`type: hn-search`, voir [packs/README.md](packs/README.md#hn-search)) : les dernières histoires qui correspondent à la recherche, avec au besoin un minimum de points, lues sur le service de recherche officiel de Hacker News, gratuit et sans clé.

### Collecte planifiée

`.github/workflows/collect.yml` lance la collecte quatre fois par jour (à 08:17, 12:17, 16:17 et 20:17 UTC) ; on peut aussi la déclencher à la main depuis l'onglet Actions ou avec `gh workflow run Collect`. Elle applique d'abord les migrations en attente, et son résumé d'exécution liste chaque source. La tâche tourne dans un environnement GitHub nommé `collect`, qui garde l'adresse de connexion. Pour l'utiliser dans votre copie du dépôt, créez cet environnement, ouvrez-le à la seule branche `main`, pour qu'un workflow lancé depuis une autre branche ne puisse jamais lire la base de production, et ajoutez-y le secret :

```
gh api -X PUT repos/<owner>/<repo>/environments/collect -F "deployment_branch_policy[protected_branches]=false" -F "deployment_branch_policy[custom_branch_policies]=true"
gh api -X POST repos/<owner>/<repo>/environments/collect/deployment-branch-policies -f name=main -f type=branch
gh secret set DATABASE_URL --env collect
gh secret set CRON_SECRET --env collect
gh variable set SITE_URL --env collect
```

(ou Settings → Environments → New environment, avec « Selected branches » réglé sur `main`). Si un pack a une source `sec-filings`, ajoutez le contact de la même façon (`gh secret set SEC_CONTACT --env collect`) : en secret, il reste hors des journaux publics des exécutions. `CRON_SECRET`, avec la même valeur que chez l'hébergeur, et `SITE_URL`, l'adresse du site, permettent au passage de rafraîchir les pages publiques à la fin (voir [Le cache des pages publiques](#le-cache-des-pages-publiques)) ; sans eux il prévient, et rien d'autre ne change.

Aucun passage n'est prévu entre 03:00 et 08:00 UTC : les flux des chaînes YouTube sont souvent en panne à ce moment-là (du 17 au 31 décembre 2026, chaque passage entre 06:00 et 08:00 UTC a reçu HTTP 503). Si la panne se déplace, un autre passage de la journée collecte les vidéos.

GitHub traite les exécutions planifiées au mieux : il peut en retarder ou en sauter beaucoup, et il désactive les workflows planifiés après 60 jours sans activité dans le dépôt. Une exécution demandée à la main n'est pas sautée, alors le site garde lui-même un minimum : sur Vercel, une tâche planifiée (`vercel.json`) appelle `/api/cron/collect` chaque matin entre 09:00 et 10:00 UTC, et la route lance le workflow quand la dernière collecte réussie (terminée, avec au moins une source lue) a plus de 12 heures. Avec ces horaires, elle remplace surtout un passage du matin que GitHub a sauté. Il lui faut deux variables d'environnement chez l'hébergeur :

- `CRON_SECRET` : une chaîne aléatoire d'au moins 16 caractères. Vercel l'envoie à chaque appel planifié ; tout autre appel est refusé. La collecte l'envoie aussi, pour rafraîchir les pages publiques.
- `GITHUB_DISPATCH_TOKEN` : un jeton d'accès personnel « fine-grained » (GitHub → Settings → Developer settings → Fine-grained tokens) limité à ce dépôt, avec la seule permission *Actions: Read and write*, qui lui permet de lancer des workflows et rien d'autre. Donnez-lui une date d'expiration et notez-la, pour le renouveler à temps.

Sans elles, la route répond par une erreur et rien d'autre ne change : le planning GitHub continue. `GITHUB_REPOSITORY` (`propriétaire/nom`) est facultatif, pour une copie du dépôt sous un autre nom. La page des sources de l'espace privé indique quand la dernière collecte a eu lieu et prévient quand aucune n'a eu lieu depuis plus d'un jour.

Une source qui échoue 5 fois de suite n'est plus essayée qu'une fois par jour au plus, jusqu'à une réussite. L'attente est de 25 heures plutôt que 24 : chaque essai tombe plus tard dans la journée que le précédent, et un flux en panne à certaines heures seulement n'est pas essayé à ces heures-là pour toujours. Une source laissée de côté à un passage est marquée `skipped` dans le résumé du passage : elle ne compte ni comme lue ni comme en échec. Changer l'adresse d'une source dans son pack, ou la remettre, la fait essayer au passage suivant.

Un site qui répond 429 ou 503 avec un en-tête `Retry-After` n'est pas en panne, il demande d'attendre : la source est marquée `postponed` dans le résumé du passage et « Reportée » sur la page des sources, ne compte ni comme lue ni comme en échec, et n'est plus sollicitée jusqu'à l'heure donnée. L'attente est de deux heures au plus, quoi que dise l'en-tête, pour ne jamais faire manquer le passage prévu suivant. Une valeur illisible ou passée est un échec ordinaire. Une source sans cesse reportée n'est pas lue non plus : elle est en panne au bout de deux jours et ses essais s'espacent, comme pour les autres.

La collecte garde l'`ETag` et le `Last-Modified` de la dernière réponse dont elle a enregistré les infos, et les renvoie. Un site qui répond 304 n'a rien de nouveau : la source est marquée `unchanged` dans le résumé, ce qui compte comme une lecture, sans entrée. Un flux est tout de même relu en entier quand les réglages de la source ou ce qui sert au filtre du pack (`terms`, `exclude`, `axes`) ont changé, après `packs:refilter --apply`, et au premier passage de chaque jour (UTC), au cas où un site répondrait à tort que rien n'a changé. Les cours de bourse sont toujours relus en entier.

N'importe quelle base Postgres joignable depuis GitHub convient ; l'offre gratuite d'un Postgres hébergé suffit. Gardez une base ou une branche à part pour le développement local, afin que les essais de nouvelles sources n'atteignent jamais les données du site en ligne.

Sur votre propre serveur, `npm run collect:schedule` fait de même sans GitHub : il collecte une fois au démarrage, puis aux heures de `COLLECT_TIMES` (UTC, 08 h 17, 14 h 17 et 20 h 17 par défaut ; ce planificateur est à l'heure, trois passages par jour suffisent), et reste lancé. Le service `scheduler` de [Docker Compose](#héberger-soi-même-avec-docker-compose) l'utilise.

## Se connecter

Les inscriptions sont fermées : les comptes se créent en ligne de commande, par une personne qui a accès à la base. Définir `DATABASE_URL` et `BETTER_AUTH_SECRET` (au moins 32 caractères) dans `.env` ou dans l'environnement, puis appliquer les migrations :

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

Ces variables peuvent aussi aller dans `.env`, avec le chemin complet du fichier du mot de passe (`~` n'y est pas développé). Dans PowerShell :

```
$env:USER_EMAIL = "vous@example.com"
$env:USER_NAME = "Votre Nom"
$env:USER_HANDLE = "votre-identifiant-github"
$env:PASSWORD_FILE = "$HOME\vigie-password.txt"
npm run user:create
```

Le mot de passe fait de 12 à 128 caractères. L'identifiant est celui du membre sur GitHub, comparé au champ `owner` des sources ; il est stocké en minuscules et doit être unique. Supprimer ensuite le fichier du mot de passe. La page de connexion est sur `/fr/login` et `/en/login`. Une fois connecté, un membre change son mot de passe sur la page de son compte (`/<locale>/app/account`, « Mon compte » dans l'en-tête) : le mot de passe actuel, puis le nouveau deux fois, avec la même règle de longueur ; ses autres sessions sont déconnectées.

Les tentatives de connexion, et celles de changer de mot de passe, sont limitées chacune à 5 par 300 secondes, comptées par adresse client. Par défaut, l'adresse est lue dans l'en-tête `X-Forwarded-For`, et n'est retenue que s'il n'en contient qu'une : c'est fiable chez un hébergeur qui réécrit cet en-tête (Vercel le fait). Derrière un autre proxy, définir `TRUSTED_PROXIES` avant d'exposer le site (voir [Réglages pour héberger soi-même](#réglages-pour-héberger-soi-même)). Définir `BETTER_AUTH_URL` avec l'origine à laquelle le site est servi.

## La boîte à trier

La connexion ouvre la page « Aujourd'hui » (`/<locale>/app/today`), premier lien de l'en-tête avec le nombre de nouveaux éléments à trier : ce qu'il y a à faire dans les packs du membre (ceux dont il possède une source, ou tous s'il n'en possède aucune). Aujourd'hui : trier les nouveaux éléments (ceux qui attendent depuis plus de 4 jours sont comptés à part, et ceux qui expirent d'ici 7 jours sont annoncés), recouper les fiches gardées dont le critère « recoupé » n'est pas coché, et relire les fiches que les autres membres ont soumises. Cette semaine : publier la synthèse de la semaine, qui passe dans les tâches du jour à partir du jeudi. Cette semaine aussi, si besoin : regarder les sources, en une seule tâche pour toutes celles qui n'ont pas été lues depuis 2 jours ou plus et celles du fil officiel devenues muettes (voir plus bas). Plus tard : réajuster les sources un mois après le dernier réajustement (la date `readjusted` de `pack.yml`). Chaque tâche a son bouton vers la bonne page, et une tâche faite est cochée et grisée. À côté : le nombre d'éléments triés par le membre chaque jour de la semaine, ce que chaque membre a fait cette semaine (voir plus bas), l'état de la veille (la dernière collecte, en rouge après 26 heures sans collecte, les sources en erreur, les éléments gardés, les synthèses publiées) et la routine.

« L'équipe cette semaine » compte, pour chaque membre et sur tous les packs, les éléments triés (gardés ou écartés, chacun de ceux d'un tri par lot compris), les fiches écrites, les relectures faites et les articles publiés, du lundi au dimanche à l'heure de Paris, comme les synthèses. Les membres sont dans l'ordre de leur nom. Un élément expiré ou remis dans la boîte n'est pas compté, une fiche compte la semaine où elle a été écrite, même modifiée plus tard, et un article compte pour le membre qui l'a commencé, la semaine de sa publication. Le travail d'un compte supprimé n'est pas affiché.

La page des sources donne l'état de chaque source, celles à regarder en premier : **en panne** (aucune lecture réussie depuis 2 jours ou plus, avec au moins deux échecs de suite), **muette** (elle répond, mais n'a donné aucun nouveau lien depuis 60 jours, ou aucun deux semaines après sa première lecture), puis celles dont le dernier essai a échoué, puis celles que leur site a **reportées** (voir plus haut). Elle montre aussi le nombre d'échecs de suite et la date de la dernière info qui a passé le filtre. Un flux dont tous les liens sont écartés par les termes, ou sont des doublons, n'est pas muet : une note sous la date le dit. Les sources calmes par nature (documents officiels, variations de cours, recherches Hacker News) ne sont jamais dites muettes. Au-dessus des tableaux, un graphique montre les 30 dernières collectes, tous packs confondus : les sources en échec, celles qui ont été lues et les nouvelles infos, chacune à sa propre échelle, pour qu'un échec parmi soixante sources reste visible. Un trait pointillé marque plus de 26 heures sans collecte enregistrée ; une collecte interrompue ne l'est pas.

Une fois connecté, chaque membre trie les éléments d'un pack dans la boîte à trier : il ouvre un élément depuis son titre, puis l'écarte ou le laisse pour plus tard (un écart peut être annulé pendant dix minutes). Chaque membre a son propre statut de lecture : un élément devient lu quand on l'ouvre depuis son titre, et un bouton le marque lu ou non lu à la main. Les éléments non lus portent une pastille jaune, le compteur dit combien il en reste, et le filtre « Non lues » ne montre qu'eux. « Tout marquer comme lu » marque comme lus les éléments de la page affichée, pour soi seul, et peut être annulé pendant dix minutes. La barre d'annulation peut être fermée ; quand l'élément a changé entre-temps (remis dans un autre onglet, par exemple), elle dit qu'il n'y a plus rien à annuler. « Mes sources » ne garde que les sources dont on est responsable. Quand d'autres sources du pack ont apporté le même lien, l'info l'indique (« Vue aussi dans » suivi de leurs noms), dans la boîte à trier et sur sa page ; le filtre « Relayées » ne garde que ces infos, signe que la nouvelle compte. Chaque info affiche son format, en un mot avec une icône et une couleur : article, vidéo, podcast, mise à jour, document officiel ou bourse. La collecte le lit dans le lien (YouTube, Vimeo, Apple Podcasts, épisodes Spotify, versions GitHub, notes de version, changelogs), dans les fichiers audio ou vidéo joints au flux et dans le type de la source ; une info ajoutée à la main le tire de son lien. Quand la vue contient plusieurs formats, un filtre les montre avec leur nombre, par exemple « Vidéos (7) ». Le champ de recherche trouve les éléments dont le titre ou l'extrait contient tous les mots tapés, sans tenir compte des majuscules ni des accents, comme les termes des packs ; il reste dans l'adresse avec les autres filtres. Sur ordinateur, des raccourcis clavier accélèrent le tri : j et k passent d'un élément à l'autre, o ou Entrée l'ouvre, g le garde, x l'écarte, m le marque lu ou non lu, u annule, 1 à 4 disent pourquoi on vient d'écarter et ? affiche la liste ; s sélectionne l'élément, Maj avec j ou k étend la sélection et Maj avec x l'écarte. Ils ne se déclenchent jamais pendant la saisie dans un champ, et l'aide (« Raccourcis clavier ») permet de les désactiver sur ce navigateur.

Pour trier plusieurs éléments à la fois, on coche leurs cases, ou celle au-dessus de la liste pour toute la page, puis « Écarter la sélection ». Une sélection s'arrête à la page affichée : une autre page, une recherche ou un filtre repart d'une sélection vide. « Tout écarter de cette source », sur chaque élément, écarte tous les éléments de sa source encore à trier, sur toutes les pages et quels que soient la recherche et les filtres. Le nombre exact est d'abord annoncé, et seuls les éléments comptés sont écartés : un élément collecté entre-temps reste dans la boîte. Une seule annulation, pendant dix minutes, ramène tout le lot, sauf les éléments sur lesquels un autre membre s'est prononcé depuis. Les éléments ajoutés à la main viennent de partout : ils n'ont pas ce bouton.

Après avoir écarté un élément ou plusieurs, la barre d'annulation demande aussi pourquoi : hors sujet, redondante, superficielle ou dépassée, avec un bouton ou les touches 1 à 4. C'est facultatif et rien ne l'attend : l'élément est déjà écarté, et la touche suivante continue le tri. La raison vaut pour tous les éléments écartés ensemble ; l'activer de nouveau la retire, et l'annulation aussi. Seuls les membres voient les raisons, sur la page de réajustement.

Pour une source sans flux (un post LinkedIn, un résultat de recherche), « Ajouter un lien » met un élément dans la boîte à trier à la main : le lien, son titre (qu'un bouton peut lire sur la page), où on l'a trouvé, sa langue, le pack et, au besoin, l'axe. Une adresse déjà enregistrée dans le pack est signalée au lieu d'être ajoutée deux fois, sauf si les termes l'avaient mise de côté ou si elle avait expiré : elle revient alors dans la boîte ; l'élément s'affiche avec le nom de source saisi et compte dans la source « Ajout manuel » du pack sur la page de santé des sources.

Pour garder un élément, on choisit « Garder » : cela ouvre sa fiche de qualification, avec un résumé de trois lignes au plus, les six critères de la grille de fiabilité et leur score sur 6, l'impact et sa raison, l'axe du pack qu'il alimente, des tags et des liens de recoupement. Chaque erreur s'affiche à côté de son champ sans perdre ce qui a été saisi ; une fois la fiche enregistrée, on revient au même endroit de la boîte à trier, et l'élément l'a quittée. La fiche reste à la même adresse (`/<locale>/app/items/<id>`) : on peut l'y modifier, ou remettre l'élément dans la boîte avec sa fiche.

La page « Retenues » liste les éléments gardés d'un pack, le dernier gardé en premier, avec leur score, leur impact, leur axe, leurs tags, leur résumé et qui les a gardés. On peut la filtrer par axe, tag, langue de l'info, auteur de la fiche et période (7 ou 30 derniers jours) ; les filtres restent dans l'adresse, ce qui permet de partager une vue. Son champ de recherche regarde aussi le résumé de la fiche. De là, on modifie une fiche ou on remet l'élément dans la boîte à trier, puis on revient à la même vue.

Pour un second avis, on demande une relecture en bas de la fiche d'un élément gardé, avec une note facultative : les autres membres voient le nombre dans l'en-tête et la fiche sous « À relire » sur la page « Retenues », marquent la relecture faite avec une note facultative, et l'historique reste sur la fiche. Quand le pack a un webhook Discord (voir plus bas), un message prévient le salon qu'une relecture est demandée, puis qu'elle est faite.

La page « Synthèses » sert à écrire la synthèse de la semaine d'un pack. « Commencer la synthèse de la semaine » crée un brouillon dans la langue choisie, prérempli avec les éléments gardés pendant la semaine en cours (du lundi au dimanche, à l'heure de Paris), classés par axe : pour chacun, son titre, qui mène à sa page publique, et son résumé. Les membres réécrivent le texte en Markdown (avec un aperçu), changent l'ordre des éléments cités ou en retirent, puis publient. Une semaine a une synthèse par langue. Modifier une synthèse publiée la corrige : la page publique affiche la date de la correction.

Pour annoncer les synthèses et les relectures sur Discord, créez un webhook dans les paramètres du salon (Intégrations, Webhooks) et mettez son adresse dans `DISCORD_WEBHOOK_URL_<PACK>`, l'identifiant du pack en majuscules avec des tirets bas (`DISCORD_WEBHOOK_URL_DESIGN_WEB` pour `design-web`). Quand une synthèse de ce pack est publiée (pas quand elle est corrigée), Vigie poste son titre, le nom du pack et le lien vers sa page publique, sans mentions. Seules les adresses `https://discord.com/api/webhooks/…` (ou `discordapp.com`) sont utilisées. Le message part après la publication et abandonne au bout de 5 secondes : s'il échoue, la synthèse reste publiée, le membre voit un avertissement, et le journal du serveur dit pourquoi sans l'adresse. Le même webhook reçoit un message quand un membre demande une relecture et quand un autre la marque faite (pas quand une demande est retirée) : le titre de l'élément, le nom du membre et le lien vers la fiche, qui demande de se connecter, dans la langue où le membre utilise le site. Les notes de la relecture et l'extrait n'y figurent jamais. Il part après la réponse au membre, qui ne l'attend pas ; un échec n'est écrit que dans le journal du serveur, et rien n'est renvoyé. L'adresse est un secret : mettez-la dans les réglages de l'hébergeur, jamais dans le dépôt.

La page « Articles » sert aux articles de fond, en français ou en anglais. On commence un article par un titre et une langue : son identifiant d'adresse, la fin de son adresse publique, est tiré du titre (numéroté si le pack l'a déjà) et peut changer jusqu'à la publication, puis ne bouge plus. Sur sa page, on écrit le texte en Markdown (avec le même aperçu que les synthèses) et on cite des éléments retenus du pack : on les cherche par leur titre, puis on change leur ordre ou on les retire. Un brouillon est enregistré ou publié ; modifier un article publié le corrige, et la date de la correction s'affiche sur sa page publique.

Deux membres peuvent modifier le même article, la même synthèse ou la même fiche. Quand l'un enregistre à partir d'une version que l'autre a remplacée depuis, l'enregistrement est refusé : le formulaire garde ce qui a été saisi, dit qui a enregistré la version plus récente et quand, et montre ce qui y diffère. Le membre reprend alors cette version (sa saisie reste dans le navigateur comme brouillon) ou la remplace par son texte. Un membre qui travaille seul ne voit jamais cet avertissement, même avec deux onglets ouverts. Le nom ne s'affiche que dans l'espace membre.

La page de l'état des sources mène au tableau de réajustement (`/<locale>/app/sources/readjustment`) : pour chaque source d'un pack, sur les 30 ou 90 derniers jours, les entrées collectées, celles que les termes ont mises de côté, les oublis du filtre trouvés par les membres (voir plus bas), les liens qu'une autre source du pack a apportés aussi (« Partagées » : proche du nombre de collectées, la source apporte peu en propre), les infos écartées et gardées (à la date de la décision), celles qui ont expiré faute d'avoir été triées en 60 jours (à la date de leur sortie de la boîte), et le taux de rétention, les gardées divisées par les gardées et les écartées, comme sur la page de méthode : une info expirée n'a été jugée par personne, elle n'y compte pas. Deux autres colonnes notent les infos gardées sur la même période : le score moyen de leurs fiches sur la grille de fiabilité (sur 6) et la part d'impacts forts, chacun avec le nombre de fiches sur lequel il porte, car une source peut avoir 6 sur 6 avec sa seule info gardée. Les taux les plus bas viennent en premier et chaque colonne peut être triée ; une source avec au moins 10 entrées collectées et un taux sous 10 % est marquée « Faible rendement ». Au-dessus du tableau, un graphique montre le taux de rétention de chaque source par une barre, dans le même ordre, avec le nombre d'infos triées sur lequel il porte et le seuil de 10 % en ligne ; les sources dont rien n'a été trié sur la période n'ont pas de taux et sont citées dessous. Les sources retirées gardent leur historique, et les liens ajoutés à la main comptent comme une source. La page dit exactement comment chaque colonne est comptée. En dessous, deux tableaux couvrent la même période : pourquoi les infos de chaque source ont été écartées (hors sujet, redondante, superficielle, dépassée, ou sans raison), et le taux de rétention de chaque terme du pack, c'est-à-dire, parmi les infos que le terme a fait entrer dans la boîte, la part qui a été gardée. Chaque taux dit sur combien d'infos il porte ; un terme avec moins de 10 infos triées est marqué « Peu d'infos » et vient après les autres. Les infos des sources dont tout est gardé, celles ajoutées à la main, celles repêchées et celles triées avant l'enregistrement des termes ne comptent pour aucun terme : la page dit combien elles sont (voir [packs/README.md](packs/README.md#the-terms-recorded-on-an-item)). « Télécharger en CSV » exporte les trois tableaux dans un seul fichier, pour un rapport, séparés par des points-virgules et avec les taux et les scores en nombres simples, comme dans l'export ci-dessous.

Les infos que les termes mettent de côté n'arrivent jamais dans la boîte à trier : un échantillon par semaine montre donc ce que le filtre rate (`/<locale>/app/sources/filtered`, accessible depuis les deux pages ci-dessus). Pour chaque pack, la première visite de la semaine (du lundi au dimanche, heure de Paris) tire au hasard 20 infos parmi celles collectées et mises de côté dans les 7 jours précédents, ou toutes s'il y en a moins. Le tirage est enregistré : il est le même pour tous les membres jusqu'au dimanche, et une info n'est jamais tirée deux fois. « Repêcher » met une info dans la boîte à trier, non lue, avec 60 jours pour être triée, et compte comme un oubli du filtre pour sa source, ce jour-là. L'oubli reste compté que l'info soit ensuite gardée, écartée ou expirée, et `packs:refilter` n'y touche plus. L'info reste dans l'échantillon, avec le nom de qui l'a repêchée et la date. Ces oublis sont ceux trouvés dans un échantillon, pas tous ceux du filtre.

Une fois toutes les infos regardées, « Marquer l'échantillon comme relu », sous la liste, le dit pour tous les membres, avec le nom et la date : une page ouverte puis fermée ne compte pas. À partir de quatre semaines relues, la page donne la part d'oublis du pack, les infos repêchées sur les infos relues, toujours avec le nombre d'infos et une marge exacte à 95 % (Clopper-Pearson), qui reste juste quand aucun oubli n'a été trouvé : 0 sur 80 donne « de 0 % à 4,5 % ». C'est une part des infos mises de côté, pas des bonnes infos perdues, et une moyenne des semaines selon le nombre d'infos relues, sans tenir compte du volume mis de côté chaque semaine. Un repêchage fait après la relecture compte encore ; une info que de nouveaux termes, une autre source ou un ajout à la main ont fait entrer avant la relecture ne compte pas. Une fois la semaine relue, ses infos restent comptées même après leur suppression.

La page de l'état des sources et la page des infos retenues mènent à l'export pour le rapport (`/<locale>/app/report`), réservé aux membres. Pour un pack et une période (des jours entiers à Paris, bornes comprises ; sans choix, de la première collecte à aujourd'hui), il réunit l'entonnoir de tri, les infos par axe, le taux de rétention par source, les infos retenues avec leur fiche (titre, lien, date, source, axe, impact, score, résumé et langue dans laquelle il est écrit, auteur), le journal des réajustements, les raisons des infos écartées et les taux par terme. Les chiffres sont comptés par les fonctions des pages dont ils viennent. La page montre le document et le copie avec sa mise en forme, pour Word ou Google Docs ; il se télécharge aussi en Markdown, ou en CSV avec toutes les colonnes (séparées par des points-virgules, comme Excel les attend en français). Les titres suivent la langue de l'adresse, et chaque fiche garde la sienne. Les extraits et les adresses e-mail n'y sont jamais. Les infos mises de côté par le filtre sont supprimées après 90 jours : sur une période plus longue, le nombre d'infos collectées vient du décompte quotidien de chaque source.

## Pages publiques

Ce que les membres gardent, et ce que publient les sources officielles, se lit sans compte. L'en-tête mène à l'accueil, à chaque pack suivi et à la page de méthode commune.

L'accueil est la une de la veille : quatre chiffres (éléments collectés par tous les passages, gardés par le filtre, retenus et commentés par les membres, et la dernière collecte), puis une carte par pack avec sa question, l'élément gardé en dernier par l'équipe (« à la une ») et les trois derniers éléments de son fil officiel, marqués « non trié ». Viennent ensuite ce qui monte dans chaque pack et son entonnoir de tri sur 30 jours, puis quelques mots sur l'outil open source. La page de méthode (`/<locale>/method`) explique le cycle de veille en six étapes, la différence entre le fil officiel et la sélection, et les six critères de la grille de fiabilité, et mène à la page de méthode de chaque pack.

La page d'un pack a six onglets. **Actus** (`/<locale>/packs/<pack>`) s'ouvre sur la question du pack, les deux éléments gardés en dernier et le fil officiel : ce que publient les sources marquées `showcase` (voir [packs/README.md](packs/README.md), en anglais), à chaque collecte, avant que quiconque le lise, marqué « non trié », 20 par page, filtrable par axe et par format, avec la vignette des vidéos YouTube. Un élément gardé par l'équipe porte la marque « Sélection ». Une colonne montre ce qui monte cette semaine, le volume par jour, les axes, l'entonnoir et les trois prochaines dates clés. **Tendances** (`/<locale>/packs/<pack>/trends`) reprend ces graphiques en plus grand, avec la part du français et de l'anglais, sur les 7, 30 (par défaut) ou 90 derniers jours : `?window=7`, `30` ou `90`, le maximum puisque les éléments filtrés sont supprimés au bout de 90 jours. Les termes qui montent comparent toujours cette semaine à la précédente et, partout où ils sont cités (accueil, Actus, Tendances), chacun a une petite barre par semaine sur les 8 dernières semaines : le nombre de titres passés par le filtre qui le contiennent, compté par périodes de 7 jours qui finissent aujourd'hui, avec la même règle que les deux chiffres affichés à côté. Une semaine que la collecte n'a pas couverte en entier est un tiret, pas un 0, de même que celle de la première collecte, qui ramène deux semaines d'articles d'un coup. Les éléments passés par le filtre ne sont jamais supprimés : une semaine passée ne s'efface donc pas. Une barre des axes ouvre la sélection de cet axe sur la même période ; les barres comptent les éléments passés par le filtre et la sélection n'a que ceux qui ont été gardés, ce que la page précise. En dessous, **Ce que l'équipe a gardé** répartit les éléments gardés de chaque axe par impact et donne leurs tags les plus fréquents, dix au plus. Ces deux graphiques comptent comme la sélection, au jour où un élément a été gardé et dans l'axe de sa fiche : chaque barre ouvre exactement les éléments qu'elle compte ; les autres comptent au jour de la collecte, ce que la page précise. Une seule fiche leur suffit. Chacun des autres graphiques suit le jour de Paris (une fenêtre de 7 jours compte aujourd'hui et les 6 jours précédents) et laisse la place à « pas encore assez de données » tant que le pack a moins de 7 jours d'éléments, 14 pour les termes qui montent ; ses valeurs sont aussi données en infobulle, et en texte aux lecteurs d'écran.

**Sélection** (`/<locale>/packs/<pack>/selection`) liste les éléments gardés, le dernier gardé en premier, 20 par page : titre, source, date de publication, résumé, score sur 6, impact, axe et tags. On peut la filtrer par axe, tag, langue de l'info et période (7, 30 ou 90 derniers jours à Paris, aujourd'hui compris), et un champ de recherche trouve les éléments dont le titre, le résumé, les tags ou la source contiennent tous les mots tapés, sans tenir compte des majuscules, des accents ni des traits d'union ; l'extrait du flux, privé, n'est pas parcouru. Les filtres et la recherche (`?q=`) restent dans l'adresse, ce qui permet de partager une vue filtrée ; les moteurs de recherche sont priés d'ignorer les résultats de recherche, et une ancienne adresse de pack avec un filtre `tag`, `lang` ou `period` y redirige. Chaque titre ouvre la page de l'élément (`/<locale>/items/<id>`), pour le partager ou le citer : le lien vers l'article d'origine, le pack et l'axe, le résumé, les six critères remplis ou non avec le score, l'impact et sa raison, les tags, les liens de recoupement et la date à laquelle il a été gardé. Seuls les éléments gardés ont une page ; toute autre adresse répond « page introuvable ». Un résumé écrit dans l'autre langue que celle de la page porte un petit badge de langue. Chaque élément gardé dit qui l'a gardé, par son seul prénom (le premier mot du nom de son compte). L'extrait du flux n'apparaît jamais sur ces pages, ni aucune autre information sur les membres.

L'onglet **Méthode et sources** (`/<locale>/packs/<pack>/method`) donne la question du pack avec sa description, ses axes avec leurs mots-clés, et ses sources regroupées par catégorie, avec leur langue, push ou pull, et leur taux de rétention, la part de leurs éléments triés qui a été gardée (gardés divisés par gardés et écartés, depuis le début ; les éléments pas encore triés ou filtrés ne comptent pas). Les éléments ajoutés à la main forment une source parmi les recherches. Vient ensuite le journal des réajustements, du plus récent au plus ancien : le jour, les sources ajoutées et retirées, le taux de garde d'une source retirée sur ses 30 derniers jours, et la raison avec un lien vers la pull request quand `pack.yml` la donne (voir [packs/README.md](packs/README.md#readjustments)). Les sources retirées du pack sont listées à part avec leur date. Les responsables, les erreurs et les passages restent sur la page privée des sources.

L'onglet **Décision** (`/<locale>/packs/<pack>/decision`) apparaît dès que `pack.yml` a une `decision` ; d'ici là, la page de méthode dit qu'elle est en attente. La page se lit d'une traite : la question, les éléments gardés et les articles publiés qui pèsent sur elle, avec leur impact, puis la décision, marquée provisoire ou définitive. Un élément cité qui n'est plus public est laissé de côté, et signalé aux membres sur la page « Aujourd'hui » et sur celle des sources (voir [packs/README.md](packs/README.md#decision)).

L'onglet **Calendrier** (`/<locale>/packs/<pack>/calendar`) rassemble les dates clés du pack, écrites dans son `pack.yml` (voir [packs/README.md](packs/README.md#key-dates), en anglais) : d'abord celles à venir, à partir d'aujourd'hui à l'heure de Paris, avec leur axe et leur lien, puis les dates passées, repliées. « S'abonner dans votre agenda » ouvre le flux `/<locale>/packs/<pack>/calendar.ics` avec le schéma `webcal://`, pour qu'une application d'agenda tienne les dates à jour ; la même adresse télécharge le fichier. Chaque date est un événement sur la journée entière, avec son libellé dans la langue de l'adresse.

L'onglet **Synthèses** (`/<locale>/packs/<pack>/digests`) liste les synthèses publiées, la semaine la plus récente en premier. Chaque synthèse a sa page (`/<locale>/packs/<pack>/digests/<lundi>-<langue>`, par exemple `2026-12-07-fr`) : son texte, la date de sa dernière correction s'il y en a une, un badge de langue quand elle est écrite dans l'autre langue, et les éléments cités encore gardés, chacun avec un lien vers sa page. Les brouillons ne sont jamais publics. Le Markdown est affiché sans HTML, et seuls les liens `http`/`https` deviennent des liens.

L'onglet Synthèses mène aussi aux articles publiés (`/<locale>/packs/<pack>/articles`), le plus récent en premier. Chaque article a sa page (`/<locale>/packs/<pack>/articles/<identifiant>`) : son texte, la date de sa dernière correction s'il y en a une, un badge de langue quand il est écrit dans l'autre langue, et les éléments cités encore gardés. La page d'un élément cité liste, sous « Citée dans », les articles et synthèses publiés qui le citent. Les brouillons ne sont jamais publics, et aucun auteur n'est nommé.

Trois sortes de flux RSS 2.0 permettent de suivre la veille, chacun avec 50 entrées au plus, de la plus récente à la plus ancienne, et des liens vers leurs pages publiques dans la langue de l'adresse :

- **un pack**, `/<locale>/packs/<pack>/feed.xml` : ses éléments retenus (avec leur résumé, jamais l'extrait), ses synthèses et ses articles publiés ;
- **un axe d'un pack**, `/<locale>/packs/<pack>/feed.xml?axis=<axe>`, avec l'identifiant de l'axe dans `pack.yml` : seulement les éléments retenus de cet axe. Les synthèses et les articles portent sur tout le pack et n'ont pas d'axe : ils sont dans le flux du pack, pas dans celui-ci. Un axe que le pack n'a pas, un axe vide ou plusieurs axes à la fois donnent une erreur 404 ;
- **tout le site**, `/<locale>/feed.xml` : le contenu des flux des packs, réuni, avec le nom du pack en catégorie. Les packs archivés n'y sont pas, comme sur la page d'accueil. Il n'accepte pas d'axe : `?axis=` donne une erreur 404.

La page d'accueil a un lien vers le flux du site, et l'onglet Sélection vers ceux du pack et de ses axes. Ils sont aussi annoncés par `<link rel="alternate">` pour les lecteurs de flux : le site sur la page d'accueil, le pack sur ses onglets Actus et Sélection, avec l'axe quand la page est filtrée par l'un d'eux. Une entrée garde le même identifiant dans tous les flux d'une langue : un lecteur qui en suit plusieurs peut voir que c'est la même. Les flux se rafraîchissent comme les pages publiques, et un lecteur peut garder sa copie un quart d'heure.

Chaque page a un titre, une description et des balises Open Graph, pour qu'un lien partagé affiche un aperçu. Leurs adresses complètes utilisent `SITE_URL`, ou `BETTER_AUTH_URL` s'il n'est pas défini.

La page d'un élément, d'un article ou d'une synthèse a un bouton « Partager ». Il ouvre la feuille de partage du navigateur avec le titre et l'adresse de référence de la page, et rien d'autre ; là où elle n'existe pas, comme sur un site servi sans HTTPS, il copie l'adresse, ou l'affiche quand le navigateur refuse la copie. Aucun service tiers n'intervient.

L'accueil, l'onglet Actus d'un pack, chaque article et chaque synthèse ont aussi une image d'aperçu, montrée en grande carte : `/preview.png` après l'adresse de la page, avec le titre, le nom du pack et les couleurs du site, jamais le texte d'un article ni un extrait. Un brouillon n'en a pas. Une image est dessinée une fois et gardée un mois ; un titre corrigé en donne une nouvelle, et un article ou une synthèse dépublié perd la sienne aussitôt. Une messagerie ou un réseau social garde sa propre copie aussi longtemps qu'il le veut. Les caractères absents des polices (emoji, autres écritures) ne sont pas dessinés ; le texte alternatif les garde.

`/sitemap.xml` liste les pages publiques dans les deux langues, chacune avec son adresse dans l'autre : l'accueil, la page de méthode, toutes les pages des packs encore présents dans les fichiers (la page de décision seulement une fois la décision écrite), leurs éléments gardés, et leurs articles et synthèses publiés. Un pack archivé n'y figure pas, ni rien de ce qu'il contient, comme sur la page d'accueil. `/robots.txt` y renvoie et tient les robots à l'écart de l'espace membre, de la page de connexion et de l'API. Les deux sont écrits à chaque requête, avec la même origine que les liens partagés.

### Le cache des pages publiques

Ce que montrent les pages publiques, les flux et le plan du site est lu une fois dans la base, puis gardé dans un cache partagé par toutes les instances du site (`"use cache: remote"` dans `src/public/cached.ts`) : une visite ne coûte en général aucune requête. L'espace membre n'y passe jamais, et aucun extrait n'y entre.

Un changement se voit dès la visite suivante. Ce que fait un membre (garder, corriger une fiche, remettre dans la boîte, écarter, annuler, ajouter un lien, enregistrer un article ou une synthèse) fait expirer le cache dans la même action, et les scripts qui changent la base (`collect`, `packs:refilter --apply`, `items:rehash --apply`) appellent `POST /api/revalidate` à la fin. Si un appel échoue, une entrée n'est jamais montrée plus de 30 minutes ; elle est rafraîchie au bout de 15.

Chaque entrée porte l'étiquette `public`, et ce qui appartient à un seul pack porte aussi `pack:<id>`. Pour forcer un rafraîchissement, par exemple après un changement fait à la main dans la base :

```
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://example.org/api/revalidate
```

Tout ce qui est public expire. Avec `-H "Content-Type: application/json" -d '{"tags": ["pack:salesforce"]}'`, seuls les onglets d'un pack, son flux et ses éléments expirent ; l'accueil, la liste des packs et le plan du site mêlent les packs et ne suivent que `public`. Une étiquette inconnue est refusée, comme un appel sans le secret.

Les scripts trouvent le site à `REVALIDATE_URL`, sinon `SITE_URL`, sinon `BETTER_AUTH_URL`. Une adresse ne peut pas remplir le cache : un pack, un élément, un article, une synthèse ou un tag inconnus trouvent leur réponse dans ce qui y est déjà, et les filtres combinés comme les pages après la cinquième sont lus dans la base sans être gardés.

Sur Vercel, le cache partagé est le Runtime Cache. L'offre gratuite comprend 1 million d'unités de lecture et 200 000 d'écriture par mois (8 Ko chacune) ; au-delà il est mis en pause jusqu'à la fin de la période, pas facturé. Sur votre propre serveur, le cache est dans la mémoire du site, ce qui convient à une seule instance ; pour en faire tourner plusieurs, donnez à Next.js un [gestionnaire de cache](https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheHandlers) partagé.

Une nouvelle lecture publique va dans `src/public/cached.ts` et s'appelle depuis `src/public/request.ts` ; une nouvelle action qui change quelque chose de public passe sa commande à `changePublicPages`.

## Mettre en ligne

Le site tourne chez tout hébergeur capable de faire fonctionner une application Next.js à côté d'une base Postgres. Sur Vercel :

1. Importer le dépôt. `vercel.json` fixe la commande de construction à `npm run build:vercel`, qui applique les migrations en attente avant de construire, et fait tourner les fonctions à Francfort (`fra1`) ; changez-y la région pour rester près de votre base. Chaque instance ouvre jusqu'à 10 connexions et les ferme après 5 secondes sans requête (`src/db/client.ts`) : avec Neon, donner au site l'adresse avec pooler, qui en accepte bien plus que l'adresse directe.
2. Définir les variables d'environnement : `DATABASE_URL`, `BETTER_AUTH_SECRET` (une chaîne aléatoire d'au moins 32 caractères, différente de celle des autres environnements) et `BETTER_AUTH_URL` (l'origine à laquelle le site est servi, par exemple `https://example.org`). `SITE_URL` est facultatif : à définir si les liens partagés doivent utiliser une autre origine. `DISCORD_WEBHOOK_URL_<PACK>` l'est aussi (voir [La boîte à trier](#la-boîte-à-trier)). `CRON_SECRET` sert à la vérification du matin et au rafraîchissement des pages publiques après chaque collecte (voir [Collecte planifiée](#collecte-planifiée)).
3. Donner leur propre base aux déploiements d'aperçu, pour qu'une pull request ne migre ni ne lise jamais les données de production.
4. Créer les premiers utilisateurs avec `npm run user:create` (voir [Se connecter](#se-connecter)), `DATABASE_URL` pointant vers la base de production.

Ne jamais enregistrer une adresse de connexion ou un secret dans le dépôt : ils vont dans les réglages de l'hébergeur et dans les secrets de l'environnement `collect`. La collecte planifiée (voir [Lancer la collecte](#lancer-la-collecte)) écrit dans la même base de production.

### Réglages pour héberger soi-même

Sur Vercel, il n'y a rien à définir. Sur votre propre serveur :

- **Derrière un proxy inverse** (nginx, Caddy, Traefik), définir `TRUSTED_PROXIES` avec l'adresse du proxy telle que l'application la voit, par exemple `172.18.0.2`, ou une plage étroite comme `172.18.0.0/16` pour un réseau Docker ; séparer plusieurs entrées par des virgules. Le client est alors la dernière adresse de la chaîne `X-Forwarded-For` qui n'est pas un proxy de confiance : une adresse qu'un client écrit lui-même dans l'en-tête est ignorée. Indiquer l'adresse ou le sous-réseau exact du proxy, pas une large plage privée qui couvre aussi des clients. Le proxy doit ajouter l'adresse du client à `X-Forwarded-For` (Caddy et Traefik le font ; avec nginx, `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`) et transmettre l'en-tête `Host`. Si votre proxy place l'adresse du client dans un en-tête à lui qu'il réécrit toujours, comme `X-Real-IP` ou `CF-Connecting-IP`, définir plutôt `IP_ADDRESS_HEADERS` avec ce nom. Une entrée mal formée fait échouer l'authentification avec une erreur qui la nomme, au lieu d'être ignorée.
- **Sans proxy**, l'application fait confiance à l'en-tête `X-Forwarded-For` envoyé par le navigateur (Next.js n'y met l'adresse de la connexion que s'il manque) : un client peut donc changer d'adresse pour contourner la limite de connexion. Gardez une telle instance sur un réseau de confiance, ou placez un proxy devant.
- **HTTP simple** : les cookies de session ne sont marqués `Secure` que si `BETTER_AUTH_URL` commence par `https://`, si bien que la connexion fonctionne aussi sur `http://localhost:3000` ou sur une adresse du réseau local comme `http://192.168.1.20:3000` (définir `BETTER_AUTH_URL` avec cette adresse). En HTTP simple, les mots de passe et les cookies de session circulent en clair : ne l'utilisez que sur un réseau de confiance, et servez le site en HTTPS partout ailleurs.
- **Vos propres packs** : les commandes qui lisent les packs (`collect`, `packs:validate`, `packs:check`, `packs:refilter`) les prennent dans le dossier `packs/` du dépôt. Définir `PACKS_DIR` avec un autre dossier, relatif au dossier courant ou absolu, pour garder vos packs hors du dépôt.
- **En-têtes de sécurité** : chaque réponse porte une politique de sécurité du contenu (scripts, styles, images, polices et requêtes du site seulement, sauf les vignettes des vidéos YouTube du fil officiel, venues de `i.ytimg.com` ; scripts et styles en ligne permis, car les pages pré-rendues contiennent des scripts en ligne de Next.js qui ne peuvent pas recevoir de nonce par requête ; aucun plugin ; aucun cadre), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` et une `Permissions-Policy` qui coupe caméra, micro, géolocalisation, paiement et USB. Quand `BETTER_AUTH_URL` commence par `https://`, les pages envoient aussi `Strict-Transport-Security` pour un an. Un proxy placé devant peut ajouter des en-têtes, mais ne doit pas remplacer ceux-ci.

## Héberger soi-même avec Docker Compose

`compose.yaml` fait tourner votre propre veille sur toute machine équipée de Docker et de Compose v2. Il comprend trois services, construits depuis ce dépôt :

- `db` : Postgres 17. Ses données sont dans le volume `db-data`, et il n'est pas publié sur la machine.
- `app` : applique les migrations en attente, puis sert le site sur le port 3000 du conteneur.
- `scheduler` : lance la collecte une fois au démarrage, puis à 08:17, 14:17 et 20:17 UTC (`COLLECT_TIMES`). Il lit les packs de `packs/` dans votre clone : un pack modifié est pris en compte à la collecte suivante, sans reconstruire l'image.

Les trois tournent avec un utilisateur sans privilèges et écrivent leurs journaux sur la sortie standard (`docker compose logs`).

### Premier démarrage

```
git clone https://github.com/mat37dev/vigie.git
cd vigie
cp compose.env.example .env
```

Remplir `.env` (les commentaires disent comment) : `POSTGRES_PASSWORD` (`openssl rand -hex 24`), `BETTER_AUTH_SECRET` (`openssl rand -base64 32`) et `BETTER_AUTH_URL`, l'adresse à laquelle vous ouvrez le site. `APP_PORT` fixe le port de votre machine, 3000 par défaut ; gardez-le cohérent avec `BETTER_AUTH_URL`. `CRON_SECRET` (`openssl rand -hex 24`) permet à chaque collecte de rafraîchir aussitôt les pages publiques. `.env` est ignoré par git et n'entre jamais dans l'image. Ensuite :

```
docker compose up -d --build
docker compose logs -f scheduler
```

La première collecte prend environ une minute. Le site est alors sur http://localhost:3000. Pour collecter de nouveau tout de suite : `docker compose exec scheduler npm run collect`.

### Créer les comptes

Écrire le mot de passe dans un fichier de votre machine, jamais sur la ligne de commande, et le passer au script par l'entrée standard :

```
docker compose exec -T -e USER_EMAIL=vous@example.com -e USER_NAME="Votre Nom" \
  -e USER_HANDLE=votre-identifiant-github -e PASSWORD_FILE=/dev/stdin \
  app npm run user:create < ~/vigie-password.txt
```

Gardez `-T` : il relie le fichier au script au lieu d'un terminal. Les règles de [Se connecter](#se-connecter) s'appliquent (12 à 128 caractères, un identifiant unique). Supprimer ensuite le fichier.

### Mettre à jour

```
git pull
docker compose up -d --build
```

L'image est reconstruite et l'application applique les nouvelles migrations à son démarrage. Les données restent dans le volume `db-data`.

### Sauvegardes

```
docker compose exec -T db pg_dump -U vigie -d vigie --format=custom > vigie-$(date +%F).dump
```

Pour restaurer une sauvegarde, arrêter d'abord les services qui utilisent la base :

```
docker compose stop app scheduler
docker compose exec -T db pg_restore -U vigie -d vigie --clean --if-exists < vigie-2026-12-09.dump
docker compose start app scheduler
```

`docker compose down` garde les données ; `docker compose down -v` les supprime.

### Derrière un proxy ou sur un réseau local

Pour servir le site en HTTPS derrière un proxy inverse sur la même machine, définir `APP_PORT=127.0.0.1:3000` pour que seul le proxy atteigne l'application, `BETTER_AUTH_URL` avec l'adresse publique en `https://`, et `TRUSTED_PROXIES` avec l'adresse que l'application voit pour le proxy. Pour un proxy sur la même machine, c'est la passerelle du réseau Compose, par exemple `172.18.0.1` (`docker network inspect vigie_default` l'indique). Sur un réseau local sans proxy, définir `BETTER_AUTH_URL` avec l'adresse de la machine, par exemple `http://192.168.1.20:3000`. [Réglages pour héberger soi-même](#réglages-pour-héberger-soi-même) explique ces réglages et leurs risques.

## Non affilié

Vigie est un projet indépendant, non affilié à Salesforce.

*Vigie is an independent project, not affiliated with Salesforce.*

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md) (en anglais).

## Licence

MIT, voir [LICENSE](LICENSE).
