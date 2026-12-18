/**
 * Serviço de Integração Frontend VigiMinas
 * Substitui integralmente os métodos legados do Firestore por chamadas REST à API FastAPI
 */

import {
  AgendarInspecaoInputDTO,
  AlvaraSanitarioOutputDTO,
  AnalisarRequerimentoInputDTO,
  CadastrarEstabelecimentoInputDTO,
  CnaeDTO,
  ConcluirDenunciaInputDTO,
  ConcluirInspecaoInputDTO,
  DashboardMetasConsolidadoDTO,
  DenunciaOutputDTO,
  DenunciaPublicaOutputDTO,
  DespacharDenunciaInputDTO,
  EmitirAlvaraSanitarioInputDTO,
  EstabelecimentoOutputDTO,
  FilaTrabalhoDenunciaOutputDTO,
  IndicadorUniversalDetalheDTO,
  InspecaoOutputDTO,
  LoginInputDTO,
  PaginatedAlvarasOutputDTO,
  PaginatedDenunciasOutputDTO,
  PaginatedRequerimentosOutputDTO,
  PaginatedResult,
  PainelAlertasVencimentoDTO,
  RegistrarDenunciaInputDTO,
  RelatorioIndicador11DetalhadoDTO,
  RelatorioOficialExercicioDTO,
  RelatorioRiscoCoberturaDTO,
  RequerimentoOutputDTO,
  SubmeterRequerimentoInputDTO,
  TokenResponseDTO,
  UsuarioOutputDTO,
} from "../types/apiContracts";
import { apiClient } from "./apiClient";

export const vigiminasApi = {
  // ===========================================================================
  // 1. AUTENTICAÇÃO E SESSÃO
  // ===========================================================================
  async login(credenciais: LoginInputDTO): Promise<TokenResponseDTO> {
    const { data } = await apiClient.post<TokenResponseDTO>("/auth/login", credenciais);
    if (data.access_token) {
      apiClient.setToken(data.access_token);
      localStorage.setItem("vigiminas_user", JSON.stringify(data.usuario));
    }
    return data;
  },

  logout(): void {
    apiClient.clearToken();
  },

  async obterPerfilAtual(): Promise<UsuarioOutputDTO> {
    const { data } = await apiClient.get<UsuarioOutputDTO>("/auth/me");
    return data;
  },

  // ===========================================================================
  // 2. ESTABELECIMENTOS E CNAES
  // ===========================================================================
  async listarEstabelecimentos(params?: {
    skip?: number;
    limit?: number;
    termo?: string;
    nivel_risco?: string;
  }): Promise<PaginatedResult<EstabelecimentoOutputDTO>> {
    const { data } = await apiClient.get<PaginatedResult<EstabelecimentoOutputDTO>>(
      "/estabelecimentos",
      params ? { params } : undefined
    );
    return data;
  },

  async obterEstabelecimento(id: string): Promise<EstabelecimentoOutputDTO> {
    const { data } = await apiClient.get<EstabelecimentoOutputDTO>(`/estabelecimentos/${id}`);
    return data;
  },

  async cadastrarEstabelecimento(input: CadastrarEstabelecimentoInputDTO): Promise<EstabelecimentoOutputDTO> {
    const { data } = await apiClient.post<EstabelecimentoOutputDTO>("/estabelecimentos", input);
    return data;
  },

  async listarCnaes(params?: {
    skip?: number;
    limit?: number;
    termo?: string;
    grau_risco?: string;
  }): Promise<PaginatedResult<CnaeDTO>> {
    const { data } = await apiClient.get<PaginatedResult<CnaeDTO>>(
      "/cnaes",
      params ? { params } : undefined
    );
    return data;
  },

  // ===========================================================================
  // 3. FISCALIZAÇÃO E INSPEÇÕES SANITÁRIAS
  // ===========================================================================
  async listarInspecoes(params?: {
    skip?: number;
    limit?: number;
    estabelecimento_id?: string;
    status?: string;
    motivo?: string;
  }): Promise<PaginatedResult<InspecaoOutputDTO>> {
    const { data } = await apiClient.get<PaginatedResult<InspecaoOutputDTO>>(
      "/inspecoes",
      params ? { params } : undefined
    );
    return data;
  },

  async obterInspecao(id: string): Promise<InspecaoOutputDTO> {
    const { data } = await apiClient.get<InspecaoOutputDTO>(`/inspecoes/${id}`);
    return data;
  },

  async agendarInspecao(input: AgendarInspecaoInputDTO): Promise<InspecaoOutputDTO> {
    const { data } = await apiClient.post<InspecaoOutputDTO>("/inspecoes", input);
    return data;
  },

  async concluirInspecao(id: string, input: ConcluirInspecaoInputDTO): Promise<InspecaoOutputDTO> {
    const { data } = await apiClient.patch<InspecaoOutputDTO>(`/inspecoes/${id}/concluir`, input);
    return data;
  },

  // ===========================================================================
  // 4. LICENCIAMENTO SANITÁRIO E ALVARÁS
  // ===========================================================================
  async submeterRequerimento(input: SubmeterRequerimentoInputDTO): Promise<RequerimentoOutputDTO> {
    const { data } = await apiClient.post<RequerimentoOutputDTO>("/requerimentos", input);
    return data;
  },

  async listarRequerimentos(params?: {
    skip?: number;
    limit?: number;
    status?: string;
    estabelecimento_id?: string;
    apenas_fila?: boolean;
  }): Promise<PaginatedRequerimentosOutputDTO> {
    const { data } = await apiClient.get<PaginatedRequerimentosOutputDTO>(
      "/requerimentos",
      params ? { params } : undefined
    );
    return data;
  },

  async obterRequerimento(id: string): Promise<RequerimentoOutputDTO> {
    const { data } = await apiClient.get<RequerimentoOutputDTO>(`/requerimentos/${id}`);
    return data;
  },

  async analisarRequerimento(id: string, input: AnalisarRequerimentoInputDTO): Promise<RequerimentoOutputDTO> {
    const { data } = await apiClient.patch<RequerimentoOutputDTO>(`/requerimentos/${id}/analisar`, input);
    return data;
  },

  async emitirAlvara(input: EmitirAlvaraSanitarioInputDTO): Promise<AlvaraSanitarioOutputDTO> {
    const { data } = await apiClient.post<AlvaraSanitarioOutputDTO>("/alvaras/emitir", input);
    return data;
  },

  async listarAlvaras(params?: {
    skip?: number;
    limit?: number;
    estabelecimento_id?: string;
    exercicio?: number;
    status?: string;
  }): Promise<PaginatedAlvarasOutputDTO> {
    const { data } = await apiClient.get<PaginatedAlvarasOutputDTO>(
      "/alvaras",
      params ? { params } : undefined
    );
    return data;
  },

  async obterAlvara(id: string): Promise<AlvaraSanitarioOutputDTO> {
    const { data } = await apiClient.get<AlvaraSanitarioOutputDTO>(`/alvaras/${id}`);
    return data;
  },

  async validarAlvaraPublico(codigoAutenticidade: string): Promise<AlvaraSanitarioOutputDTO> {
    const { data } = await apiClient.get<AlvaraSanitarioOutputDTO>(`/alvaras/validar/${codigoAutenticidade}`);
    return data;
  },

  // ===========================================================================
  // 5. OUVIDORIA E DENÚNCIAS
  // ===========================================================================
  async registrarDenuncia(input: RegistrarDenunciaInputDTO): Promise<DenunciaOutputDTO> {
    const { data } = await apiClient.post<DenunciaOutputDTO>("/denuncias", input);
    return data;
  },

  async consultarDenunciaPublica(numeroProtocolo: string): Promise<DenunciaPublicaOutputDTO> {
    const { data } = await apiClient.get<DenunciaPublicaOutputDTO>(`/denuncias/consultar/${numeroProtocolo}`);
    return data;
  },

  async listarFilaTrabalhoDenuncias(params?: {
    skip?: number;
    limit?: number;
  }): Promise<FilaTrabalhoDenunciaOutputDTO[]> {
    const { data } = await apiClient.get<FilaTrabalhoDenunciaOutputDTO[]>(
      "/denuncias/fila-trabalho",
      params ? { params } : undefined
    );
    return data;
  },

  async listarDenuncias(params?: {
    skip?: number;
    limit?: number;
    status?: string;
    gravidade?: string;
    fiscal_id?: string;
  }): Promise<PaginatedDenunciasOutputDTO> {
    const { data } = await apiClient.get<PaginatedDenunciasOutputDTO>(
      "/denuncias",
      params ? { params } : undefined
    );
    return data;
  },

  async obterDenuncia(id: string): Promise<DenunciaOutputDTO> {
    const { data } = await apiClient.get<DenunciaOutputDTO>(`/denuncias/${id}`);
    return data;
  },

  async despacharDenuncia(id: string, input: DespacharDenunciaInputDTO): Promise<DenunciaOutputDTO> {
    const { data } = await apiClient.patch<DenunciaOutputDTO>(`/denuncias/${id}/despacho`, input);
    return data;
  },

  async concluirDenuncia(id: string, input: ConcluirDenunciaInputDTO): Promise<DenunciaOutputDTO> {
    const { data } = await apiClient.patch<DenunciaOutputDTO>(`/denuncias/${id}/concluir`, input);
    return data;
  },

  // ===========================================================================
  // 6. INDICADORES SANITÁRIOS E RELATÓRIOS OFICIAIS (CQRS)
  // ===========================================================================
  async obterDashboardIndicadores(ano?: number): Promise<DashboardMetasConsolidadoDTO> {
    const { data } = await apiClient.get<DashboardMetasConsolidadoDTO>("/indicadores/dashboard", {
      params: { ano },
    });
    return data;
  },

  async obterRelatorioIndicador11(ano?: number): Promise<RelatorioIndicador11DetalhadoDTO> {
    const { data } = await apiClient.get<RelatorioIndicador11DetalhadoDTO>("/indicadores/vapt-11", {
      params: { ano },
    });
    return data;
  },

  async obterCoberturaPorRisco(grauRisco: string, params?: {
    ano?: number;
    apenas_pendentes?: boolean;
  }): Promise<RelatorioRiscoCoberturaDTO> {
    const { data } = await apiClient.get<RelatorioRiscoCoberturaDTO>(
      `/indicadores/cobertura-risco/${grauRisco}`,
      params ? { params } : undefined
    );
    return data;
  },

  async obterPainelAlertas(limiteDias = 30): Promise<PainelAlertasVencimentoDTO> {
    const { data } = await apiClient.get<PainelAlertasVencimentoDTO>("/indicadores/alertas", {
      params: { limite_dias: limiteDias },
    });
    return data;
  },

  async gerarRelatorioOficial(ano?: number): Promise<RelatorioOficialExercicioDTO> {
    const { data } = await apiClient.get<RelatorioOficialExercicioDTO>("/indicadores/relatorio-oficial", {
      params: { ano },
    });
    return data;
  },

  async obterDetalhesIndicador(indicadorNumero: number, ano?: number): Promise<IndicadorUniversalDetalheDTO> {
    const { data } = await apiClient.get<IndicadorUniversalDetalheDTO>(`/indicadores/detalhes/${indicadorNumero}`, {
      params: { ano },
    });
    return data;
  },
};
