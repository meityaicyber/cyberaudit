import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api, { refreshAccessToken } from '../api/axios';
import {
  clearAuthMemory,
  getAccessToken,
  getCsrfToken,
  setAccessToken,
  setCsrfToken,
} from '../api/tokenStore';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchMe = useCallback(async () => {
    try {
      if (!getAccessToken()) {
        if (!getCsrfToken()) {
          setUser(null);
          setLoading(false);
          return;
        }
        await refreshAccessToken();
      }
      const response = await api.get('/api/auth/me');
      setUser(response.data);
    } catch {
      setUser(null);
      clearAuthMemory();
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMe();
  }, [fetchMe]);

  const login = async (username, password) => {
    const response = await api.post('/api/auth/login', { username, password });
    const { access_token, csrf_token } = response.data || {};
    setAccessToken(access_token);
    if (csrf_token) {
      setCsrfToken(csrf_token);
    }
    await fetchMe();
    return response.data;
  };

  const logout = async () => {
    try {
      const csrfToken = getCsrfToken();
      await api.post(
        '/api/auth/logout',
        {},
        csrfToken ? { headers: { 'X-CSRF-Token': csrfToken } } : undefined
      );
    } catch {
      // ignore errors on logout
    }
    setUser(null);
    clearAuthMemory();
  };

  const hasRole = (role) => {
    return user?.roles?.includes(role) || false;
  };

  const isAdmin = () => hasRole('ADMIN');

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, hasRole, isAdmin, fetchMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export default AuthContext;
