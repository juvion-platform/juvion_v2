import { describe, it, expect } from 'vitest';
import router from '../routes';
import { isSubDomain } from '../../../shared/rbac/sub-domains';

/**
 * 012 Phase 0 — the academics router as a registry.
 *
 * (a) A method + path registered twice is dead code: Express runs the first
 *     match and the second never answers. Six exam routes were in that state.
 * (b) Academics fails closed for sub-domain-scoped policies (authorize.ts), so
 *     a route that declares no sub-domain refuses faculty, ST-EXAM and the
 *     course coordinator outright. Every route must therefore declare one.
 */

interface RbacTag { module: string; action: string; subDomain?: string; dynamic?: boolean }
interface RouteInfo { method: string; path: string; rbac: RbacTag[] }

function routes(): RouteInfo[] {
  const out: RouteInfo[] = [];
  for (const layer of (router as any).stack) {
    if (!layer.route) continue;
    const rbac = (layer.route.stack as any[])
      .map((s) => s.handle?.rbac as RbacTag | undefined)
      .filter((t): t is RbacTag => !!t);
    for (const method of Object.keys(layer.route.methods)) {
      out.push({ method: method.toUpperCase(), path: layer.route.path, rbac });
    }
  }
  return out;
}

/**
 * Pre-existing non-exam duplicates (W02 "academic delivery" block re-registered
 * curriculum/section/elective/timetable paths). Out of scope for 012; pinned so a
 * new duplicate fails, and removing one of these is the way to shrink the list.
 */
const KNOWN_NON_EXAM_DUPLICATES = [
  'GET /timetables/:id/conflicts',
  'POST /curriculum/instantiate',
  'POST /elective-allocations/finalize',
  'POST /elective-allocations/optimize',
  'POST /sections/form',
].sort();

/** Routes that authorize per slot in their own controller (class-exception-controller.ts). */
const OWN_CHECK = ['POST /class-exceptions', 'DELETE /class-exceptions/:id'];

describe('academics router registry', () => {
  it('registers no method + path twice beyond the pinned non-exam list', () => {
    const seen = new Map<string, number>();
    for (const r of routes()) {
      const key = `${r.method} ${r.path}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    const dupes = [...seen].filter(([, n]) => n > 1).map(([k]) => k).sort();
    expect(dupes).toEqual(KNOWN_NON_EXAM_DUPLICATES);
  });

  it('declares a valid academics sub-domain on every route', () => {
    const missing: string[] = [];
    for (const r of routes()) {
      const key = `${r.method} ${r.path}`;
      if (OWN_CHECK.includes(key)) continue;
      const tag = r.rbac.find((t) => t.module === 'academics');
      if (!tag || (!tag.subDomain && !tag.dynamic)) { missing.push(key); continue; }
      if (tag.subDomain && !isSubDomain('academics', tag.subDomain)) missing.push(`${key} (unknown "${tag.subDomain}")`);
    }
    expect(missing).toEqual([]);
  });

  it('gates result approval and publication on the approve action', () => {
    const publish = routes().find((r) => r.method === 'POST' && r.path === '/results/publish');
    expect(publish?.rbac.find((t) => t.module === 'academics')).toMatchObject({ action: 'approve', subDomain: 'results' });
    const transition = routes().find((r) => r.method === 'POST' && r.path === '/semester-results/transition');
    expect(transition?.rbac.find((t) => t.module === 'academics')).toMatchObject({ dynamic: true, subDomain: 'results' });
  });
});
