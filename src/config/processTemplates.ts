import type { ProcessStepConfig } from '@/domain/types';

/**
 * B-12 (round 6): ready-made process layouts for other kinds of factories. A template only fills the process
 * editor in Settings; nothing changes until it is saved, and saving follows the same rules as a manual edit
 * (material issue first → ≥1 process → exactly one inspection → packing last; structure locked while work
 * orders run). Capacities and costs are STARTING POINTS for illustration (fictional) — each company sets its own.
 * The material list per product (recipe / bill of materials) is not changed by a template.
 */
export interface ProcessTemplate {
  id: 'sealant' | 'assembly' | 'machining' | 'injection';
  name: string;
  desc: string;
  steps: (scale: number) => ProcessStepConfig[];
}

const ends = {
  receive: { id: 'receive', name: '원재료 입고', kind: 'receiving', capacityPerDay: 0, costPerUnit: 0, setupCost: 0, conditionKeys: [], enabled: true },
  ship: { id: 'ship', name: '출하', kind: 'shipping', capacityPerDay: 0, costPerUnit: 0, setupCost: 0, conditionKeys: [], enabled: true },
} satisfies Record<string, ProcessStepConfig>;

export const PROCESS_TEMPLATES: ProcessTemplate[] = [
  {
    id: 'sealant',
    name: '실란트·접착제(배합형)',
    desc: '계량 → 배합 → 충진 → 검사 → 포장. 배합 온도·시간·진공도, 충진 속도를 기록합니다.',
    steps: (scale) => [
      ends.receive,
      { id: 'weigh', name: '계량·준비', kind: 'material_issue', capacityPerDay: 6000 * scale, costPerUnit: 14, setupCost: 20000, conditionKeys: [], enabled: true },
      { id: 'mix', name: '배합·가공', kind: 'process', capacityPerDay: 3000 * scale, costPerUnit: 58, setupCost: 120000, conditionKeys: ['temperatureC', 'mixingMin', 'vacuumKPa'], enabled: true },
      { id: 'fill', name: '충진·조립', kind: 'process', capacityPerDay: 2400 * scale, costPerUnit: 44, setupCost: 60000, conditionKeys: ['fillSpeed'], enabled: true },
      { id: 'qc', name: '품질검사', kind: 'inspection', capacityPerDay: 3 + scale, costPerUnit: 9, setupCost: 0, conditionKeys: [], enabled: true },
      { id: 'pack', name: '포장', kind: 'packing', capacityPerDay: 4000 * scale, costPerUnit: 24, setupCost: 10000, conditionKeys: [], enabled: true },
      ends.ship,
    ],
  },
  {
    id: 'assembly',
    name: '조립(부품 조립·시험)',
    desc: '부품 불출 → 부분 조립 → 최종 조립 → 기능·누설 시험 → 출하 검사 → 포장. 체결 토크·시험 압력을 기록합니다.',
    steps: (scale) => [
      ends.receive,
      { id: 'kit', name: '부품 불출·키팅', kind: 'material_issue', capacityPerDay: 5000 * scale, costPerUnit: 10, setupCost: 15000, conditionKeys: [], enabled: true },
      { id: 'sub', name: '부분 조립', kind: 'process', capacityPerDay: 1500 * scale, costPerUnit: 120, setupCost: 40000, conditionKeys: ['torqueNm'], enabled: true },
      { id: 'final', name: '최종 조립', kind: 'process', capacityPerDay: 1200 * scale, costPerUnit: 150, setupCost: 60000, conditionKeys: ['torqueNm'], enabled: true },
      { id: 'test', name: '기능·누설 시험', kind: 'process', capacityPerDay: 1500 * scale, costPerUnit: 40, setupCost: 20000, conditionKeys: ['leakKPa'], enabled: true },
      { id: 'qc', name: '출하 검사', kind: 'inspection', capacityPerDay: 3 + scale, costPerUnit: 12, setupCost: 0, conditionKeys: [], enabled: true },
      { id: 'pack', name: '포장', kind: 'packing', capacityPerDay: 3000 * scale, costPerUnit: 20, setupCost: 10000, conditionKeys: [], enabled: true },
      ends.ship,
    ],
  },
  {
    id: 'machining',
    name: '기계 가공(CNC)',
    desc: '소재 불출·절단 → CNC 가공 → 후처리·세척 → 치수 검사 → 포장. 스핀들 회전수·이송 속도를 기록합니다.',
    steps: (scale) => [
      ends.receive,
      { id: 'cut', name: '소재 불출·절단', kind: 'material_issue', capacityPerDay: 2000 * scale, costPerUnit: 30, setupCost: 30000, conditionKeys: [], enabled: true },
      { id: 'cnc', name: 'CNC 가공', kind: 'process', capacityPerDay: 600 * scale, costPerUnit: 420, setupCost: 150000, conditionKeys: ['spindleRpm', 'feedMmMin'], enabled: true },
      { id: 'deburr', name: '후처리·세척', kind: 'process', capacityPerDay: 1500 * scale, costPerUnit: 60, setupCost: 20000, conditionKeys: [], enabled: true },
      { id: 'qc', name: '치수 검사', kind: 'inspection', capacityPerDay: 3 + scale, costPerUnit: 15, setupCost: 0, conditionKeys: [], enabled: true },
      { id: 'pack', name: '포장', kind: 'packing', capacityPerDay: 3000 * scale, costPerUnit: 18, setupCost: 10000, conditionKeys: [], enabled: true },
      ends.ship,
    ],
  },
  {
    id: 'injection',
    name: '사출 성형',
    desc: '원료 투입·건조 → 사출 성형 → 게이트 컷·외관 선별 → 외관·치수 검사 → 포장. 건조 온도·금형 온도·사이클 타임을 기록합니다.',
    steps: (scale) => [
      ends.receive,
      { id: 'dry', name: '원료 투입·건조', kind: 'material_issue', capacityPerDay: 20000 * scale, costPerUnit: 4, setupCost: 30000, conditionKeys: ['dryTempC'], enabled: true },
      { id: 'mold', name: '사출 성형', kind: 'process', capacityPerDay: 8000 * scale, costPerUnit: 35, setupCost: 250000, conditionKeys: ['moldTempC', 'cycleSec'], enabled: true },
      { id: 'trim', name: '게이트 컷·외관 선별', kind: 'process', capacityPerDay: 10000 * scale, costPerUnit: 12, setupCost: 10000, conditionKeys: [], enabled: true },
      { id: 'qc', name: '외관·치수 검사', kind: 'inspection', capacityPerDay: 3 + scale, costPerUnit: 8, setupCost: 0, conditionKeys: [], enabled: true },
      { id: 'pack', name: '포장', kind: 'packing', capacityPerDay: 12000 * scale, costPerUnit: 6, setupCost: 10000, conditionKeys: [], enabled: true },
      ends.ship,
    ],
  },
];

/** The default layout of each tenant type (unchanged from before templates existed). */
export const defaultProcessSteps = (scale: number) => PROCESS_TEMPLATES[0].steps(scale);
