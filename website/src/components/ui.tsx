'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ClipboardList,
  Flag,
  Gift,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Radio,
  Settings,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { getPresetAvatar } from '@/constants/avatars';
import type { AdminPagination, AdminSessionUser } from '@/types/admin';
import { AdminApiError, adminApi, getAdminErrorMessage } from '@/services/api';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/users', label: 'User Management', icon: Users },
  { href: '/rooms', label: 'Live Rooms', icon: Radio },
  { href: '/gifts', label: 'Gift Catalogue', icon: Gift },
  { href: '/transactions', label: 'Demo Transactions', icon: History },
  { href: '/reports', label: 'Reports & Moderation', icon: Flag },
  { href: '/audit-logs', label: 'Admin Audit Logs', icon: ClipboardList },
  { href: '/settings', label: 'Admin Settings', icon: Settings },
] as const;

export function AdminShell({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  children: (operator: AdminSessionUser) => React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const meQuery = useQuery({
    queryKey: ['admin', 'me'],
    queryFn: adminApi.me,
    retry: false,
  });

  const logoutMutation = useMutation({
    mutationFn: adminApi.logout,
    onSettled: () => {
      queryClient.clear();
      router.replace('/login');
    },
  });

  useEffect(() => {
    if (
      meQuery.error instanceof AdminApiError &&
      (meQuery.error.status === 401 || meQuery.error.status === 403)
    ) {
      router.replace('/login');
    }
  }, [meQuery.error, router]);

  const operator = meQuery.data?.operator;

  return (
    <div className="admin-shell">
      <div
        className={`sidebar-backdrop ${sidebarOpen ? 'open' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`admin-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div>
          <div className="sidebar-brand">
            <span className="brand-mark">
              <Shield size={16} strokeWidth={1.75} />
            </span>
            <span>Cadence Admin</span>
          </div>

          <nav className="sidebar-nav" aria-label="Admin navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                item.href === '/'
                  ? pathname === '/'
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setSidebarOpen(false)}
                  className={`nav-link ${isActive ? 'active' : ''}`}
                >
                  <Icon size={18} strokeWidth={1.75} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="sidebar-footer">
          {operator ? (
            <div style={{ fontSize: 13 }}>
              <div style={{ fontWeight: 600 }}>{operator.displayName}</div>
              <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                @{operator.username} · {operator.role}
              </div>
            </div>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={logoutMutation.isPending}
            onClick={() => logoutMutation.mutate()}
          >
            <LogOut size={14} strokeWidth={1.75} />
            <span>{logoutMutation.isPending ? 'Signing out...' : 'Sign Out'}</span>
          </button>
        </div>
      </aside>

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              aria-label="Toggle navigation menu"
              onClick={() => setSidebarOpen((open) => !open)}
            >
              {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <h1 className="topbar-title">{title}</h1>
          </div>
          {actions ? <div style={{ display: 'flex', gap: 8 }}>{actions}</div> : null}
        </header>

        <main className="admin-content">
          {meQuery.isPending ? (
            <AdminLoadingPanel label="Verifying operator session..." />
          ) : meQuery.isError ? (
            <AdminErrorPanel
              title="Administrator session unavailable"
              message={getAdminErrorMessage(meQuery.error)}
              onRetry={() => void meQuery.refetch()}
            />
          ) : operator ? (
            children(operator)
          ) : null}
        </main>
      </div>
    </div>
  );
}

export function StatusBadge({
  value,
  tone,
}: {
  value: string;
  tone?: 'live' | 'warning' | 'danger' | 'accent' | 'neutral';
}) {
  const resolved =
    tone ??
    (value === 'active' || value === 'live' || value === 'resolved'
      ? 'live'
      : value === 'suspended' || value === 'under_review' || value === 'featured'
        ? 'warning'
        : value === 'banned' || value === 'open'
          ? 'danger'
          : value === 'admin' || value === 'moderator' || value === 'created'
            ? 'accent'
            : 'neutral');

  const cls =
    resolved === 'live'
      ? 'badge badge-live'
      : resolved === 'warning'
        ? 'badge badge-warning'
        : resolved === 'danger'
          ? 'badge badge-danger'
          : resolved === 'accent'
            ? 'badge badge-accent'
            : 'badge';

  return <span className={cls}>{value.replace(/_/g, ' ')}</span>;
}

export function PaginationBar({
  pagination,
  onPageChange,
}: {
  pagination: AdminPagination | undefined;
  onPageChange: (page: number) => void;
}) {
  if (!pagination) return null;
  return (
    <div className="pagination-bar">
      <span className="tabular">
        Page {pagination.page} of {Math.max(1, pagination.totalPages)} · {pagination.totalItems}{' '}
        total
      </span>
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={pagination.page <= 1}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function AdminLoadingPanel({ label = 'Loading records...' }: { label?: string }) {
  return (
    <div className="panel">
      <div className="state-box">
        <div style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>{label}</div>
      </div>
    </div>
  );
}

export function AdminEmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="state-box">
      <div className="state-icon">{icon}</div>
      <div style={{ fontWeight: 600, fontSize: 15 }}>{title}</div>
      <div style={{ color: 'var(--text-secondary)', maxWidth: 380 }}>{body}</div>
      {action}
    </div>
  );
}

export function AdminErrorPanel({
  title = 'Unable to load data',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="panel" style={{ borderColor: 'var(--status-danger-border)' }}>
      <div className="state-box">
        <div
          className="state-icon"
          style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
        >
          <AlertCircle size={22} strokeWidth={1.75} />
        </div>
        <div style={{ fontWeight: 600, color: 'var(--status-danger)' }}>{title}</div>
        <div style={{ color: 'var(--text-secondary)', maxWidth: 420 }}>{message}</div>
        {onRetry ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
            Retry
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ConfirmActionModal({
  open,
  title,
  description,
  confirmLabel,
  danger = true,
  requireReason = true,
  reasonLabel = 'Audit reason',
  reasonPlaceholder = 'Explain why this administrative action is required...',
  loading = false,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  loading?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!open) setReason('');
  }, [open]);

  if (!open) return null;

  const valid = !requireReason || reason.trim().length >= 5;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>{title}</h2>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Close modal"
            disabled={loading}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{description}</p>

        {error ? <div className="banner banner-danger">{error}</div> : null}

        {requireReason ? (
          <div className="field">
            <label htmlFor="modal-audit-reason">{reasonLabel}</label>
            <textarea
              id="modal-audit-reason"
              className="textarea"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              maxLength={300}
            />
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Minimum 5 characters. Recorded in admin audit logs.
            </span>
          </div>
        ) : null}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" disabled={loading} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            disabled={!valid || loading}
            onClick={() => onConfirm(reason.trim())}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function UserAvatar({
  name,
  avatarId,
  size = 36,
}: {
  name: string;
  avatarId?: string | null;
  size?: number;
}) {
  const preset = getPresetAvatar(avatarId);

  return (
    <img
      src={preset.src}
      alt={name ? `${name} avatar` : preset.label}
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        objectFit: 'cover',
        border: '1px solid var(--border-subtle)',
        backgroundColor: 'var(--bg-subtle)',
        flexShrink: 0,
        display: 'block',
      }}
    />
  );
}
