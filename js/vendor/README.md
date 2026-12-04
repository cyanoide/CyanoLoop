# Code tiers

## lamejs — `lamejs.js`
Encodeur MP3 en JavaScript pur, port de LAME.
- Paquet : [`@breezystack/lamejs`](https://www.npmjs.com/package/@breezystack/lamejs) 1.2.7 (fichier `dist/lamejs.js`, non modifié)
- Licence : LGPL-3.0 (voir `LICENSE-lamejs.txt`). Le fichier est conservé séparé du reste du code, comme le demande la licence.
- LAME : https://lame.sourceforge.io/

## liquid-glass.js

Moteur de réfraction « liquid glass » (v1.0.0, licence MIT d'après la documentation), repris tel quel depuis
https://liquidglass.dev/lib/liquid-glass.js (docs : https://liquidglass.dev/docs/). Aucune dépendance, aucun accès réseau.
Il est utilisé par `js/glass.js`, seulement sur Chromium, en mode `backdrop` (déformation du fond derrière un panneau).
Fichier de licence non fourni par le site : le texte MIT fait référence à l'auteur du projet.
