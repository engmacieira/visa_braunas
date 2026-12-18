"""
Router FastAPI: Metadados Operacionais, Telemetria e Informações do Sistema.
Sprint QA-08 - Fonte Única de Verdade (SSOT).
"""
import asyncio
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, ConfigDict
from fastapi import APIRouter, status
from sqlalchemy import text

from app.core.config import settings
from app.core.constants import STATUS_OPERACIONAL
from app.infrastructure.database import async_engine

router = APIRouter(prefix="/system", tags=["Metadados e Telemetria do Sistema"])

DB_CHECK_TIMEOUT_SECONDS = 8.0


class SystemInfoResponseDTO(BaseModel):
    """Contrato tipado de metadados dinâmicos para consumo do frontend e monitoramento."""
    sistema: str
    versao: str
    ambiente: str
    municipio: str
    uf: str
    status: str
    database_connected: bool
    timestamp: datetime

    model_config = ConfigDict(extra="ignore")


class DatabaseStatusResponseDTO(BaseModel):
    """Status da conexão com o banco de dados Supabase/PostgreSQL."""
    database_connected: bool
    status: str
    message: str
    wake_triggered: bool = False
    timestamp: datetime

    model_config = ConfigDict(extra="ignore")


def _extract_supabase_project_ref() -> Optional[str]:
    """Obtém o project ref do Supabase a partir de SUPABASE_PROJECT_REF ou SUPABASE_URL."""
    if settings.SUPABASE_PROJECT_REF:
        return settings.SUPABASE_PROJECT_REF.strip()
    if settings.SUPABASE_URL:
        parsed = urlparse(settings.SUPABASE_URL.strip())
        host = parsed.hostname or ""
        if host.endswith(".supabase.co"):
            return host.split(".")[0]
    return None


async def _check_db_connection() -> bool:
    """Testa a conexão com o banco de dados executando SELECT 1 com timeout."""
    async def _ping() -> bool:
        async with async_engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
            return True

    try:
        return await asyncio.wait_for(_ping(), timeout=DB_CHECK_TIMEOUT_SECONDS)
    except Exception:
        return False


async def _trigger_supabase_wake() -> bool:
    """
    Dispara chamadas para acordar o banco de dados no Supabase:
    1. Se SUPABASE_ACCESS_TOKEN estiver configurado, chama a Management API (/restore).
    2. Se SUPABASE_URL estiver configurada, envia um ping HTTP para o gateway REST do Supabase.
    """
    triggered = False
    project_ref = _extract_supabase_project_ref()

    async with httpx.AsyncClient(timeout=10.0) as client:
        if settings.SUPABASE_ACCESS_TOKEN and project_ref:
            try:
                resp = await client.post(
                    f"https://api.supabase.com/v1/projects/{project_ref}/restore",
                    headers={
                        "Authorization": f"Bearer {settings.SUPABASE_ACCESS_TOKEN}",
                        "Content-Type": "application/json",
                    },
                )
                if resp.status_code < 500:
                    triggered = True
            except Exception:
                pass

        if settings.SUPABASE_URL:
            try:
                headers = {}
                if settings.SUPABASE_KEY:
                    headers["apikey"] = settings.SUPABASE_KEY
                await client.get(
                    f"{settings.SUPABASE_URL.rstrip('/')}/rest/v1/",
                    headers=headers,
                )
                triggered = True
            except Exception:
                pass

    return triggered


@router.get(
    "/info",
    response_model=SystemInfoResponseDTO,
    status_code=status.HTTP_200_OK,
    summary="Metadados Operacionais e Versão Ativa do Sistema",
    description="Retorna metadados em tempo de execução da API, ambiente, município e conectividade com serviços essenciais.",
)
async def get_system_info() -> SystemInfoResponseDTO:
    database_connected = await _check_db_connection()

    return SystemInfoResponseDTO(
        sistema=settings.PROJECT_NAME,
        versao=settings.APP_VERSION,
        ambiente=settings.ENVIRONMENT,
        municipio=settings.MUNICIPIO_PADRAO,
        uf=settings.UF_PADRAO,
        status=STATUS_OPERACIONAL,
        database_connected=database_connected,
        timestamp=datetime.now(timezone.utc),
    )


@router.get(
    "/db-status",
    response_model=DatabaseStatusResponseDTO,
    status_code=status.HTTP_200_OK,
    summary="Verifica o status de conexão com o banco de dados",
    description="Executa uma checagem rápida (SELECT 1) no banco de dados para liberar o acesso à tela de login.",
)
async def get_database_status() -> DatabaseStatusResponseDTO:
    connected = await _check_db_connection()
    return DatabaseStatusResponseDTO(
        database_connected=connected,
        status="online" if connected else "offline",
        message=(
            "Conexão com o banco de dados estabelecida."
            if connected
            else "Banco de dados indisponível ou hibernando."
        ),
        wake_triggered=False,
        timestamp=datetime.now(timezone.utc),
    )


@router.post(
    "/db-wake",
    response_model=DatabaseStatusResponseDTO,
    status_code=status.HTTP_200_OK,
    summary="Solicita o despertar (wake-up) do banco de dados Supabase",
    description="Tenta acordar o projeto Supabase (via Management API e/ou ping HTTP) e verifica se o banco já está respondendo.",
)
async def wake_database() -> DatabaseStatusResponseDTO:
    wake_triggered = await _trigger_supabase_wake()
    connected = await _check_db_connection()

    return DatabaseStatusResponseDTO(
        database_connected=connected,
        status="online" if connected else "waking",
        message=(
            "Banco de dados acordado e pronto para uso."
            if connected
            else "Solicitação de inicialização enviada. Aguardando o banco de dados acordar."
        ),
        wake_triggered=wake_triggered,
        timestamp=datetime.now(timezone.utc),
    )
