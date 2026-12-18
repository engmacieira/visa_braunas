/**
 * Camada de Rede Central (HTTP Client com Axios)
 * Configuração de baseURL, timeout, helpers de sessão JWT e interceptors para
 * injeção automática de Bearer Token e tratamento global de expiração de sessão (HTTP 401).
 */

import axios, { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from "axios";
import { APP_CONFIG } from "../config/app.config";
import { applyAxiosDebugMiddleware } from "./axiosDebugMiddleware";
import { attachLoadingInterceptors } from "./loadingManager";

export interface RequestOptions extends RequestInit {
  params?: Record<string, string | number | boolean | undefined | null>;
}

/**
 * Erro tipado de API para padronização de status HTTP e payload de erro
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public message: string,
    public data?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ApiClientWithSession extends AxiosInstance {
  getToken: () => string | null;
  setToken: (token: string) => void;
  clearToken: () => void;
}

function getToken(): string | null {
  try {
    return localStorage.getItem(APP_CONFIG.storageKeys.token);
  } catch {
    return null;
  }
}

function setToken(token: string): void {
  try {
    localStorage.setItem(APP_CONFIG.storageKeys.token, token);
  } catch {
    // Ignora erro de acesso ao localStorage (ex: SSR / cookies bloqueados)
  }
}

function clearToken(): void {
  try {
    localStorage.removeItem(APP_CONFIG.storageKeys.token);
    localStorage.removeItem(APP_CONFIG.storageKeys.user);
  } catch {
    // noop
  }
}

/**
 * Cliente HTTP principal autenticado para consumo de endpoints protegidos da API
 */
export const apiClient: ApiClientWithSession = Object.assign(
  axios.create({
    baseURL: APP_CONFIG.apiBaseUrl,
    timeout: 15000,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
  }),
  {
    getToken,
    setToken,
    clearToken,
  }
);

/**
 * Cliente HTTP público isolado para consultas de cidadãos e validação pública de QR Code
 */
export const publicApiClient: AxiosInstance = axios.create({
  baseURL: APP_CONFIG.apiBaseUrl,
  timeout: 10000,
  headers: {
    Accept: "application/json",
  },
});

// 1. Rastreamento reativo de requisições ativas para o indicador de Loading Global
attachLoadingInterceptors(apiClient);
attachLoadingInterceptors(publicApiClient);

// 2. Middleware de Depuração de Rede e API em ambas as instâncias
applyAxiosDebugMiddleware(apiClient);
applyAxiosDebugMiddleware(publicApiClient);

// Interceptor de Requisição: Injeta automaticamente o Bearer Token sem sobrescrever header explícito
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = apiClient.getToken();
    const hasExplicitAuth = Boolean(
      config.headers &&
        (config.headers.Authorization ||
          (typeof config.headers.get === "function" && config.headers.get("Authorization")))
    );
    if (token && config.headers && !hasExplicitAuth) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error: unknown) => {
    return Promise.reject(error);
  }
);

// Interceptor de Resposta: Trata 401 (Sessão Expirada) e limpa credenciais locais
apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<{ detail?: string | Array<{ msg: string }> }>) => {
    if (error.response?.status === 401) {
      apiClient.clearToken();

      // Emite evento para que o AuthContext e a UI reajam imediatamente
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("vigiminas:auth:unauthorized"));
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;
