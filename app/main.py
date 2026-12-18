from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, AsyncIterator, Dict

from fastapi import FastAPI, status, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from slowapi.errors import RateLimitExceeded

from app.core.cache import close_cache, init_cache
from app.core.config import settings
from app.core.constants import (
    STATUS_DEGRADED,
    STATUS_HEALTHY,
    STATUS_OFFLINE,
    STATUS_ONLINE,
    STATUS_OPERACIONAL,
)
from app.core.latency_middleware import LatencyMonitoringMiddleware
from app.core.limiter import _rate_limit_exceeded_custom_handler, limiter
from app.core.security_middleware import SecurityHeadersMiddleware
from app.infrastructure.database import async_engine
from app.presentation.routers.auth_router import router as auth_router
from app.presentation.routers.cnaes_router import router as cnaes_router
from app.presentation.routers.estabelecimentos_router import (
    router as estabelecimentos_router,
)
from app.presentation.routers.indicadores_router import router as indicadores_router
from app.presentation.routers.inspecoes_router import router as inspecoes_router
from app.presentation.routers.licenciamento_router import router as licenciamento_router
from app.presentation.routers.ouvidoria_router import router as ouvidoria_router
from app.presentation.routers.system_router import router as system_router
from app.presentation.routers.usuarios_router import router as usuarios_router


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """
    Gerencia o ciclo de vida da aplicação FastAPI.
    Garante o encerramento seguro e liberação do pool de conexões assíncronas do banco.
    """
    # Startup: Inicialização do cache e recursos globais
    await init_cache()
    yield
    # Shutdown: Descarte e fechamento limpo das conexões ativas
    await close_cache()
    await async_engine.dispose()


app = FastAPI(
    title=settings.PROJECT_NAME,
    description=settings.APP_DESCRIPTION,
    version=settings.APP_VERSION,
    lifespan=lifespan,
    docs_url="/docs" if not settings.is_production else None,
    redoc_url="/redoc" if not settings.is_production else None,
)

# Configuração do Rate Limiter
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_custom_handler)

# Middleware de Telemetria e Latência (calcula tempo e injeta X-Response-Time)
app.add_middleware(LatencyMonitoringMiddleware)

# Middleware de Cabeçalhos Defensivos e HTTPS/HSTS
app.add_middleware(SecurityHeadersMiddleware)

# Configuração do Middleware de CORS
cors_origins = [str(origin) for origin in settings.BACKEND_CORS_ORIGINS] if settings.BACKEND_CORS_ORIGINS else ["http://localhost:3000", "http://localhost:5173"]
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https://.*\.run\.app|https://.*\.ngrok-free\.app|http://localhost:\d+",
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Registro de Rotas da API v1 via SSOT (settings.API_V1_STR)
app.include_router(system_router, prefix=settings.API_V1_STR)
app.include_router(auth_router, prefix=settings.API_V1_STR)
app.include_router(usuarios_router, prefix=settings.API_V1_STR)
app.include_router(estabelecimentos_router, prefix=settings.API_V1_STR)
app.include_router(cnaes_router, prefix=settings.API_V1_STR)
app.include_router(inspecoes_router, prefix=settings.API_V1_STR)
app.include_router(licenciamento_router, prefix=settings.API_V1_STR)
app.include_router(ouvidoria_router, prefix=settings.API_V1_STR)
app.include_router(indicadores_router, prefix=settings.API_V1_STR)


@app.get(
    "/",
    tags=["Metadados"],
    summary="Metadados do Sistema",
    response_model=Dict[str, Any],
    status_code=status.HTTP_200_OK,
)
async def root() -> Dict[str, Any]:
    """
    Retorna os metadados do sistema VigiMinas e informações do ambiente.
    """
    return {
        "sistema": settings.PROJECT_NAME,
        "versao": settings.APP_VERSION,
        "ambiente": settings.ENVIRONMENT,
        "status": STATUS_OPERACIONAL,
        "documentacao": "/docs" if not settings.is_production else "desabilitada em producao",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get(
    "/health",
    tags=["Monitoramento"],
    summary="Healthcheck da Aplicação e Conectividade",
    response_model=Dict[str, Any],
    status_code=status.HTTP_200_OK,
)
@app.get(
    settings.API_V1_STR + "/health",
    tags=["Monitoramento"],
    summary="Healthcheck da Aplicação e Conectividade (v1)",
    response_model=Dict[str, Any],
    status_code=status.HTTP_200_OK,
)
async def health_check() -> Dict[str, Any]:
    """
    Verifica a saúde operacional da aplicação e a conectividade com o PostgreSQL.
    """
    db_status = STATUS_OFFLINE
    try:
        async with async_engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
            db_status = STATUS_ONLINE
    except Exception as exc:
        db_status = f"indisponivel ({exc.__class__.__name__})"

    return {
        "status": STATUS_HEALTHY if db_status == STATUS_ONLINE else STATUS_DEGRADED,
        "database": db_status,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }

@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    origin = request.headers.get("origin", "http://localhost:3000")
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "detail": "Erro interno do servidor",
            "error_type": exc.__class__.__name__,
            "message": str(exc),
        },
        headers={
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Credentials": "true",
            "Access-Control-Allow-Methods": "*",
            "Access-Control-Allow-Headers": "*",
        },
    )
