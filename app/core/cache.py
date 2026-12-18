"""
Camada de Cache Assíncrona (Cache-Aside) com suporte a Redis na nuvem (Upstash TLS / rediss://).

Características:
- Serialização exclusiva em JSON (sem pickle).
- Timeouts curtos de conexão e leitura/escrita para não bloquear requisições.
- Degradação graciosa (fallback seguro): se CACHE_ENABLED=False, REDIS_URL vazia
  ou ocorrer qualquer erro/timeout no Redis, registra warning e retorna status BYPASS
  sem lançar exceção 500.
- Invalidação por prefixo usando SCAN (nunca KEYS).
"""

import json
import logging
from typing import Any, Literal, Tuple
from urllib.parse import urlsplit, urlunsplit

import redis.asyncio as redis_async
from redis.exceptions import RedisError

from app.core.config import settings

logger = logging.getLogger("vigiminas.cache")

CacheStatus = Literal["HIT", "MISS", "BYPASS"]

# Prefixos padronizados de chaves
CACHE_PREFIX_CNAES = "visa:cnaes:"
CACHE_PREFIX_INDICADORES = "visa:indicadores:"
CACHE_PREFIX_CONFIGURACAO = "visa:configuracao:"

# TTLs padrão (em segundos)
CACHE_TTL_CNAES_SECONDS = 3600  # 1 hora
CACHE_TTL_INDICADORES_SECONDS = 120  # 2 minutos
CACHE_TTL_CONFIGURACAO_SECONDS = 3600  # 1 hora

# Timeouts curtos para resiliência contra oscilações de rede
DEFAULT_SOCKET_CONNECT_TIMEOUT = 2.0
DEFAULT_SOCKET_TIMEOUT = 2.0


def _mask_redis_url(url: str) -> str:
    """Mascara credenciais na URL do Redis antes de registrar em logs."""
    try:
        parts = urlsplit(url)
        if parts.password or parts.username:
            host_port = parts.hostname or ""
            if parts.port:
                host_port = f"{host_port}:{parts.port}"
            masked_netloc = f"***@{host_port}"
            return urlunsplit((parts.scheme, masked_netloc, parts.path, parts.query, parts.fragment))
        return url
    except Exception:
        return "<redis-url-masked>"


class RedisCache:
    """
    Cliente de cache assíncrono baseado em redis.asyncio.Redis com padrão Cache-Aside
    e fallback silencioso para indisponibilidade.
    """

    def __init__(
        self,
        socket_connect_timeout: float = DEFAULT_SOCKET_CONNECT_TIMEOUT,
        socket_timeout: float = DEFAULT_SOCKET_TIMEOUT,
    ) -> None:
        self._client: redis_async.Redis | None = None
        self._client_url: str | None = None
        self._socket_connect_timeout = socket_connect_timeout
        self._socket_timeout = socket_timeout

    @property
    def is_enabled(self) -> bool:
        """Indica se o cache está habilitado e possui REDIS_URL configurada."""
        return bool(settings.CACHE_ENABLED and settings.REDIS_URL and settings.REDIS_URL.strip())

    def set_client(self, client: Any | None) -> None:
        """Permite injetar um cliente customizado/mockado (útil em testes)."""
        self._client = client
        self._client_url = settings.REDIS_URL if client is not None else None

    def _get_client(self) -> redis_async.Redis | None:
        """Obtém ou cria lazily o cliente redis.asyncio.Redis."""
        if not self.is_enabled:
            return None

        url = (settings.REDIS_URL or "").strip()
        if self._client is not None and (self._client_url == url or self._client_url is None):
            return self._client

        self._client = redis_async.from_url(
            url,
            encoding="utf-8",
            decode_responses=True,
            socket_connect_timeout=self._socket_connect_timeout,
            socket_timeout=self._socket_timeout,
            retry_on_timeout=False,
        )
        self._client_url = url
        return self._client

    async def init(self) -> bool:
        """
        Inicializa o cliente Redis no startup da aplicação e valida conectividade via PING.
        Nunca lança exceção em caso de falha (degradação graciosa).
        """
        if not self.is_enabled:
            logger.info(
                "Cache Redis desabilitado (CACHE_ENABLED=%s, REDIS_URL configurada=%s). Modo BYPASS ativo.",
                settings.CACHE_ENABLED,
                bool(settings.REDIS_URL and settings.REDIS_URL.strip()),
            )
            return False

        try:
            client = self._get_client()
            if client is None:
                return False
            await client.ping()
            logger.info(
                "Cache Redis inicializado com sucesso: %s",
                _mask_redis_url(settings.REDIS_URL or ""),
            )
            return True
        except Exception as exc:
            logger.warning(
                "Falha ao conectar ao Redis (%s) no startup (%s: %s). Requisições seguirão em modo BYPASS.",
                _mask_redis_url(settings.REDIS_URL or ""),
                exc.__class__.__name__,
                exc,
            )
            return False

    async def close(self) -> None:
        """Fecha o pool de conexões do cliente Redis de forma limpa."""
        if self._client is not None:
            try:
                close_fn = getattr(self._client, "aclose", None) or getattr(self._client, "close", None)
                if close_fn is not None:
                    result = close_fn()
                    if hasattr(result, "__await__"):
                        await result
            except Exception as exc:
                logger.warning("Erro ao encerrar cliente Redis (%s: %s).", exc.__class__.__name__, exc)
            finally:
                self._client = None
                self._client_url = None

    async def get_with_status(self, key: str) -> Tuple[Any | None, CacheStatus]:
        """
        Busca uma chave no Redis e retorna (valor_desserializado, status).
        Status possíveis:
        - 'HIT': valor encontrado e desserializado com sucesso.
        - 'MISS': Redis acessível, mas chave não encontrada (ou JSON inválido).
        - 'BYPASS': cache desabilitado, sem REDIS_URL ou erro de conexão/timeout no Redis.
        """
        if not self.is_enabled:
            return None, "BYPASS"

        try:
            client = self._get_client()
            if client is None:
                return None, "BYPASS"
            raw = await client.get(key)
        except (RedisError, TimeoutError, OSError, Exception) as exc:
            logger.warning(
                "Erro ao ler chave '%s' no Redis (%s: %s). Seguindo com fallback (BYPASS).",
                key,
                exc.__class__.__name__,
                exc,
            )
            return None, "BYPASS"

        if raw is None:
            return None, "MISS"

        try:
            if isinstance(raw, bytes):
                raw = raw.decode("utf-8")
            return json.loads(raw), "HIT"
        except (TypeError, ValueError, json.JSONDecodeError) as exc:
            logger.warning(
                "Falha ao desserializar JSON da chave '%s' no Redis (%s: %s). Tratando como MISS.",
                key,
                exc.__class__.__name__,
                exc,
            )
            return None, "MISS"

    async def get(self, key: str) -> Any | None:
        """Obtém e desserializa um valor JSON do Redis. Retorna None em MISS ou BYPASS."""
        value, _ = await self.get_with_status(key)
        return value

    async def set(self, key: str, value: Any, ttl_seconds: int) -> bool:
        """
        Serializa o valor em JSON e grava no Redis com TTL (em segundos).
        Retorna True se gravado com sucesso, False em caso de desabilitado ou erro.
        """
        if not self.is_enabled:
            return False

        try:
            payload = json.dumps(value, default=str, ensure_ascii=False)
        except (TypeError, ValueError) as exc:
            logger.warning(
                "Falha ao serializar JSON para a chave '%s' (%s: %s).",
                key,
                exc.__class__.__name__,
                exc,
            )
            return False

        try:
            client = self._get_client()
            if client is None:
                return False
            await client.set(key, payload, ex=ttl_seconds)
            return True
        except (RedisError, TimeoutError, OSError, Exception) as exc:
            logger.warning(
                "Erro ao gravar chave '%s' no Redis (%s: %s). Seguindo sem cache.",
                key,
                exc.__class__.__name__,
                exc,
            )
            return False

    async def delete(self, key: str) -> bool:
        """Remove uma chave específica no Redis. Retorna True se a operação foi executada."""
        if not self.is_enabled:
            return False

        try:
            client = self._get_client()
            if client is None:
                return False
            await client.delete(key)
            return True
        except (RedisError, TimeoutError, OSError, Exception) as exc:
            logger.warning(
                "Erro ao deletar chave '%s' no Redis (%s: %s).",
                key,
                exc.__class__.__name__,
                exc,
            )
            return False

    async def invalidate_prefix(self, prefix: str) -> int:
        """
        Invalida todas as chaves que começam com `prefix` usando SCAN (não-bloqueante).
        Nunca utiliza o comando KEYS.
        Retorna a quantidade de chaves removidas (ou 0 em caso de desabilitado/erro).
        """
        if not self.is_enabled:
            return 0

        pattern = prefix if prefix.endswith("*") else f"{prefix}*"
        deleted_total = 0

        try:
            client = self._get_client()
            if client is None:
                return 0

            cursor: Any = 0
            while True:
                cursor, keys = await client.scan(cursor=cursor, match=pattern, count=100)
                if keys:
                    removed = await client.delete(*keys)
                    deleted_total += int(removed) if isinstance(removed, int) else len(keys)
                if not cursor or cursor in (0, "0", b"0"):
                    break
            return deleted_total
        except (RedisError, TimeoutError, OSError, Exception) as exc:
            logger.warning(
                "Erro ao invalidar prefixo '%s' no Redis via SCAN (%s: %s).",
                prefix,
                exc.__class__.__name__,
                exc,
            )
            return deleted_total


# Instância singleton da camada de cache
cache_service = RedisCache()


# Interface funcional de conveniência no módulo
async def init_cache() -> bool:
    """Inicializa a camada de cache Redis no startup da aplicação."""
    return await cache_service.init()


async def close_cache() -> None:
    """Encerra a conexão com o Redis no shutdown da aplicação."""
    await cache_service.close()


async def get(key: str) -> Any | None:
    """Obtém valor JSON do cache por chave."""
    return await cache_service.get(key)


async def get_with_status(key: str) -> Tuple[Any | None, CacheStatus]:
    """Obtém valor JSON do cache e o status (HIT, MISS ou BYPASS)."""
    return await cache_service.get_with_status(key)


async def set(key: str, value: Any, ttl_seconds: int) -> bool:
    """Grava valor JSON no cache com TTL em segundos."""
    return await cache_service.set(key, value, ttl_seconds)


async def delete(key: str) -> bool:
    """Remove uma chave específica do cache."""
    return await cache_service.delete(key)


async def invalidate_prefix(prefix: str) -> int:
    """Invalida todas as chaves com o prefixo informado usando SCAN."""
    return await cache_service.invalidate_prefix(prefix)


async def clear_cache_key(key: str) -> bool:
    """Alias retrocompatível para remoção de chave explícita."""
    return await cache_service.delete(key)


async def clear_cache_all() -> int:
    """Limpa todas as chaves do namespace 'visa:' via SCAN."""
    return await cache_service.invalidate_prefix("visa:")
