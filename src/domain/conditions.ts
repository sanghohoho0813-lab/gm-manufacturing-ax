/** Process condition fields recorded on step records, with plausible physical ranges. */
export const CONDITION_META: Record<string, { label: string; unit: string; min: number; max: number }> = {
  temperatureC: { label: '배합 온도', unit: '°C', min: 0, max: 120 },
  mixingMin: { label: '배합 시간', unit: '분', min: 1, max: 600 },
  vacuumKPa: { label: '진공도', unit: 'kPa', min: -101, max: 0 },
  fillSpeed: { label: '충진 속도', unit: '개/분', min: 1, max: 600 },
  // B-12 process templates (assembly / machining / injection)
  torqueNm: { label: '체결 토크', unit: 'N·m', min: 0.1, max: 500 },
  leakKPa: { label: '누설 시험 압력', unit: 'kPa', min: 0, max: 1000 },
  spindleRpm: { label: '스핀들 회전수', unit: 'rpm', min: 10, max: 60000 },
  feedMmMin: { label: '이송 속도', unit: 'mm/분', min: 1, max: 20000 },
  dryTempC: { label: '건조 온도', unit: '°C', min: 20, max: 200 },
  moldTempC: { label: '금형 온도', unit: '°C', min: 0, max: 200 },
  cycleSec: { label: '사이클 타임', unit: '초', min: 1, max: 3600 },
};

export function conditionLabel(key: string): string {
  const m = CONDITION_META[key];
  return m ? `${m.label}(${m.unit})` : key;
}
