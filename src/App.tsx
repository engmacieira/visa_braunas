/**
 * Ponto de Entrada da Aplicação VigiMinas (App.tsx)
 * Provedores centrais:
 * 1. TanStack Query (QueryClientProvider v5) com cache inteligente
 * 2. Provedor de Autenticação JWT e RBAC (AuthProvider)
 * 3. Roteamento Declarativo Seguro (BrowserRouter, Routes, ProtectedRoute, AppLayout)
 */

import React, { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { ErrorBoundary, GlobalLoadingIndicator } from "./components/common";
import { APP_CONFIG } from "./config/app.config";
import { ROUTES } from "./config/routes.config";
import { AuthProvider } from "./contexts/AuthContext";
import { AppLayout } from "./layouts/AppLayout";

const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const EstabelecimentosListPage = lazy(() =>
  import("./pages/estabelecimentos/EstabelecimentosListPage").then((m) => ({
    default: m.EstabelecimentosListPage,
  }))
);
const EstabelecimentoDetailPage = lazy(() =>
  import("./pages/estabelecimentos/EstabelecimentoDetailPage").then((m) => ({
    default: m.EstabelecimentoDetailPage,
  }))
);
const EstabelecimentoFormPage = lazy(() =>
  import("./pages/estabelecimentos/EstabelecimentoFormPage").then((m) => ({
    default: m.EstabelecimentoFormPage,
  }))
);
const InspecoesListPage = lazy(() =>
  import("./pages/fiscalizacao/InspecoesListPage").then((m) => ({
    default: m.InspecoesListPage,
  }))
);
const LaudoInspecaoFormPage = lazy(() =>
  import("./pages/fiscalizacao/LaudoInspecaoFormPage").then((m) => ({
    default: m.LaudoInspecaoFormPage,
  }))
);
const PainelPrazosPage = lazy(() =>
  import("./pages/fiscalizacao/PainelPrazosPage").then((m) => ({
    default: m.PainelPrazosPage,
  }))
);
const DashboardIndicadoresPage = lazy(() =>
  import("./pages/indicadores/DashboardIndicadoresPage").then((m) => ({
    default: m.DashboardIndicadoresPage,
  }))
);
const RelatorioSusPage = lazy(() =>
  import("./pages/indicadores/RelatorioSusPage").then((m) => ({
    default: m.RelatorioSusPage,
  }))
);
const LicenciamentoPage = lazy(() =>
  import("./pages/LicenciamentoPage").then((m) => ({
    default: m.LicenciamentoPage,
  }))
);
const RequerimentoDetailPage = lazy(() =>
  import("./pages/licenciamento/RequerimentoDetailPage").then((m) => ({
    default: m.RequerimentoDetailPage,
  }))
);
const AlvaraViewPage = lazy(() =>
  import("./pages/licenciamento/AlvaraViewPage").then((m) => ({
    default: m.AlvaraViewPage,
  }))
);
const ValidarAlvaraPublicPage = lazy(() =>
  import("./pages/public/ValidarAlvaraPublicPage").then((m) => ({
    default: m.ValidarAlvaraPublicPage,
  }))
);
const DenunciaPublicaPage = lazy(() =>
  import("./pages/public/DenunciaPublicaPage").then((m) => ({
    default: m.DenunciaPublicaPage,
  }))
);
const LoginPage = lazy(() =>
  import("./pages/LoginPage").then((m) => ({ default: m.LoginPage }))
);
const DenunciasListPage = lazy(() =>
  import("./pages/ouvidoria/DenunciasListPage").then((m) => ({
    default: m.DenunciasListPage,
  }))
);
const DenunciaDetailPage = lazy(() =>
  import("./pages/ouvidoria/DenunciaDetailPage").then((m) => ({
    default: m.DenunciaDetailPage,
  }))
);
const RegistrarDenunciaInternaPage = lazy(() =>
  import("./pages/ouvidoria/RegistrarDenunciaInternaPage").then((m) => ({
    default: m.RegistrarDenunciaInternaPage,
  }))
);
const UsuariosPage = lazy(() =>
  import("./pages/UsuariosPage").then((m) => ({ default: m.UsuariosPage }))
);

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-slate-500"
    >
      <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
      <span>Carregando página...</span>
    </div>
  );
}

// Instância do QueryClient com configurações sensatas da Single Source of Truth
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: APP_CONFIG.queryClient.defaultStaleTime,
      gcTime: APP_CONFIG.queryClient.defaultGcTime,
      refetchOnWindowFocus: APP_CONFIG.queryClient.refetchOnWindowFocus,
      retry: 1,
    },
  },
});

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrowserRouter>
            {/* Indicador Global de Carregamento HTTP (Axios / TanStack Query) */}
            <GlobalLoadingIndicator />

            <Suspense fallback={<RouteLoadingFallback />}>
              <Routes>
              {/* Rota Pública de Autenticação */}
              <Route path={ROUTES.AUTH.LOGIN} element={<LoginPage />} />

              {/* Rota Pública de Validação de Autenticidade do Alvará (QR Code) */}
              <Route path={ROUTES.PUBLIC.VALIDAR_ALVARA_PATH} element={<ValidarAlvaraPublicPage />} />
              <Route path={ROUTES.PUBLIC.VALIDAR_ALVARA_BASE_PATH} element={<ValidarAlvaraPublicPage />} />

              {/* Rota Pública do Canal Cidadão (Registro e Consulta de Denúncias Sanitárias) */}
              <Route path={ROUTES.PUBLIC.DENUNCIA_CIDADA_PATH} element={<DenunciaPublicaPage />} />

              {/* Rotas Protegidas sob o Shell Operacional (AppLayout) */}
              <Route
                element={
                  <ProtectedRoute>
                    <AppLayout />
                  </ProtectedRoute>
                }
              >
                <Route index element={<DashboardPage />} />
                <Route path={ROUTES.DASHBOARD_ALIAS.replace(/^\//, "")} element={<DashboardPage />} />
                <Route
                  path={ROUTES.ESTABELECIMENTOS.LIST_PATH}
                  element={<EstabelecimentosListPage />}
                />
                <Route
                  path={ROUTES.ESTABELECIMENTOS.NOVO_PATH}
                  element={<EstabelecimentoFormPage />}
                />
                <Route
                  path={ROUTES.ESTABELECIMENTOS.DETALHE_PATH}
                  element={<EstabelecimentoDetailPage />}
                />
                <Route
                  path={ROUTES.ESTABELECIMENTOS.EDITAR_PATH}
                  element={<EstabelecimentoFormPage />}
                />
                <Route
                  path={ROUTES.INSPECOES.LIST_PATH}
                  element={
                    <ProtectedRoute
                      allowedRoles={[
                        "admin_master",
                        "coordenador",
                        "fiscal_tecnico",
                      ]}
                    >
                      <InspecoesListPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path={ROUTES.INSPECOES.LAUDO_PATH}
                  element={
                    <ProtectedRoute
                      allowedRoles={[
                        "admin_master",
                        "coordenador",
                        "fiscal_tecnico",
                      ]}
                    >
                      <LaudoInspecaoFormPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path={ROUTES.INSPECOES.PRAZOS_PATH}
                  element={
                    <ProtectedRoute
                      allowedRoles={[
                        "admin_master",
                        "coordenador",
                        "fiscal_tecnico",
                      ]}
                    >
                      <PainelPrazosPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path={ROUTES.LICENCIAMENTO.LIST_PATH}
                  element={<LicenciamentoPage />}
                />
                <Route
                  path={ROUTES.LICENCIAMENTO.REQUERIMENTOS_PATH}
                  element={<LicenciamentoPage />}
                />
                <Route
                  path={ROUTES.LICENCIAMENTO.REQUERIMENTO_DETALHE_PATH}
                  element={<RequerimentoDetailPage />}
                />
                <Route
                  path={ROUTES.LICENCIAMENTO.ALVARA_PATH}
                  element={<AlvaraViewPage />}
                />
                <Route path={ROUTES.OUVIDORIA.LIST_PATH} element={<DenunciasListPage />} />
                <Route
                  path={ROUTES.OUVIDORIA.NOVA_PATH}
                  element={<RegistrarDenunciaInternaPage />}
                />
                <Route
                  path={ROUTES.OUVIDORIA.DETALHE_PATH}
                  element={<DenunciaDetailPage />}
                />
                <Route
                  path={ROUTES.INDICADORES.DASHBOARD_PATH}
                  element={
                    <ProtectedRoute
                      allowedRoles={[
                        "admin_master",
                        "coordenador",
                        "fiscal_tecnico",
                      ]}
                    >
                      <DashboardIndicadoresPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path={ROUTES.RELATORIOS.SUS_PATH}
                  element={
                    <ProtectedRoute
                      allowedRoles={["admin_master", "coordenador"]}
                    >
                      <RelatorioSusPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path={ROUTES.RELATORIOS.SUS_ANO_PATH}
                  element={
                    <ProtectedRoute
                      allowedRoles={["admin_master", "coordenador"]}
                    >
                      <RelatorioSusPage />
                    </ProtectedRoute>
                  }
                />

                <Route
                  path={ROUTES.USUARIOS.LIST_PATH}
                  element={
                    <ProtectedRoute
                      allowedRoles={["admin_master", "coordenador"]}
                    >
                      <UsuariosPage />
                    </ProtectedRoute>
                  }
                />
              </Route>

              {/* Rota de Fallback para redirecionar caminhos não reconhecidos */}
              <Route path="*" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
