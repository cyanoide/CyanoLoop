# 🎵 Looper Music

Créez des boucles audio **directement dans le navigateur**, sans serveur. Le fichier ne quitte jamais votre machine, et le site se déploie tel quel sur GitHub Pages.

## Fonctionnalités

- Forme d'onde avec zoom (molette) et défilement
- Poignées début/fin à glisser, ou saisie à la milliseconde
- Alignement sur le passage par zéro le plus proche
- Écoute **en boucle, sans coupure**, de la boucle ou de la jonction fin→début
- Répétition jusqu'à 100×, avec transition fluide (crossfade equal-power) à chaque jonction
- Fondu d'entrée et de sortie
- Export **WAV** 16 bits ou **MP3** (96 à 320 kbps), encodé dans un Worker avec progression et annulation
- **Installable et utilisable hors ligne** (PWA) : après une première visite, tout fonctionne sans réseau

L'intro et l'outro sont conservées et raccordées à la boucle sans coupure. Le crossfade utilise la suite naturelle du morceau après le point de fin, donc la boucle ne raccourcit pas.

## Détection automatique des boucles (phase 2)

Le bouton **🔍 Détecter les boucles** analyse le morceau dans un Web Worker (environ 1 s pour 5 minutes) et propose jusqu'à 8 boucles classées. Un clic sur une proposition règle les poignées et fait écouter la jonction.

Méthode :
1. Signal sous-échantillonné (~11 kHz), puis analyse par trames : chroma (harmonie), bandes spectrales (timbre) et énergie.
2. Points candidats = pics d'attaques. Pour chaque paire (début, fin), on compare ~1,5 s de musique **avant** et **après** chacun des deux points : après le saut, la musique doit continuer comme si de rien n'était.
3. Pénalité si le volume diffère, petits bonus pour les attaques franches et les durées en mesures entières (tempo estimé par autocorrélation).
4. Les meilleures paires sont affinées à l'échantillon près : calage sur l'attaque, puis corrélation croisée de la jonction.
5. Une seule proposition par durée de boucle (un même motif décalé donne le même résultat à l'oreille).

Le pourcentage affiché est une confiance relative : ~100 % pour une répétition exacte, moins de 60 % pour un candidat douteux. Ce sont des **suggestions à valider à l'oreille**.

Limites : les boucles doivent être à au moins 1,5 s des bords du fichier, et la détection est plus fiable sur la musique construite en boucles (électro, bandes-son de jeux) que sur de la musique jouée en direct dont le tempo dérive.

## Mode hors ligne (phase 3)

Le service worker (`sw.js`) met tous les fichiers de l'appli en cache à la première visite, y compris l'encodeur MP3. Ensuite la page se charge, détecte les boucles et exporte sans aucune connexion, et le navigateur propose de l'installer comme une application.

- Une version de cache par déploiement : le workflow remplace `__BUILD__` par le SHA du commit. La nouvelle version s'active quand tous les onglets de l'ancienne sont fermés, ce qui évite de mélanger deux versions dans une session.
- Si vous ajoutez un fichier à l'appli, ajoutez-le aussi à la liste `ASSETS` de `sw.js`. Un test (`test/sw.test.mjs`) échoue si un fichier est oublié.
- En local, le service worker n'est **pas** enregistré, pour ne pas servir de fichiers périmés pendant le développement. Pour le tester : http://localhost:8000/?pwa=1.

## Export MP3

L'encodage utilise [LAME](https://lame.sourceforge.io/) via [lamejs](https://www.npmjs.com/package/@breezystack/lamejs), **LGPL-3.0**, fourni tel quel dans `js/vendor/` (voir `js/vendor/README.md`). Le MP3 est toujours en 44,1 ou 48 kHz (les autres taux sont rééchantillonnés). Il contient un court silence d'encodeur au début (environ 0,04 s), donc pour une boucle parfaite, gardez le WAV.

## Lancer en local

Les modules ES demandent un serveur HTTP, `file://` ne fonctionne pas :

```bash
npm start
```

Puis ouvrir http://localhost:8000.

## Tests

```bash
npm test
```

## Déployer sur GitHub Pages

1. Pousser sur la branche `main`.
2. Dans *Settings → Pages*, choisir **Source : GitHub Actions**.

Le workflow `.github/workflows/pages.yml` lance les tests puis publie le site. Tous les chemins sont relatifs, il fonctionne sous `https://<user>.github.io/<repo>/`.

## Limites connues

- Les MP3 contiennent un silence d'encodage au début, donc une boucle parfaitement propre se fait mieux à partir d'un WAV ou d'un FLAC.
- Les formats lisibles dépendent du navigateur.
- Le fichier décodé est gardé en mémoire (environ 210 Mo pour 10 min en stéréo).

## Feuille de route

1. ✅ MVP statique
2. ✅ Détection automatique de boucles
3. ✅ Export MP3, PWA hors ligne
