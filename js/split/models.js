// Modèles de séparation disponibles. Pour en ajouter un : une entrée ici + son moteur dans split.worker.js.
export const MODELS = [
  {
    id: 'htdemucs',
    label: 'Demucs v4 — 4 stems (voix, batterie, basse, autre)',
    url: 'https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx',
    bytes: 180534758, // 172 Mio
    stems: ['vocals', 'drums', 'bass', 'other'],
  },
];

// ONNX Runtime Web, chargé à la demande. Plusieurs CDN : si l'un est lent ou bloqué, on passe au suivant.
export const ORT_BASES = [
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/',
  'https://unpkg.com/onnxruntime-web@1.21.0/dist/',
];
export const ORT_ENTRY = 'ort.all.mjs'; // ~5,6 Mo
export const ORT_ENTRY_BYTES = 5590120;
export const ORT_TIMEOUT_MS = 30000; // au-delà, source jugée trop lente
export const MODEL_CACHE = 'models-v1'; // ne commence pas par « looper- » : le service worker n'y touche pas
