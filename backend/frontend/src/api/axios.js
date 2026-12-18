import axios from 'axios';
import {
  clearAuthMemory,
  getAccessToken,
  getCsrfToken,
  setAccessToken,
  setCsrfToken,
} from './tokenStore';

const API_URL = import.meta.env.VITE_API_URL || '';

const api = axios.create({
  baseURL: API_URL,
  timeout: 0, // Infinite timeout for long ML pipeline
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

let refreshInFlight = null;

export async function refreshAccessToken() {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    const csrfToken = getCsrfToken();
    if (!csrfToken) {
      throw new Error('No active CSRF session');
    }
    const response = await axios.post(
      `${API_URL}/api/auth/refresh`,
      {},
      {
        withCredentials: true,
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
      }
    );
    const { access_token, csrf_token } = response.data || {};
    if (!access_token) {
      throw new Error('Refresh response did not contain access_token');
    }
    setAccessToken(access_token);
    if (csrf_token) {
      setCsrfToken(csrf_token);
    }
    return access_token;
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

// Request interceptor - attach in-memory Bearer token
api.interceptors.request.use(
  (config) => {
    const token = getAccessToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor - handle 401 with single-flight HttpOnly cookie refresh
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const reqUrl = originalRequest?.url || '';

    if (
      reqUrl.includes('/api/auth/login') ||
      reqUrl.includes('/api/auth/refresh') ||
      reqUrl.includes('/api/auth/logout')
    ) {
      return Promise.reject(error);
    }

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      originalRequest._retry = true;
      try {
        const newAccessToken = await refreshAccessToken();
        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        clearAuthMemory();
        if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export default api;
