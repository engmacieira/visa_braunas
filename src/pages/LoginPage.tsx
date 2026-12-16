/**
 * Tela de Autenticação do Servidor (LoginPage)
 * Formulário institucional com validação, tratamento de erros da API,
 * feedback de loading e preenchimento rápido de perfis para teste operacional.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Clock,
  Database,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Shield,
} from "lucide-react";
import { APP_CONFIG } from "../config/app.config";
import { useAuth } from "../contexts/AuthContext";
import authService from "../services/authService";
import systemService from "../services/systemService";

type DbConnectionState = "checking" | "waking" | "online";

const POLL_INTERVAL_SECONDS = 60;

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Estado de verificação e wake-up do banco de dados (Supabase)
  const [dbState, setDbState] = useState<DbConnectionState>("checking");
  const [dbStatusMessage, setDbStatusMessage] = useState(
    "Verificando conexão com o servidor de banco de dados..."
  );
  const [isManualChecking, setIsManualChecking] = useState(false);
  const [secondsUntilNextCheck, setSecondsUntilNextCheck] = useState(
    POLL_INTERVAL_SECONDS
  );
  const [attemptCount, setAttemptCount] = useState(0);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const isCheckingRef = useRef(false);

  const checkDatabaseAndWake = useCallback(async (triggerWakeOnFail = true) => {
    if (isCheckingRef.current) return;
    isCheckingRef.current = true;
    setIsManualChecking(true);

    try {
      const status = await systemService.checkDatabaseStatus();
      setLastCheckedAt(new Date().toLocaleTimeString("pt-BR"));

      if (status.database_connected) {
        setDbState("online");
        setDbStatusMessage("Banco de dados conectado.");
        return;
      }

      // Banco offline: dispara chamada para acordar o Supabase
      setDbState("waking");
      setAttemptCount((prev) => prev + 1);
      setSecondsUntilNextCheck(POLL_INTERVAL_SECONDS);

      if (triggerWakeOnFail) {
        setDbStatusMessage(
          "Banco de dados hibernando. Enviando sinal para acordar o Supabase..."
        );
        try {
          const wakeResult = await systemService.wakeDatabase();
          setLastCheckedAt(new Date().toLocaleTimeString("pt-BR"));
          if (wakeResult.database_connected) {
            setDbState("online");
            setDbStatusMessage("Banco de dados conectado.");
            return;
          }
          setDbStatusMessage(
            wakeResult.message ||
              "Aguardando o banco de dados acordar. Nova verificação automática em 1 minuto."
          );
        } catch {
          setDbStatusMessage(
            "Aguardando o banco de dados acordar. Nova verificação automática em 1 minuto."
          );
        }
      } else {
        setDbStatusMessage(
          status.message ||
            "Aguardando o banco de dados acordar. Nova verificação automática em 1 minuto."
        );
      }
    } catch {
      setLastCheckedAt(new Date().toLocaleTimeString("pt-BR"));
      setDbState("waking");
      setAttemptCount((prev) => prev + 1);
      setSecondsUntilNextCheck(POLL_INTERVAL_SECONDS);
      setDbStatusMessage(
        "Não foi possível conectar ao servidor. Aguardando o banco de dados acordar..."
      );
    } finally {
      isCheckingRef.current = false;
      setIsManualChecking(false);
    }
  }, []);

  // Checagem inicial antes de liberar a tela de login
  useEffect(() => {
    void checkDatabaseAndWake(true);
  }, [checkDatabaseAndWake]);

  // Rotina de checagem de minuto em minuto enquanto o banco estiver desligado
  useEffect(() => {
    if (dbState !== "waking") return;

    const countdownId = window.setInterval(() => {
      setSecondsUntilNextCheck((prev) => {
        if (prev <= 1) {
          void checkDatabaseAndWake(true);
          return POLL_INTERVAL_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      window.clearInterval(countdownId);
    };
  }, [dbState, checkDatabaseAndWake]);

  // Destino pós-login (respeitando redirecionamento de ProtectedRoute)
  const from =
    (location.state as { from?: { pathname: string } })?.from?.pathname || "/";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setErrorMessage("Por favor, informe seu e-mail institucional.");
      return;
    }
    if (!senha) {
      setErrorMessage("Por favor, digite sua senha de acesso.");
      return;
    }

    setIsSubmitting(true);
    try {
      await login({ email: cleanEmail, senha });
      navigate(from, { replace: true });
    } catch (err) {
      setErrorMessage(authService.getErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePreFill = (userEmail: string, userPass: string) => {
    setEmail(userEmail);
    setSenha(userPass);
    setErrorMessage(null);
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col justify-between p-4 sm:p-6 lg:p-8 antialiased">
      {/* Topo Institucional */}
      <div className="w-full max-w-md mx-auto text-center pt-6 sm:pt-10">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-teal-600 text-white shadow-lg mb-4">
          <Shield className="w-7 h-7" />
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
          {APP_CONFIG.nome}
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          {APP_CONFIG.secretaria} · {APP_CONFIG.municipio}/{APP_CONFIG.uf}
        </p>
      </div>

      {/* Cartão de Login / Status do Banco */}
      <div className="w-full max-w-md mx-auto my-8 bg-slate-800/80 backdrop-blur-md border border-slate-700/60 rounded-2xl p-6 sm:p-8 shadow-2xl">
        {dbState !== "online" ? (
          <div className="py-4 text-center space-y-5">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
              {dbState === "checking" || isManualChecking ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : (
                <Database className="w-7 h-7 animate-pulse" />
              )}
            </div>

            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-white">
                {dbState === "checking"
                  ? "Verificando servidor..."
                  : "Aguardando o banco de dados acordar"}
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                {dbStatusMessage}
              </p>
            </div>

            {dbState === "waking" && (
              <div className="bg-slate-900/70 border border-slate-700/60 rounded-xl p-4 space-y-2.5 text-xs text-slate-400">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-slate-300">
                    <Clock className="w-3.5 h-3.5 text-teal-400" />
                    Próxima verificação automática
                  </span>
                  <span className="font-mono font-semibold text-teal-300">
                    {secondsUntilNextCheck}s
                  </span>
                </div>

                {attemptCount > 0 && (
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Tentativas realizadas</span>
                    <span className="font-mono text-slate-300">
                      {attemptCount}
                    </span>
                  </div>
                )}

                {lastCheckedAt && (
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Última verificação</span>
                    <span className="font-mono text-slate-300">
                      {lastCheckedAt}
                    </span>
                  </div>
                )}
              </div>
            )}

            {dbState === "waking" && (
              <button
                type="button"
                onClick={() => void checkDatabaseAndWake(true)}
                disabled={isManualChecking}
                className="w-full py-2.5 px-4 bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold rounded-lg shadow-sm transition-all focus:outline-none focus:ring-2 focus:ring-teal-400 focus:ring-offset-2 focus:ring-offset-slate-800 disabled:opacity-60 flex items-center justify-center gap-2"
              >
                <RefreshCw
                  className={`w-4 h-4 ${isManualChecking ? "animate-spin" : ""}`}
                />
                <span>
                  {isManualChecking
                    ? "Verificando conexão..."
                    : "Verificar agora"}
                </span>
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="mb-6">
              <h2 className="text-lg font-semibold text-white">
                Acesso do Servidor
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Entre com suas credenciais funcionais para acessar os serviços de fiscalização.
              </p>
            </div>

        {errorMessage && (
          <div className="mb-5 p-3 rounded-lg bg-rose-950/60 border border-rose-800/60 text-rose-200 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="email"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              E-mail Institucional
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Mail className="w-4 h-4" />
              </div>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="servidor@braunas.mg.gov.br"
                required
                disabled={isSubmitting}
                className="w-full pl-9 pr-3 py-2 bg-slate-900/80 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all disabled:opacity-50"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="senha"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Senha
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Lock className="w-4 h-4" />
              </div>
              <input
                id="senha"
                type="password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                placeholder="••••••••••••"
                required
                disabled={isSubmitting}
                className="w-full pl-9 pr-3 py-2 bg-slate-900/80 border border-slate-700 rounded-lg text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition-all disabled:opacity-50"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full mt-2 py-2.5 px-4 bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold rounded-lg shadow-sm hover:shadow transition-all focus:outline-none focus:ring-2 focus:ring-teal-400 focus:ring-offset-2 focus:ring-offset-slate-800 disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {isSubmitting ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Autenticando...</span>
              </>
            ) : (
              <span>Entrar no Sistema</span>
            )}
          </button>
        </form>

        {/* Atalhos para Contas Seed de Demonstração */}
        <div className="mt-8 pt-5 border-t border-slate-700/60">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400 mb-2.5">
            <KeyRound className="w-3.5 h-3.5 text-teal-400" />
            <span>Acesso Rápido (Contas de Teste - {APP_CONFIG.municipio}):</span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <button
              type="button"
              onClick={() =>
                handlePreFill("admin@braunas.mg.gov.br", "AdminMaster@2026")
              }
              className="p-2 text-left bg-slate-900/60 hover:bg-slate-700/60 border border-slate-700/60 rounded-md transition-colors"
            >
              <div className="font-semibold text-purple-300">Admin Master</div>
              <div className="text-slate-400 text-[10px] truncate">
                admin@braunas.mg.gov.br
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                handlePreFill(
                  "coordenador.visa@braunas.mg.gov.br",
                  "CoordVisa@2026"
                )
              }
              className="p-2 text-left bg-slate-900/60 hover:bg-slate-700/60 border border-slate-700/60 rounded-md transition-colors"
            >
              <div className="font-semibold text-blue-300">Coordenador</div>
              <div className="text-slate-400 text-[10px] truncate">
                coordenador.visa@...
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                handlePreFill("fiscal1.visa@braunas.mg.gov.br", "Fiscal1@2026")
              }
              className="p-2 text-left bg-slate-900/60 hover:bg-slate-700/60 border border-slate-700/60 rounded-md transition-colors"
            >
              <div className="font-semibold text-teal-300">Fiscal Sanitário</div>
              <div className="text-slate-400 text-[10px] truncate">
                fiscal1.visa@...
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                handlePreFill(
                  "digitador.visa@braunas.mg.gov.br",
                  "Digitador@2026"
                )
              }
              className="p-2 text-left bg-slate-900/60 hover:bg-slate-700/60 border border-slate-700/60 rounded-md transition-colors"
            >
              <div className="font-semibold text-slate-300">Digitador</div>
              <div className="text-slate-400 text-[10px] truncate">
                digitador.visa@...
              </div>
            </button>
          </div>
        </div>
          </>
        )}
      </div>

      {/* Rodapé Oficial da Tela de Login */}
      <div className="w-full max-w-md mx-auto text-center pb-4 text-xs text-slate-500">
        <p>
          {APP_CONFIG.orgao} · Versão {APP_CONFIG.versao}
        </p>
        <p className="text-[11px] text-slate-600 mt-0.5">
          Acesso restrito a servidores autorizados da Vigilância Sanitária Municipal.
        </p>
      </div>
    </div>
  );
};

export default LoginPage;
