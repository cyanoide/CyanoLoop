// Logique du mixeur de stems (pure, testable sous Node).

export const STEMS = [
  { id: 'vocals', label: 'Voix', color: '#ff7eb6' },
  { id: 'drums', label: 'Batterie', color: '#ffb454' },
  { id: 'bass', label: 'Basse', color: '#7ee787' },
  { id: 'other', label: 'Autre (instruments, bruitages)', color: '#5aa9ff' },
];

export const defaultMixer = () => Object.fromEntries(STEMS.map((s) => [s.id, { vol: 1, mute: false, solo: false }]));

/** Gain effectif de chaque stem : un solo actif coupe tous les stems non solo. */
export function effectiveGains(mixer) {
  const anySolo = Object.values(mixer).some((m) => m.solo);
  const out = {};
  for (const [id, m] of Object.entries(mixer)) {
    const audible = anySolo ? m.solo : !m.mute;
    out[id] = audible ? m.vol : 0;
  }
  return out;
}

/** Somme pondérée des stems → [gauche, droite]. */
export function mixStems(stemChannels, gains) {
  const ids = Object.keys(stemChannels);
  const len = stemChannels[ids[0]][0].length;
  const L = new Float32Array(len), R = new Float32Array(len);
  for (const id of ids) {
    const g = gains[id];
    if (!g) continue;
    const [l, r] = stemChannels[id];
    for (let i = 0; i < len; i++) { L[i] += l[i] * g; R[i] += r[i] * g; }
  }
  return [L, R];
}

export const PRESETS = {
  all: () => defaultMixer(),
  novocals: () => ({ ...defaultMixer(), vocals: { vol: 1, mute: true, solo: false } }),
  vocals: () => ({ ...defaultMixer(), vocals: { vol: 1, mute: false, solo: true } }),
  nodrums: () => ({ ...defaultMixer(), drums: { vol: 1, mute: true, solo: false } }),
};
