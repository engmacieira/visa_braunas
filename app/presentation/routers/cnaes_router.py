from typing import List, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from app.application.estabelecimentos.dtos import CNAEResponseDTO
from app.core.cache import (
    CACHE_PREFIX_CNAES,
    CACHE_TTL_CNAES_SECONDS,
    cache_service,
)
from app.domain.auth.entities import Usuario
from app.domain.estabelecimentos.entities import NivelRiscoCNAE
from app.domain.estabelecimentos.repositories import ICNAERepository
from app.presentation.dependencies import (
    get_cnae_repository,
    get_current_active_user,
)

router = APIRouter(prefix="/cnaes", tags=["Catálogo de CNAEs e Riscos"])


@router.get(
    "",
    response_model=List[CNAEResponseDTO],
    status_code=status.HTTP_200_OK,
    summary="Listar / Buscar CNAEs",
    description="Retorna a lista paginada de CNAEs com suporte a busca rápida por código ou descrição (autocomplete).",
)
async def list_cnaes(
    response: Response,
    busca: Optional[str] = Query(None, description="Termo para busca em código ou descrição"),
    risco: Optional[NivelRiscoCNAE] = Query(None, description="Filtrar por grau de risco"),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    cnae_repo: ICNAERepository = Depends(get_cnae_repository),
    _: Usuario = Depends(get_current_active_user),
) -> List[CNAEResponseDTO]:
    busca_norm = quote((busca or "").strip().lower(), safe="")
    risco_val = risco.value if risco else "all"
    cache_key = f"{CACHE_PREFIX_CNAES}list:busca={busca_norm}:risco={risco_val}:skip={skip}:limit={limit}"

    cached_data, cache_status = await cache_service.get_with_status(cache_key)
    if cache_status == "HIT" and isinstance(cached_data, list):
        response.headers["X-Cache"] = "HIT"
        return [CNAEResponseDTO.model_validate(item) for item in cached_data]

    cnaes = await cnae_repo.list_cnaes(skip=skip, limit=limit, busca=busca, risco=risco)
    result = [CNAEResponseDTO.model_validate(c) for c in cnaes]

    if cache_status == "MISS":
        await cache_service.set(
            cache_key,
            [item.model_dump(mode="json") for item in result],
            ttl_seconds=CACHE_TTL_CNAES_SECONDS,
        )

    response.headers["X-Cache"] = cache_status
    return result


@router.get(
    "/{codigo}",
    response_model=CNAEResponseDTO,
    status_code=status.HTTP_200_OK,
    summary="Consultar CNAE por Código",
    description="Retorna os parâmetros sanitários regulatórios (grau de risco, exigência de RT/projeto) de um CNAE específico.",
)
async def get_cnae_by_codigo(
    codigo: str,
    response: Response,
    cnae_repo: ICNAERepository = Depends(get_cnae_repository),
    _: Usuario = Depends(get_current_active_user),
) -> CNAEResponseDTO:
    cache_key = f"{CACHE_PREFIX_CNAES}codigo:{quote(codigo.strip(), safe='')}"

    cached_data, cache_status = await cache_service.get_with_status(cache_key)
    if cache_status == "HIT" and isinstance(cached_data, dict):
        response.headers["X-Cache"] = "HIT"
        return CNAEResponseDTO.model_validate(cached_data)

    cnae = await cnae_repo.get_by_codigo(codigo)
    if not cnae:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"CNAE com o código '{codigo}' não encontrado.",
        )

    result = CNAEResponseDTO.model_validate(cnae)
    if cache_status == "MISS":
        await cache_service.set(
            cache_key,
            result.model_dump(mode="json"),
            ttl_seconds=CACHE_TTL_CNAES_SECONDS,
        )

    response.headers["X-Cache"] = cache_status
    return result
