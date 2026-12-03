# Moteur Demucs (code tiers)

Port ES6 de **demucs-web** (https://github.com/timcsy/demucs-web, licence MIT, voir `LICENSE-demucs-web.txt`),
repris du projet Music-Splitter. Il exécute le modèle **HTDemucs v4** (Meta, licence MIT) via ONNX Runtime Web.

Fichiers : `constants.js`, `fft.js`, `processor.js`, `index.js`.

## Modification par rapport à Music-Splitter
- `processor.js` : le nombre de segments utilisé pour la progression est maintenant `ceil(total / pas)`, ce qui
  correspond à la boucle réelle. L'original affichait « segment 3/2 » et plus de 100 % quand il restait un court reliquat.

Le chargement du modèle, le cache et le Worker sont dans `../split.worker.js`.
