"""
Testes Unitários e de Integração: Cache Redis (Cache-Aside) e Middleware de Latência
VigiMinas (Braúnas/MG).

Cobre:
1. Injeção do header X-Response-Time e log WARNING JSON em requisições lentas.
2. Operações do RedisCache: serialização JSON (sem pickle), TTL, SCAN (nunca KEYS) e fallback BYPASS.
3. Cache-Aside em /api/v1/cnaes (MISS -> grava JSON com TTL 3600s -> HIT sem ir ao banco).
4. Cache-Aside em /api/v1/indicadores/dashboard (MISS -> TTL 120s -> HIT -> invalidação por prefixo após escrita).
5. Fallback silencioso (X-Cache: BYPASS) quando o Redis lança ConnectionError ou TimeoutError.
"""

import asyncio
import fnmatch
import json
import logging
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport
from redis.exceptions import ConnectionError as RedisConnectionError
from redis.exceptions import TimeoutError as RedisTimeoutError

from app.core.cache import (
    CACHE_PREFIX_INDICADORES,
    CACHE_TTL_CNAES_SECONDS,
    CACHE_TTL_INDICADORES_SECONDS,
    RedisCache,
    cache_service,
)
from app.core.config import settings
from app.core.latency_middleware import LatencyMonitoringMiddleware
from app.domain.auth.entities import PerfilUsuario, Usuario
from app.domain.estabelecimentos.entities import (
    CNAE,
    CompetenciaFiscalizacao,
    NivelRiscoCNAE,
)
from app.presentation.dependencies import (
    get_cnae_repository,
    get_current_active_user,
    get_inspecao_repository,
    get_auditoria_repository,
)
from app.presentation.routers.indicadores_router import get_indicadores_read_repo
from app.presentation.routers.ouvidoria_router import get_registrar_denuncia_use_case


class FakeAsyncRedis:
    """Mock em memória para redis.asyncio.Redis suportando GET, SET com TTL, DELETE, SCAN e PING."""

    def __init__(self) -> None:
        self.store: Dict[str, str] = {}
        self.ttls: Dict[str, Optional[int]] = {}
        self.scan_calls: List[Tuple[int, Optional[str], Optional[int]]] = []
        self.keys_called: bool = False

    async def ping(self) -> bool:
        return True

    async def get(self, key: str) -> Optional[str]:
        return self.store.get(key)

    async def set(self, key: str, value: str, ex: Optional[int] = None) -> bool:
        self.store[key] = value
        self.ttls[key] = ex
        return True

    async def delete(self, *keys: str) -> int:
        removed = 0
        for key in keys:
            if key in self.store:
                del self.store[key]
                self.ttls.pop(key, None)
                removed += 1
        return removed

    async def scan(
        self,
        cursor: int = 0,
        match: Optional[str] = None,
        count: Optional[int] = None,
    ) -> Tuple[int, List[str]]:
        self.scan_calls.append((cursor, match, count))
        all_keys = list(self.store.keys())
        if match:
            matched = [k for k in all_keys if fnmatch.fnmatch(k, match)]
        else:
            matched = all_keys
        return 0, matched

    async def keys(self, pattern: str = "*") -> List[str]:
        self.keys_called = True
        raise AssertionError("O comando KEYS não deve ser utilizado; utilize SCAN.")

    async def aclose(self) -> None:
        return None


def _make_fake_user() -> Usuario:
    return Usuario(
        id=uuid.uuid4(),
        nome_completo="Fiscal Teste Cache",
        email="fiscal.cache@braunas.mg.gov.br",
        senha_hash="hash_fake",
        cpf="12345678901",
        perfil=PerfilUsuario.FISCAL_TECNICO,
        is_active=True,
    )


def _make_fake_indicadores_repo() -> AsyncMock:
    repo = AsyncMock()
    ind_base = lambda numero, codigo, titulo: {
        "numero": numero,
        "codigo": codigo,
        "titulo": titulo,
        "descricao": f"Descrição {codigo}",
        "unidade": "%",
        "peso_financeiro_percentual": 5.0,
        "numerador": 5.0,
        "denominador": 10.0,
        "meta_pactuada": 100.0,
        "meta_percentual": 100.0,
        "percentual_alcancado": 50.0,
        "atingiu_meta": False,
        "status": "Em Andamento",
        "pontuacao_alcancada": 2.5,
        "estabelecimentos": [],
        "progresso": {
            "meta_pactuada": 100.0,
            "realizado": 50.0,
            "percentual_atingido": 50.0,
            "status": "Em Andamento",
        },
    }
    repo.obter_resumo_indicadores_universais.return_value = {
        "bloco_universal": {
            "peso_total_percentual": 25.0,
            "pontuacao_total_alcancada": 12.5,
            "percentual_atingido_bloco": 50.0,
            "status_bloco": "Regular",
            "total_indicadores_atingidos": 1,
        },
        "indicador_11": ind_base(11, "IND-11", "Indicador 11"),
        "indicador_12": ind_base(12, "IND-12", "Indicador 12"),
        "indicador_13": ind_base(13, "IND-13", "Indicador 13"),
        "indicador_14": ind_base(14, "IND-14", "Indicador 14"),
        "indicador_15": ind_base(15, "IND-15", "Indicador 15"),
        "total_estabelecimentos_cadastrados": 10,
        "distribuicao_estabelecimentos_por_risco": {"Risco I": 4, "Risco II": 3, "Risco III": 3},
        "total_inspecoes_exercicio": 8,
        "total_alvaras_ativos": 6,
    }
    repo.obter_metas_exercicio.return_value = {
        "meta_inspecoes_vapt": 10,
        "meta_cobertura_risco_1": 100.0,
        "meta_cobertura_risco_2": 100.0,
        "meta_cobertura_risco_3": 100.0,
    }
    repo.obter_resumo_indicador_11_vapt.return_value = {"inspecoes_concluidas": 5}
    repo.obter_cobertura_risco_consolidada.return_value = {
        "risco_3": {"percentual_realizado": 50.0},
        "risco_2": {"percentual_realizado": 50.0},
        "risco_1": {"percentual_realizado": 50.0},
    }
    return repo


# ==============================================================================
# 1. TESTES DO MIDDLEWARE DE LATÊNCIA
# ==============================================================================


@pytest.mark.asyncio
async def test_latency_middleware_injects_x_response_time_header():
    """Valida se o LatencyMonitoringMiddleware calcula e injeta o header X-Response-Time formatado."""
    dummy_app = FastAPI()
    dummy_app.add_middleware(LatencyMonitoringMiddleware)

    @dummy_app.get("/ping")
    async def ping():
        return {"pong": True}

    async with httpx.AsyncClient(transport=ASGITransport(app=dummy_app), base_url="http://test") as client:
        resp = await client.get("/ping")

    assert resp.status_code == 200
    assert "x-response-time" in resp.headers
    val = resp.headers["x-response-time"]
    assert val.endswith("ms")
    num_str = val[:-2]
    latency_float = float(num_str)
    assert latency_float >= 0.0


@pytest.mark.asyncio
async def test_latency_middleware_slow_request_logs_warning_json(caplog):
    """Valida se uma requisição com tempo >= 1.0s emite log estruturado JSON em nível WARNING."""
    dummy_app = FastAPI()
    dummy_app.add_middleware(LatencyMonitoringMiddleware)

    @dummy_app.get("/lenta")
    async def rota_lenta():
        await asyncio.sleep(1.05)
        return {"ok": True}

    with caplog.at_level(logging.WARNING, logger="vigiminas.latency"):
        async with httpx.AsyncClient(transport=ASGITransport(app=dummy_app), base_url="http://test") as client:
            resp = await client.get(
                "/lenta?origem=teste&page=1",
                headers={"X-Forwarded-For": "192.168.1.100"},
            )

    assert resp.status_code == 200
    assert "x-response-time" in resp.headers

    json_logs = []
    for record in caplog.records:
        if record.name == "vigiminas.latency" and record.levelno == logging.WARNING:
            try:
                parsed = json.loads(record.message)
                json_logs.append(parsed)
            except Exception:
                pass

    assert len(json_logs) >= 1, "Log estruturado JSON de latência não foi emitido!"
    slow_log = json_logs[0]
    assert slow_log["alerta"] == "LATENCIA_ELEVADA"
    assert slow_log["method"] == "GET"
    assert slow_log["path"] == "/lenta"
    assert slow_log["status_code"] == 200
    assert slow_log["latency_ms"] >= 1000.0
    assert slow_log["client_ip"] == "192.168.1.100"
    assert slow_log["query_params"] == {"origem": "teste", "page": "1"}


# ==============================================================================
# 2. TESTES UNITÁRIOS DA CAMADA RedisCache
# ==============================================================================


@pytest.mark.asyncio
async def test_redis_cache_disabled_returns_bypass(monkeypatch):
    """Quando CACHE_ENABLED=False, todas as operações operam em modo BYPASS sem tocar no Redis."""
    monkeypatch.setattr(settings, "CACHE_ENABLED", False)
    monkeypatch.setattr(settings, "REDIS_URL", None)

    cache = RedisCache()
    value, status = await cache.get_with_status("visa:cnaes:test")
    assert value is None
    assert status == "BYPASS"
    assert await cache.set("visa:cnaes:test", {"ok": True}, ttl_seconds=60) is False
    assert await cache.delete("visa:cnaes:test") is False
    assert await cache.invalidate_prefix("visa:cnaes:") == 0


@pytest.mark.asyncio
async def test_redis_cache_json_roundtrip_and_scan_invalidation(monkeypatch):
    """Valida serialização JSON, TTL e invalidação por prefixo usando SCAN (múltiplos cursores)."""
    monkeypatch.setattr(settings, "CACHE_ENABLED", True)
    monkeypatch.setattr(settings, "REDIS_URL", "rediss://default:secret@example.upstash.io:6379")

    fake_redis = FakeAsyncRedis()
    cache = RedisCache()
    cache.set_client(fake_redis)

    # MISS inicial
    val, status = await cache.get_with_status("visa:indicadores:dashboard:2026")
    assert val is None
    assert status == "MISS"

    # SET grava em JSON com TTL
    payload = {"ano": 2026, "total": 42}
    ok = await cache.set("visa:indicadores:dashboard:2026", payload, ttl_seconds=120)
    assert ok is True
    assert fake_redis.ttls["visa:indicadores:dashboard:2026"] == 120
    assert json.loads(fake_redis.store["visa:indicadores:dashboard:2026"]) == payload

    # HIT subsequente
    val_hit, status_hit = await cache.get_with_status("visa:indicadores:dashboard:2026")
    assert status_hit == "HIT"
    assert val_hit == payload

    # Outra chave fora do prefixo não deve ser removida
    await cache.set("visa:cnaes:list:all", [{"codigo": "0111-3/01"}], ttl_seconds=3600)

    # Invalidação por prefixo via SCAN
    removed = await cache.invalidate_prefix("visa:indicadores:")
    assert removed == 1
    assert fake_redis.keys_called is False
    assert len(fake_redis.scan_calls) >= 1
    assert fake_redis.scan_calls[0][1] == "visa:indicadores:*"
    assert "visa:indicadores:dashboard:2026" not in fake_redis.store
    assert "visa:cnaes:list:all" in fake_redis.store


@pytest.mark.asyncio
async def test_redis_cache_fallback_bypass_on_connection_and_timeout_errors(monkeypatch, caplog):
    """Se o Redis lançar ConnectionError ou TimeoutError, loga warning e retorna BYPASS sem exceção."""
    monkeypatch.setattr(settings, "CACHE_ENABLED", True)
    monkeypatch.setattr(settings, "REDIS_URL", "rediss://default:secret@example.upstash.io:6379")

    broken_redis = AsyncMock()
    broken_redis.get.side_effect = RedisConnectionError("Falha de conexão TLS com Upstash")
    broken_redis.set.side_effect = RedisTimeoutError("Timeout ao gravar no Redis")
    broken_redis.scan.side_effect = RedisTimeoutError("Timeout no SCAN")

    cache = RedisCache()
    cache.set_client(broken_redis)

    with caplog.at_level(logging.WARNING, logger="vigiminas.cache"):
        val, status = await cache.get_with_status("visa:cnaes:list")
        assert val is None
        assert status == "BYPASS"

        assert await cache.set("visa:cnaes:list", [], ttl_seconds=60) is False
        assert await cache.invalidate_prefix("visa:indicadores:") == 0

    assert any("BYPASS" in rec.message for rec in caplog.records)


# ==============================================================================
# 3. TESTES DE INTEGRAÇÃO CACHE-ASIDE NOS ENDPOINTS (/cnaes e /indicadores)
# ==============================================================================


@pytest.mark.asyncio
async def test_cache_aside_cnaes_miss_then_hit_and_ttl(monkeypatch):
    """
    1ª chamada a GET /api/v1/cnaes -> X-Cache: MISS, consulta banco, grava JSON no Redis com TTL 3600s.
    2ª chamada -> X-Cache: HIT, retorna do Redis sem consultar o repositório novamente.
    """
    from app.main import app

    monkeypatch.setattr(settings, "CACHE_ENABLED", True)
    monkeypatch.setattr(settings, "REDIS_URL", "rediss://default:secret@example.upstash.io:6379")
    fake_redis = FakeAsyncRedis()
    cache_service.set_client(fake_redis)

    mock_repo = AsyncMock()
    fake_cnae = CNAE(
        id=uuid.uuid4(),
        codigo="0111-3/01",
        descricao="Cultivo de arroz",
        grau_risco_padrao=NivelRiscoCNAE.RISCO_I,
        competencia_padrao=CompetenciaFiscalizacao.MUNICIPAL,
        exige_rt=False,
        exige_projeto_arquitetonico=False,
    )
    mock_repo.list_cnaes.return_value = [fake_cnae]

    app.dependency_overrides[get_cnae_repository] = lambda: mock_repo
    app.dependency_overrides[get_current_active_user] = _make_fake_user

    try:
        async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            # 1ª Requisição -> MISS
            resp1 = await client.get("/api/v1/cnaes?busca=arroz&skip=0&limit=50")
            assert resp1.status_code == 200
            assert resp1.headers.get("X-Cache") == "MISS"
            data1 = resp1.json()
            assert len(data1) == 1
            assert data1[0]["codigo"] == "0111-3/01"
            assert mock_repo.list_cnaes.call_count == 1

            # Verifica gravação em JSON com TTL 3600s e prefixo visa:cnaes:
            cnae_keys = [k for k in fake_redis.store if k.startswith("visa:cnaes:")]
            assert len(cnae_keys) == 1
            assert fake_redis.ttls[cnae_keys[0]] == CACHE_TTL_CNAES_SECONDS
            stored_json = json.loads(fake_redis.store[cnae_keys[0]])
            assert stored_json[0]["codigo"] == "0111-3/01"

            # 2ª Requisição -> HIT sem consultar o banco
            resp2 = await client.get("/api/v1/cnaes?busca=arroz&skip=0&limit=50")
            assert resp2.status_code == 200
            assert resp2.headers.get("X-Cache") == "HIT"
            assert resp2.json() == data1
            assert mock_repo.list_cnaes.call_count == 1
    finally:
        app.dependency_overrides.pop(get_cnae_repository, None)
        app.dependency_overrides.pop(get_current_active_user, None)
        cache_service.set_client(None)


@pytest.mark.asyncio
async def test_cache_aside_cnaes_fallback_bypass_when_redis_fails(monkeypatch, caplog):
    """Se o Redis falhar (timeout/conexão), GET /api/v1/cnaes responde 200 com X-Cache: BYPASS."""
    from app.main import app

    monkeypatch.setattr(settings, "CACHE_ENABLED", True)
    monkeypatch.setattr(settings, "REDIS_URL", "rediss://default:secret@example.upstash.io:6379")

    broken_redis = AsyncMock()
    broken_redis.get.side_effect = RedisTimeoutError("Upstash timeout")
    cache_service.set_client(broken_redis)

    mock_repo = AsyncMock()
    fake_cnae = CNAE(
        id=uuid.uuid4(),
        codigo="4711-3/01",
        descricao="Comércio varejista de mercadorias em geral",
        grau_risco_padrao=NivelRiscoCNAE.RISCO_II,
        competencia_padrao=CompetenciaFiscalizacao.MUNICIPAL,
        exige_rt=False,
        exige_projeto_arquitetonico=False,
    )
    mock_repo.list_cnaes.return_value = [fake_cnae]

    app.dependency_overrides[get_cnae_repository] = lambda: mock_repo
    app.dependency_overrides[get_current_active_user] = _make_fake_user

    try:
        with caplog.at_level(logging.WARNING, logger="vigiminas.cache"):
            async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
                resp = await client.get("/api/v1/cnaes?skip=0&limit=10")

        assert resp.status_code == 200
        assert resp.headers.get("X-Cache") == "BYPASS"
        assert resp.json()[0]["codigo"] == "4711-3/01"
        assert mock_repo.list_cnaes.call_count == 1
        assert any("BYPASS" in rec.message for rec in caplog.records)
    finally:
        app.dependency_overrides.pop(get_cnae_repository, None)
        app.dependency_overrides.pop(get_current_active_user, None)
        cache_service.set_client(None)


@pytest.mark.asyncio
async def test_cache_aside_indicadores_dashboard_and_prefix_invalidation_on_write(monkeypatch):
    """
    Valida Cache-Aside no dashboard de indicadores:
    1. GET /api/v1/indicadores/dashboard?ano=2026 -> MISS (grava com TTL 120s).
    2. GET /api/v1/indicadores/dashboard?ano=2026 -> HIT (sem consultar repo).
    3. Escrita relevante (POST /api/v1/denuncias) -> invalida prefixo visa:indicadores: via SCAN.
    4. Próximo GET /api/v1/indicadores/dashboard?ano=2026 -> MISS (consulta repo novamente).
    """
    from app.application.ouvidoria.dtos import DenunciaOutputDTO
    from app.domain.ouvidoria.enums import CanalDenuncia, GravidadeDenuncia, StatusDenuncia
    from app.main import app

    monkeypatch.setattr(settings, "CACHE_ENABLED", True)
    monkeypatch.setattr(settings, "REDIS_URL", "rediss://default:secret@example.upstash.io:6379")
    fake_redis = FakeAsyncRedis()
    cache_service.set_client(fake_redis)

    mock_ind_repo = _make_fake_indicadores_repo()
    mock_registrar_uc = AsyncMock()
    mock_registrar_uc.execute.return_value = DenunciaOutputDTO(
        id=uuid.uuid4(),
        numero_protocolo="DEN-2026-0001",
        data_recebimento=datetime.now(),
        origem=CanalDenuncia.FORMULARIO_WEB,
        gravidade=GravidadeDenuncia.MEDIA,
        status=StatusDenuncia.RECEBIDA,
        estabelecimento_id=None,
        local_denunciado_identificacao="Padaria Central",
        logradouro="Av. JK",
        numero="10",
        bairro="Centro",
        ponto_referencia=None,
        denunciante_anonimo=True,
        denunciante_nome=None,
        denunciante_telefone=None,
        denunciante_email=None,
        url_anexos_evidencias=[],
        fiscal_designado_id=None,
        despacho_coordenacao=None,
        conclusao_apuracao=None,
        resposta_ao_denunciante=None,
        data_encerramento=None,
        finalizado_por=None,
        criado_em=datetime.now(),
    )

    app.dependency_overrides[get_indicadores_read_repo] = lambda: mock_ind_repo
    app.dependency_overrides[get_current_active_user] = _make_fake_user
    app.dependency_overrides[get_registrar_denuncia_use_case] = lambda: mock_registrar_uc

    try:
        async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
            # 1ª consulta -> MISS
            resp1 = await client.get("/api/v1/indicadores/dashboard?ano=2026")
            assert resp1.status_code == 200
            assert resp1.headers.get("X-Cache") == "MISS"
            assert resp1.json()["ano_exercicio"] == 2026
            assert mock_ind_repo.obter_resumo_indicadores_universais.call_count == 1
            assert fake_redis.ttls["visa:indicadores:dashboard:2026"] == CACHE_TTL_INDICADORES_SECONDS

            # 2ª consulta -> HIT
            resp2 = await client.get("/api/v1/indicadores/dashboard?ano=2026")
            assert resp2.status_code == 200
            assert resp2.headers.get("X-Cache") == "HIT"
            assert resp2.json()["ano_exercicio"] == 2026
            assert mock_ind_repo.obter_resumo_indicadores_universais.call_count == 1

            # Operação de escrita relevante (nova denúncia) -> invalida visa:indicadores:* via SCAN
            resp_write = await client.post(
                "/api/v1/denuncias",
                json={
                    "origem": "formulario_web",
                    "gravidade": "media",
                    "local_denunciado_identificacao": "Padaria Central",
                    "relato_denuncia": "Falta de higiene no balcão de atendimento ao público.",
                    "denunciante_anonimo": True,
                },
            )
            assert resp_write.status_code == 201
            assert "visa:indicadores:dashboard:2026" not in fake_redis.store
            assert any(match == f"{CACHE_PREFIX_INDICADORES}*" for _, match, _ in fake_redis.scan_calls)
            assert fake_redis.keys_called is False

            # 3ª consulta -> MISS novamente após invalidação
            resp3 = await client.get("/api/v1/indicadores/dashboard?ano=2026")
            assert resp3.status_code == 200
            assert resp3.headers.get("X-Cache") == "MISS"
            assert mock_ind_repo.obter_resumo_indicadores_universais.call_count == 2
    finally:
        app.dependency_overrides.pop(get_indicadores_read_repo, None)
        app.dependency_overrides.pop(get_current_active_user, None)
        app.dependency_overrides.pop(get_registrar_denuncia_use_case, None)
        cache_service.set_client(None)
