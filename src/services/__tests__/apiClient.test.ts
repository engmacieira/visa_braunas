import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from "axios";
import { APP_CONFIG } from "../../config/app.config";
import { apiClient, ApiError, publicApiClient } from "../apiClient";

describe("src/services/apiClient (Axios Client)", () => {
  const originalAdapter = apiClient.defaults.adapter;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    apiClient.defaults.adapter = originalAdapter;
    apiClient.clearToken();
  });

  describe("Configurações das instâncias", () => {
    it("deve configurar baseURL e headers padronizados para apiClient", () => {
      expect(apiClient.defaults.baseURL).toBe(APP_CONFIG.apiBaseUrl);
      expect(apiClient.defaults.timeout).toBe(15000);
      expect(apiClient.defaults.headers["Content-Type"]).toBe("application/json");
      expect(apiClient.defaults.headers["Accept"]).toBe("application/json");
    });

    it("deve configurar baseURL e timeout para publicApiClient", () => {
      expect(publicApiClient.defaults.baseURL).toBe(APP_CONFIG.apiBaseUrl);
      expect(publicApiClient.defaults.timeout).toBe(10000);
      expect(publicApiClient.defaults.headers["Accept"]).toBe("application/json");
    });
  });

  describe("Helpers de Sessão (getToken, setToken, clearToken) e ApiError", () => {
    it("deve salvar, recuperar e limpar token e dados do usuário no localStorage", () => {
      apiClient.setToken("jwt-token-valido-12345");
      localStorage.setItem(APP_CONFIG.storageKeys.user, JSON.stringify({ nome: "Fiscal" }));

      expect(apiClient.getToken()).toBe("jwt-token-valido-12345");
      expect(localStorage.getItem(APP_CONFIG.storageKeys.token)).toBe("jwt-token-valido-12345");

      apiClient.clearToken();

      expect(apiClient.getToken()).toBeNull();
      expect(localStorage.getItem(APP_CONFIG.storageKeys.token)).toBeNull();
      expect(localStorage.getItem(APP_CONFIG.storageKeys.user)).toBeNull();
    });

    it("deve lidar com exceções de acesso ao localStorage graciosamente em getToken, setToken e clearToken", async () => {
      const getItemSpy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new DOMException("Storage desabilitado por política de segurança", "SecurityError");
      });
      const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Storage bloqueado", "SecurityError");
      });
      const removeItemSpy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
        throw new DOMException("Storage bloqueado", "SecurityError");
      });

      expect(() => apiClient.setToken("qualquer")).not.toThrow();
      expect(() => apiClient.clearToken()).not.toThrow();
      expect(apiClient.getToken()).toBeNull();

      const adapterMock = vi.fn().mockImplementation(async (config: InternalAxiosRequestConfig) => ({
        data: { ok: true },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      } as AxiosResponse));

      apiClient.defaults.adapter = adapterMock;

      await apiClient.get("/teste-storage-bloqueado");
      const calledConfig = adapterMock.mock.calls[0][0] as InternalAxiosRequestConfig;
      expect(calledConfig.headers.Authorization).toBeUndefined();

      getItemSpy.mockRestore();
      setItemSpy.mockRestore();
      removeItemSpy.mockRestore();
    });

    it("deve instanciar ApiError com status, mensagem, payload e nome padronizado", () => {
      const err = new ApiError(422, "CNPJ inválido", { campo: "cnpj_cpf" });
      expect(err).toBeInstanceOf(Error);
      expect(err).toBeInstanceOf(ApiError);
      expect(err.name).toBe("ApiError");
      expect(err.status).toBe(422);
      expect(err.message).toBe("CNPJ inválido");
      expect(err.data).toEqual({ campo: "cnpj_cpf" });
    });
  });

  describe("Interceptor de Requisição: Injeção de Bearer Token", () => {
    it("deve injetar Bearer Token no cabeçalho Authorization se presente no localStorage", async () => {
      apiClient.setToken("token-jwt-axios-123");

      const adapterMock = vi.fn().mockImplementation(async (config: InternalAxiosRequestConfig) => {
        return {
          data: { autenticado: true },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        } as AxiosResponse;
      });

      apiClient.defaults.adapter = adapterMock;

      const response = await apiClient.get("/usuarios/me");
      expect(response.status).toBe(200);
      expect(adapterMock).toHaveBeenCalled();

      const calledConfig = adapterMock.mock.calls[0][0] as InternalAxiosRequestConfig;
      expect(calledConfig.headers.Authorization).toBe("Bearer token-jwt-axios-123");
    });

    it("não deve sobrescrever header Authorization se ele já foi explicitamente fornecido", async () => {
      apiClient.setToken("token-storage");

      const adapterMock = vi.fn().mockImplementation(async (config: InternalAxiosRequestConfig) => ({
        data: { auth: "custom" },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      } as AxiosResponse));

      apiClient.defaults.adapter = adapterMock;

      await apiClient.get("/custom-auth", {
        headers: {
          Authorization: "Basic dXNlcjpwYXNz",
        },
      });

      const calledConfig = adapterMock.mock.calls[0][0] as InternalAxiosRequestConfig;
      expect(calledConfig.headers.Authorization).toBe("Basic dXNlcjpwYXNz");
    });

    it("não deve injetar Authorization se não houver token no localStorage", async () => {
      const adapterMock = vi.fn().mockImplementation(async (config: InternalAxiosRequestConfig) => {
        return {
          data: { publico: true },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        } as AxiosResponse;
      });

      apiClient.defaults.adapter = adapterMock;

      await apiClient.get("/dados-publicos");
      const calledConfig = adapterMock.mock.calls[0][0] as InternalAxiosRequestConfig;
      expect(calledConfig.headers.Authorization).toBeUndefined();
    });
  });

  describe("Interceptor de Resposta: HTTP 401, Erros HTTP e Limpeza de Sessão", () => {
    it("deve limpar localStorage e disparar evento vigiminas:auth:unauthorized em erro 401", async () => {
      localStorage.setItem(APP_CONFIG.storageKeys.token, "token-a-expirar");
      localStorage.setItem(APP_CONFIG.storageKeys.user, JSON.stringify({ id: 1 }));

      const unauthorizedListener = vi.fn();
      window.addEventListener("vigiminas:auth:unauthorized", unauthorizedListener);

      const adapterMock = vi.fn().mockImplementation(async (config: InternalAxiosRequestConfig) => {
        const error = new AxiosError(
          "Request failed with status code 401",
          "ERR_BAD_REQUEST",
          config,
          {},
          {
            status: 401,
            statusText: "Unauthorized",
            data: { detail: "Sessão expirada." },
            headers: {},
            config,
          } as AxiosResponse
        );
        throw error;
      });

      apiClient.defaults.adapter = adapterMock;

      await expect(apiClient.get("/rota-protegida")).rejects.toThrow();

      expect(localStorage.getItem(APP_CONFIG.storageKeys.token)).toBeNull();
      expect(localStorage.getItem(APP_CONFIG.storageKeys.user)).toBeNull();
      expect(unauthorizedListener).toHaveBeenCalledTimes(1);

      window.removeEventListener("vigiminas:auth:unauthorized", unauthorizedListener);
    });

    it("não deve limpar sessão em erro 403 Forbidden e deve propagar AxiosError com status 403", async () => {
      apiClient.setToken("token-valido-sem-permissao");

      const unauthorizedListener = vi.fn();
      window.addEventListener("vigiminas:auth:unauthorized", unauthorizedListener);

      const adapterMock = vi.fn().mockImplementation(async (config: InternalAxiosRequestConfig) => {
        throw new AxiosError(
          "Request failed with status code 403",
          "ERR_BAD_REQUEST",
          config,
          {},
          {
            status: 403,
            statusText: "Forbidden",
            data: { detail: "Acesso restrito." },
            headers: {},
            config,
          } as AxiosResponse
        );
      });

      apiClient.defaults.adapter = adapterMock;

      await expect(apiClient.get("/admin/recursos")).rejects.toMatchObject({
        response: {
          status: 403,
          data: { detail: "Acesso restrito." },
        },
      });

      expect(apiClient.getToken()).toBe("token-valido-sem-permissao");
      expect(unauthorizedListener).not.toHaveBeenCalled();

      window.removeEventListener("vigiminas:auth:unauthorized", unauthorizedListener);
    });

    it("deve propagar payload detail em erros 422 e falhas de rede", async () => {
      const adapterMock = vi
        .fn()
        .mockImplementationOnce(async (config: InternalAxiosRequestConfig) => {
          throw new AxiosError(
            "Unprocessable Entity",
            "ERR_BAD_REQUEST",
            config,
            {},
            {
              status: 422,
              statusText: "Unprocessable Entity",
              data: { detail: "CNPJ 00.000.000/0000-00 inválido para registro" },
              headers: {},
              config,
            } as AxiosResponse
          );
        })
        .mockImplementationOnce(async (config: InternalAxiosRequestConfig) => {
          throw new AxiosError("Network Error", "ERR_NETWORK", config);
        });

      apiClient.defaults.adapter = adapterMock;

      await expect(apiClient.post("/estabelecimentos", { cnpj_cpf: "000" })).rejects.toMatchObject({
        response: {
          status: 422,
          data: { detail: "CNPJ 00.000.000/0000-00 inválido para registro" },
        },
      });

      await expect(apiClient.get("/status-servico")).rejects.toMatchObject({
        code: "ERR_NETWORK",
        message: "Network Error",
      });
    });

    it("deve tratar respostas HTTP 204 No Content e métodos POST, PATCH e DELETE com params", async () => {
      const adapterMock = vi.fn().mockImplementation(async (config: InternalAxiosRequestConfig) => ({
        data: config.method === "delete" ? "" : { ok: true },
        status: config.method === "delete" ? 204 : 200,
        statusText: config.method === "delete" ? "No Content" : "OK",
        headers: {},
        config,
      } as AxiosResponse));

      apiClient.defaults.adapter = adapterMock;

      const payload = { nome: "Empresa Teste", ativa: true };

      await apiClient.get("/estabelecimentos", {
        params: { termo: "farmacia", skip: 0, limit: 10, ativo: true },
      });
      expect(adapterMock.mock.calls[0][0].params).toEqual({
        termo: "farmacia",
        skip: 0,
        limit: 10,
        ativo: true,
      });

      await apiClient.post("/itens", payload);
      expect(adapterMock.mock.calls[1][0].method).toBe("post");
      expect(adapterMock.mock.calls[1][0].data).toBe(JSON.stringify(payload));

      await apiClient.patch("/itens/item-1", payload);
      expect(adapterMock.mock.calls[2][0].method).toBe("patch");
      expect(adapterMock.mock.calls[2][0].data).toBe(JSON.stringify(payload));

      const deleteResp = await apiClient.delete("/estabelecimentos/123");
      expect(adapterMock.mock.calls[3][0].method).toBe("delete");
      expect(deleteResp.status).toBe(204);
    });
  });
});
