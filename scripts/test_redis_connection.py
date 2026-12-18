"""Script rápido para validar a conexão com o Upstash Redis (TLS / rediss://).

Salve este arquivo em `scripts/test_redis_connection.py` na raiz do projeto
e execute com:
    uv run python scripts/test_redis_connection.py
(ou `python scripts/test_redis_connection.py` com a .venv ativada)
"""

import json
import os
import sys
import time
from urllib.parse import urlparse

try:
    from dotenv import load_dotenv
except ImportError:
    load_dotenv = None

try:
    import redis
except ImportError:
    print("Erro: biblioteca 'redis' não instalada.")
    print("Instale com: uv pip install redis")
    sys.exit(1)


def carregar_env() -> None:
    if load_dotenv is not None:
        load_dotenv()


def mascarar_url(url: str) -> str:
    parsed = urlparse(url)
    host = parsed.hostname or "?"
    port = parsed.port or 6379
    scheme = parsed.scheme or "redis"
    user = parsed.username or "default"
    return f"{scheme}://{user}:***@{host}:{port}"


def main() -> int:
    carregar_env()

    redis_url = os.getenv("REDIS_URL", "").strip()
    if not redis_url:
        print("Erro: variável REDIS_URL não encontrada no ambiente ou no .env.")
        print("Exemplo esperado no .env:")
        print("REDIS_URL=rediss://default:SUA_SENHA@vast-osprey-133098.upstash.io:6379")
        return 1

    if redis_url.startswith("redis://") and "upstash.io" in redis_url:
        print("Aviso: sua URL do Upstash está com 'redis://'.")
        print("Para conexão TLS no Python, troque para 'rediss://' (com dois 's').")

    print(f"Conectando em: {mascarar_url(redis_url)}")

    client = redis.from_url(
        redis_url,
        decode_responses=True,
        socket_connect_timeout=5,
        socket_timeout=5,
    )

    test_key = "visa:test:connection"
    payload = {
        "sistema": "visa_braunas",
        "status": "ok",
        "timestamp": int(time.time()),
    }

    try:
        t0 = time.perf_counter()
        pong = client.ping()
        latencia_ping = (time.perf_counter() - t0) * 1000
        print(f"[OK] PING -> {pong} ({latencia_ping:.1f} ms)")

        t1 = time.perf_counter()
        client.set(test_key, json.dumps(payload), ex=30)
        latencia_set = (time.perf_counter() - t1) * 1000
        print(f"[OK] SET {test_key} (TTL 30s) ({latencia_set:.1f} ms)")

        t2 = time.perf_counter()
        raw_value = client.get(test_key)
        latencia_get = (time.perf_counter() - t2) * 1000
        recovered = json.loads(raw_value) if raw_value else None
        ttl = client.ttl(test_key)
        print(f"[OK] GET {test_key} -> {recovered} | TTL restante: {ttl}s ({latencia_get:.1f} ms)")

        client.delete(test_key)
        print(f"[OK] DELETE {test_key} (limpeza concluída)")

        print("\nConexão com o Upstash Redis validada com sucesso!")
        return 0

    except redis.exceptions.AuthenticationError:
        print("[ERRO] Falha de autenticação. Confira a senha na REDIS_URL do .env.")
        return 2
    except redis.exceptions.ConnectionError as exc:
        print(f"[ERRO] Não foi possível conectar ao Redis: {exc}")
        print("Dica: confirme se a URL começa com 'rediss://' e se a rede não bloqueia a porta 6379.")
        return 3
    except redis.exceptions.TimeoutError:
        print("[ERRO] Timeout ao conectar no Upstash Redis.")
        return 4
    except Exception as exc:
        print(f"[ERRO] Falha inesperada: {type(exc).__name__}: {exc}")
        return 5
    finally:
        try:
            client.close()
        except Exception:
            pass


if __name__ == "__main__":
    raise SystemExit(main())
