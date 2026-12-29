import React, { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { PublicMapPage } from './pages/PublicMapPage';
import { api, getAdminToken } from './services/api';

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'dark' | 'light'>(
    () => (localStorage.getItem('trevoga_theme') as 'dark' | 'light') || 'dark'
  );
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [checkingAuth, setCheckingAuth] = useState<boolean>(true);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('trevoga_theme', theme);
  }, [theme]);

  useEffect(() => {
    const token = getAdminToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    api
      .me()
      .then(() => setIsAdmin(true))
      .catch(() => setIsAdmin(false))
      .finally(() => setCheckingAuth(false));
  }, []);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            <PublicMapPage
              theme={theme}
              onToggleTheme={toggleTheme}
              isAdmin={isAdmin}
              onAdminLoginSuccess={() => setIsAdmin(true)}
            />
          }
        />
        <Route
          path="/admin"
          element={
            checkingAuth ? (
              <div className="auth-page">Перевірка авторизації...</div>
            ) : isAdmin ? (
              <AdminDashboardPage
                theme={theme}
                onToggleTheme={toggleTheme}
                onLogout={() => setIsAdmin(false)}
              />
            ) : (
              <AdminLoginPage onSuccess={() => setIsAdmin(true)} />
            )
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
};
