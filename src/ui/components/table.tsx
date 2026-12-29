'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Search } from 'lucide-react';
import { Button, cx, EmptyState, Input } from './ui';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  sort?: (row: T) => number | string;
  align?: 'left' | 'right' | 'center';
  className?: string;
  /** Hide on mobile card layout */
  hideOnMobile?: boolean;
  /** Primary text on mobile card */
  primary?: boolean;
}

/**
 * Data table: sortable, searchable, row click → detail. On narrow screens it re-arranges into
 * cards (same data, nothing removed).
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  onRowClick,
  search,
  empty,
  testId,
  dense,
  initialSort,
  toolbar,
  pageSize,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (r: T) => string;
  onRowClick?: (r: T) => void;
  search?: (r: T) => string;
  empty?: { title: string; desc?: string; action?: ReactNode };
  testId?: string;
  dense?: boolean;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  toolbar?: ReactNode;
  /** Show this many rows first (PC table and phone cards alike) with a "더 보기" button — long logs stay usable on a phone. */
  pageSize?: number;
}) {
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(pageSize ?? Infinity);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(initialSort ?? null);
  const filtered = useMemo(() => {
    let r = rows;
    const needle = q.trim().toLowerCase(); // (re-review) a trailing space from a phone keyboard is not part of the search
    if (needle && search) {
      r = r.filter((x) => search(x).toLowerCase().includes(needle));
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col?.sort) {
        const f = col.sort;
        r = [...r].sort((a, b) => {
          const va = f(a);
          const vb = f(b);
          const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'ko');
          return sort.dir === 'asc' ? c : -c;
        });
      }
    }
    return r;
  }, [rows, q, search, sort, columns]);
  const shown = filtered.length > limit ? filtered.slice(0, limit) : filtered;
  const more = filtered.length - shown.length;

  return (
    <div data-testid={testId}>
      {(search || toolbar) && (
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          {search && (
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="검색" className="h-11 pl-9 text-[0.86rem]" aria-label="목록 검색" />
            </div>
          )}
          {toolbar}
        </div>
      )}
      {filtered.length === 0 ? (
        q.trim() && rows.length > 0 ? (
          // B-21 ②: the search word is why nothing shows — say so, and offer to clear it (the range stays as chosen)
          <div data-testid={testId ? `${testId}-empty-search` : undefined}>
            <EmptyState
              title={`‘${q.trim()}’ 검색 결과가 없습니다`}
              desc={`지금 보이는 범위의 ${rows.length.toLocaleString('ko-KR')}건 안에서 찾았습니다. 검색어를 지우거나 범위를 바꿔 보세요.`}
              action={<Button size="sm" variant="secondary" className="min-h-[44px]" onClick={() => setQ('')} data-testid={testId ? `${testId}-clear-search` : undefined}>검색어 지우기</Button>}
            />
          </div>
        ) : (
          <EmptyState title={empty?.title ?? '표시할 항목이 없습니다'} desc={[empty?.desc, q.trim() ? `검색어 ‘${q.trim()}’도 적용되어 있습니다.` : ''].filter(Boolean).join(' ') || undefined} action={empty?.action} />
        )
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-2xl border border-line bg-raised shadow-card md:block">
            <div className="scrollbar-thin relative overflow-x-auto">
              <table className="w-full min-w-[640px] text-left">
                <thead className="bg-canvas/80 text-[0.78rem] text-muted">
                  <tr>
                    {columns.map((c) => (
                      <th key={c.key} className={cx('whitespace-nowrap px-4 py-3 font-medium', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center')}>
                        {c.sort ? (
                          <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'desc' }))}>
                            {c.header}
                            {sort?.key === c.key && (sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                          </button>
                        ) : (
                          c.header
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="text-[0.88rem]">
                  {shown.map((r) => (
                    <tr
                      key={rowKey(r)}
                      onClick={onRowClick ? () => onRowClick(r) : undefined}
                      onKeyDown={onRowClick ? (e) => e.key === 'Enter' && onRowClick(r) : undefined}
                      tabIndex={onRowClick ? 0 : undefined}
                      className={cx('row-hover border-t border-line/80', onRowClick && 'cursor-pointer')}
                    >
                      {columns.map((c) => (
                        <td key={c.key} className={cx(dense ? 'px-4 py-2' : 'px-4 py-3', 'align-middle', c.align === 'right' && 'num text-right', c.align === 'center' && 'text-center', c.className)}>
                          {c.cell(r)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="flex flex-col gap-2 md:hidden">
            {columns.some((c) => c.sort) && (
              // the PC table sorts by clicking a column header; the phone gets the same sorts as a select
              <label className="flex items-center justify-end gap-2 text-[0.8rem] text-ink-2">
                정렬
                <select
                  className="min-h-[40px] rounded-lg border border-line bg-raised px-2 text-[0.82rem]"
                  value={sort ? `${sort.key}:${sort.dir}` : ''}
                  onChange={(e) => {
                    const [key, dir] = e.target.value.split(':');
                    setSort(key ? { key, dir: dir as 'asc' | 'desc' } : null);
                  }}
                  data-testid={testId ? `${testId}-mobile-sort` : 'mobile-sort'}
                >
                  <option value="">기본 순서</option>
                  {columns.filter((c) => c.sort).flatMap((c) => [
                    <option key={`${c.key}:desc`} value={`${c.key}:desc`}>{c.header} ↓</option>,
                    <option key={`${c.key}:asc`} value={`${c.key}:asc`}>{c.header} ↑</option>,
                  ])}
                </select>
              </label>
            )}
            {shown.map((r) => {
              const primary = columns.find((c) => c.primary) ?? columns[0];
              return (
                <div
                  key={rowKey(r)}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  onKeyDown={onRowClick ? (e) => (e.key === 'Enter' || e.key === ' ') && onRowClick(r) : undefined}
                  role={onRowClick ? 'button' : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  className={cx('press rounded-2xl border border-line bg-raised p-4 shadow-card', onRowClick && 'active:bg-soft/50')}
                >
                  <div className="mb-2 text-[0.95rem] font-bold text-ink">{primary.cell(r)}</div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    {columns
                      .filter((c) => c !== primary)
                      .map((c) => (
                        // v5.2: no column is dropped on a phone — long text columns take the full card width instead
                        <div key={c.key} className={cx('min-w-0', c.hideOnMobile && 'col-span-2')}>
                          <dt className="text-[0.72rem] text-muted">{c.header}</dt>
                          <dd className="num break-words text-[0.84rem] text-ink">{c.cell(r)}</dd>
                        </div>
                      ))}
                  </dl>
                </div>
              );
            })}
          </div>
          {more > 0 && pageSize && (
            <div className="mt-3 flex items-center justify-center gap-3 text-[0.82rem] text-ink-2">
              <span>{shown.length.toLocaleString('ko-KR')} / {filtered.length.toLocaleString('ko-KR')}건 표시</span>
              <button type="button" className="press min-h-[44px] rounded-xl border border-line bg-raised px-4 font-bold text-ink hover:bg-canvas" onClick={() => setLimit((l) => l + pageSize)} data-testid={testId ? `${testId}-more` : 'table-more'}>
                {Math.min(more, pageSize).toLocaleString('ko-KR')}건 더 보기
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
