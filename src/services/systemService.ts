/**
 * Serviço de verificação de status e wake-up do banco de dados (Supabase).
 * Utilizado pela tela de Login antes de liberar o formulário de autenticação.
 */

import { publicApiClient } from "./apiClient";

export interface DatabaseStatusResponse {
  database_connected: boolean;
  status: "online" | "offline" | "waking" | string;
  message: string;
  wake_triggered: boolean;
  timestamp: string;
}

export const systemService = {
  /**
   * Verifica se o banco de dados está respondendo (SELECT 1).
   */
  async checkDatabaseStatus(): Promise<DatabaseStatusResponse> {
    const response = await publicApiClient.get<DatabaseStatusResponse>(
      "/system/db-status",
      { timeout: 12000 }
    );
    return response.data;
  },

  /**
   * Dispara a rotina de wake-up do Supabase e revalida a conexão.
   */
  async wakeDatabase(): Promise<DatabaseStatusResponse> {
    const response = await publicApiClient.post<DatabaseStatusResponse>(
      "/system/db-wake",
      {},
      { timeout: 15000 }
    );
    return response.data;
  },
};

export default systemService;
