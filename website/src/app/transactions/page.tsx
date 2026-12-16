'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { History, Search } from 'lucide-react';
import type { WalletTransaction } from '@/types/admin';
import { adminApi, getAdminErrorMessage } from '@/services/api';
import {
  AdminEmptyState,
  AdminErrorPanel,
  AdminLoadingPanel,
  AdminShell,
  PaginationBar,
  StatusBadge,
} from '@/components/ui';

type EntryFilter = WalletTransaction['entryType'] | 'all';

export default function DemoTransactionHistoryPage() {
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [entryType, setEntryType] = useState<EntryFilter>('all');
  const [page, setPage] = useState(1);

  const txQuery = useQuery({
    queryKey: ['admin', 'transactions', { q, entryType, page }],
    queryFn: () => adminApi.listTransactions({ q, entryType, page, pageSize: 25 }),
  });

  const transactions = txQuery.data?.transactions ?? [];

  return (
    <AdminShell title="Demo Transaction History">
      {() => (
        <div className="panel">
          <div className="panel-header">
            <form
              className="toolbar-filters"
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                setQ(searchInput.trim());
              }}
            >
              <input
                type="text"
                className="input"
                placeholder="Search @username or reference ID..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                style={{ minWidth: 250 }}
              />
              <button type="submit" className="btn btn-secondary">
                <Search size={15} />
                <span>Search</span>
              </button>
            </form>

            <div className="toolbar-filters">
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Non-monetary demo coin ledger
              </span>
              <select
                aria-label="Filter by ledger entry type"
                className="select"
                value={entryType}
                onChange={(e) => {
                  setEntryType(e.target.value as EntryFilter);
                  setPage(1);
                }}
              >
                <option value="all">All entry types</option>
                <option value="welcome_grant">welcome_grant</option>
                <option value="demo_topup">demo_topup</option>
                <option value="gift_sent">gift_sent</option>
                <option value="admin_adjustment">admin_adjustment</option>
              </select>
            </div>
          </div>

          {txQuery.isPending ? (
            <AdminLoadingPanel label="Loading demo coin ledger..." />
          ) : txQuery.isError ? (
            <AdminErrorPanel
              title="Could not load demo transactions"
              message={getAdminErrorMessage(txQuery.error)}
              onRetry={() => void txQuery.refetch()}
            />
          ) : transactions.length === 0 ? (
            <AdminEmptyState
              icon={<History size={20} strokeWidth={1.75} />}
              title="No demo coin transactions"
              body="Welcome grants, demo refills, gift transfers, and admin coin adjustments appear here."
              action={
                q || entryType !== 'all' ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setSearchInput('');
                      setQ('');
                      setEntryType('all');
                      setPage(1);
                    }}
                  >
                    Reset Filters
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Timestamp</th>
                      <th>User</th>
                      <th>Entry Type</th>
                      <th>Description</th>
                      <th>Delta</th>
                      <th>Balance After</th>
                      <th>Reference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td className="tabular" style={{ color: 'var(--text-secondary)' }}>
                          {new Date(tx.createdAt).toLocaleString()}
                        </td>
                        <td>
                          <Link href={`/users/${tx.userId}`}>@{tx.username}</Link>
                        </td>
                        <td>
                          <StatusBadge value={tx.entryType} tone="neutral" />
                        </td>
                        <td>{tx.description}</td>
                        <td
                          className="tabular"
                          style={{
                            fontWeight: 600,
                            color: tx.delta >= 0 ? 'var(--status-live)' : 'var(--text-primary)',
                          }}
                        >
                          {tx.delta >= 0 ? `+${tx.delta}` : tx.delta}
                        </td>
                        <td className="tabular">{tx.balanceAfter.toLocaleString()}</td>
                        <td className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {tx.referenceId ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar pagination={txQuery.data?.pagination} onPageChange={setPage} />
            </>
          )}
        </div>
      )}
    </AdminShell>
  );
}
