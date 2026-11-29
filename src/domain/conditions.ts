/** Process condition fields recorded on step records, with plausible physical ranges. */
export const CONDITION_META: Record<string, { label: string; unit: string; min: number; max: number }> = {
  temperatureC: { label: '배합 온도', unit: '°C', min: 0, max: 120 },
  mixingMin: { label: '배합 시간', unit: '분', min: 1, max: 600 },
  vacuumKPa: { label: '진공도', unit: 'kPa', min: -101, max: 0 },
  fillSpeed: { label: '충진 속도', unit: '개/분', min: 1, max: 600 },
};

export function conditionLabel(key: string): string {
  const m = CONDITION_META[key];
  return m ? `${m.label}(${m.unit})` : key;
}
