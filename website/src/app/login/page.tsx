'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Shield } from 'lucide-react';
import { adminLoginSchema } from '@/types/admin';
import { adminApi, getAdminErrorMessage } from '@/services/api';

export default function AdminLoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const parsed = adminLoginSchema.safeParse({ email, password });

  const loginMutation = useMutation({
    mutationFn: () =>
      adminApi.login({
        email: email.trim(),
        password,
      }),
    onSuccess: ({ operator }) => {
      queryClient.setQueryData(['admin', 'me'], { operator });
      router.replace('/');
    },
  });

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: 'var(--bg-canvas)',
      }}
    >
      <div className="panel" style={{ width: '100%', maxWidth: 420 }}>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="brand-mark" style={{ width: 36, height: 36 }}>
              <Shield size={18} strokeWidth={1.75} />
            </span>
            <div>
              <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Cadence Admin</h1>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Trust, Safety & Platform Operations
              </div>
            </div>
          </div>

          {loginMutation.isError ? (
            <div className="banner banner-danger">{getAdminErrorMessage(loginMutation.error)}</div>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (parsed.success) loginMutation.mutate();
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
          >
            <div className="field">
              <label htmlFor="admin-email">Operator email</label>
              <input
                id="admin-email"
                type="email"
                className="input"
                autoComplete="email"
                placeholder="admin@cadencevoice.app"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="admin-password">Password</label>
              <input
                id="admin-password"
                type="password"
                className="input"
                autoComplete="current-password"
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={!parsed.success || loginMutation.isPending}
              style={{ width: '100%' }}
            >
              {loginMutation.isPending ? 'Signing in...' : 'Sign In to Console'}
            </button>
          </form>

          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>
            Restricted to accounts with platform role <span className="mono">admin</span> or{' '}
            <span className="mono">moderator</span>. All actions are audit logged.
          </p>
        </div>
      </div>
    </div>
  );
}
