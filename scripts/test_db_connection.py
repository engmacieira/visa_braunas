"""Script para testar a conexão com o banco de dados configurado no arquivo .env."""

import asyncio
import os
import sys
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.ext.asyncio import create_async_engine


def mask_url(url: str) -> str:
    """Mascara a senha na URL de conexão para exibição segura nos logs."""
    parsed = urlparse(url)
    if parsed.password:
        netloc = f"{parsed.username}:***@{parsed.hostname}"
        if parsed.port:
            netloc += f":{parsed.port}"
        return parsed._replace(netloc=netloc).geturl()
    return url


def test_sync_connection(url: str) -> bool:
    """Testa a conexão síncrona com o banco de dados."""
    print(f"[SYNC] Testando conexão: {mask_url(url)}")
    engine = create_engine(url, pool_pre_ping=True)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
            version = conn.execute(text("SELECT version()")).scalar()
        print(f"[SYNC] Conexão bem-sucedida! PostgreSQL: {version}")
        return True
    except Exception as exc:
        print(f"[SYNC] Falha na conexão: {exc}", file=sys.stderr)
        return False
    finally:
        engine.dispose()


async def test_async_connection(url: str) -> bool:
    """Testa a conexão assíncrona com o banco de dados."""
    print(f"[ASYNC] Testando conexão: {mask_url(url)}")
    engine = create_async_engine(url, pool_pre_ping=True)
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
            result = await conn.execute(text("SELECT version()"))
            version = result.scalar()
        print(f"[ASYNC] Conexão bem-sucedida! PostgreSQL: {version}")
        return True
    except Exception as exc:
        print(f"[ASYNC] Falha na conexão: {exc}", file=sys.stderr)
        return False
    finally:
        await engine.dispose()


def main() -> int:
    root_dir = Path(__file__).resolve().parent.parent
    env_path = root_dir / ".env"

    if not env_path.exists():
        print(f"Arquivo .env não encontrado em: {env_path}", file=sys.stderr)
        return 1

    load_dotenv(env_path)

    database_url = os.getenv("DATABASE_URL")
    database_url_sync = os.getenv("DATABASE_URL_SYNC")

    if not database_url and not database_url_sync:
        print(
            "Nenhuma variável DATABASE_URL ou DATABASE_URL_SYNC encontrada no .env.",
            file=sys.stderr,
        )
        return 1

    all_ok = True

    if database_url:
        if database_url.startswith("postgresql+asyncpg://"):
            all_ok &= asyncio.run(test_async_connection(database_url))
        else:
            all_ok &= test_sync_connection(database_url)

    if database_url_sync:
        all_ok &= test_sync_connection(database_url_sync)

    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
