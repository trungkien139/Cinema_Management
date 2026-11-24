import axios from "axios";

const serviceUrl = (port, path) =>
  `${import.meta.env?.VITE_API_BASE_URL || (import.meta.env?.PROD ? globalThis.location.origin : `http://localhost:${port}`)}${path}`;

const AUTH_TOKEN_KEY = "cinema_access_token";
const USER_STORAGE_KEY = "cinema_user";
const REFRESH_TOKEN_KEY = "cinema_refresh_token";

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_error) {
    return null;
  }
}

export function getAccessToken() {
  return localStorage.getItem(AUTH_TOKEN_KEY) || "";
}

export function getRefreshToken() {
  return localStorage.getItem(REFRESH_TOKEN_KEY) || "";
}

export function setAuthSession(user, accessToken, refreshToken) {
  try {
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
    localStorage.setItem(AUTH_TOKEN_KEY, accessToken);
    if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } catch (_e) {
    // ignore storage errors
  }
}

export function clearAuthSession() {
  try {
    localStorage.removeItem(USER_STORAGE_KEY);
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  } catch (_e) {}
}

export const authApi = axios.create({ baseURL: serviceUrl(4003, "/api/auth") });
export const seatApi = axios.create({
  baseURL: serviceUrl(4001, "/api/seats"),
});
export const bookingApi = axios.create({
  baseURL: serviceUrl(4003, "/api/bookings"),
});
export const catalogApi = axios.create({
  baseURL: serviceUrl(4006, "/api/catalog"),
});

let refreshPromise = null;
const publicAuthPaths = [
  "/login",
  "/register",
  "/refresh",
  "/forgot-password",
  "/reset-password",
];
for (const client of [authApi, bookingApi, catalogApi]) {
  client.interceptors.request.use((config) => {
    const token = getAccessToken();
    if (token) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  });
  client.interceptors.response.use(
    (response) => response,
    async (error) => {
      const original = error.config;
      if (
        !original ||
        original._retry ||
        error.response?.status !== 401 ||
        (client === authApi && publicAuthPaths.includes(original.url))
      )
        throw error;
      const refreshToken = getRefreshToken();
      if (!refreshToken) throw error;
      original._retry = true;
      try {
        const currentToken = getAccessToken();
        if (
          currentToken &&
          original.headers?.Authorization !== `Bearer ${currentToken}`
        )
          return client(original);
        if (!refreshPromise)
          refreshPromise = authApi
            .post("/refresh", { refreshToken })
            .then(({ data }) => {
              setAuthSession(data.user, data.accessToken, data.refreshToken);
              return data;
            })
            .catch((refreshError) => {
              clearAuthSession();
              throw refreshError;
            })
            .finally(() => {
              refreshPromise = null;
            });
        await refreshPromise;
        return client(original);
      } catch {
        throw error;
      }
    },
  );
}
