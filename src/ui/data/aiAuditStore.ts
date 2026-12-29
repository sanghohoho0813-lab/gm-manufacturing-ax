'use client';

import { describeAiCall, type AiCallKind, type AiCallOutcome, type AiCallRecord } from '@/domain/aiAudit';
import { DomainError } from '@/domain/money';
import { newId } from '@/application/tx';
import type { Actor } from '@/domain/types';

/**
 * B-16 AI call log. DEMO: this browser's demo company only (localStorage, newest 500, cleared with the
 * demo reset). LIVE: the append-only server table, read through GET /api/live/audit/ai (owner/manager).
 */
const MAX = 500;
const key = (tenantId: string) => `gmx:aiaudit:v1:${tenantId}`;
export const AI_AUDIT_EVENT = 'gmx:aiaudit';
export const EMPTY_AI_CALLS: AiCallRecord[] = [];
const cache = new Map<string, { raw: string | null; list: AiCallRecord[] }>();

export function readDemoAiCalls(tenantId: string): AiCallRecord[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key(tenantId));
  } catch {
    raw = null;
  }
  const hit = cache.get(tenantId);
  if (hit && hit.raw === raw) return hit.list;
  let list: AiCallRecord[] = EMPTY_AI_CALLS;
  try {
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    list = Array.isArray(parsed) ? (parsed as AiCallRecord[]) : EMPTY_AI_CALLS;
  } catch {
    list = EMPTY_AI_CALLS;
  }
  cache.set(tenantId, { raw, list });
  return list;
}

export function outcomeOf(e: unknown): AiCallOutcome {
  if (!(e instanceof DomainError)) return 'error';
  if (e.code === 'FORBIDDEN') return 'denied';
  if (e.code === 'RATE_LIMITED') return 'limited';
  if (e.code === 'INVALID_INPUT' || e.code === 'NOT_FOUND') return 'invalid';
  return 'error';
}

export function recordDemoAiCall(actor: Actor, kind: AiCallKind, raw: unknown, outcome: AiCallOutcome): void {
  const rec: AiCallRecord = { id: newId('aic'), at: new Date().toISOString(), memberId: actor.userId, memberName: actor.name, role: actor.role, kind, ...describeAiCall(kind, raw), outcome };
  try {
    const next = [...readDemoAiCalls(actor.tenantId), rec].slice(-MAX);
    window.localStorage.setItem(key(actor.tenantId), JSON.stringify(next));
  } catch {
    /* storage full: the demo keeps working, the log is best-effort in DEMO only */
  }
  window.dispatchEvent(new CustomEvent(AI_AUDIT_EVENT, { detail: actor.tenantId }));
}

export function clearDemoAiCalls(tenantId: string): void {
  try {
    window.localStorage.removeItem(key(tenantId));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new CustomEvent(AI_AUDIT_EVENT, { detail: tenantId }));
}

