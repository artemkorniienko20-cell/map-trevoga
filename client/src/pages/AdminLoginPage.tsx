import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Lock, Shield } from 'lucide-react';
import { api, setAdminToken } from '../services/api';

export const AdminLoginPage: React.FC<{ onSuccess: () => void }> = ({ onSuccess }) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(username, password);
      setAdminToken(res.token);
      onSuccess();
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Помилка входу');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: 'rgba(59, 130, 246, 0.18)',
              border: '1px solid rgba(59, 130, 246, 0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#60a5fa',
            }}
          >
            <Shield size={20} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: 18 }}>Satana Map · Адмін</h1>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              Керування картою тривог та подіями
            </div>
          </div>
        </div>

        <form onSubmit={handleSubmit} style={{ marginTop: 20 }}>
          {error && <div className="error-box">{error}</div>}

          <div className="form-group">
            <label className="form-label" htmlFor="admin-user">
              Логін
            </label>
            <input
              id="admin-user"
              className="input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="admin-pass">
              Пароль
            </label>
            <input
              id="admin-pass"
              type="password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="Задається у .env (ADMIN_PASSWORD)"
              required
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading}
            style={{ width: '100%', padding: '10px 14px', marginTop: 6 }}
          >
            <Lock size={15} />
            <span>{loading ? 'Вхід...' : 'Увійти в адмінку'}</span>
          </button>
        </form>

        <div style={{ marginTop: 18, textAlign: 'center' }}>
          <Link to="/" className="btn btn-sm" style={{ width: '100%' }}>
            <ArrowLeft size={14} />
            <span>Повернутись до публічної карти</span>
          </Link>
        </div>
      </div>
    </div>
  );
};
