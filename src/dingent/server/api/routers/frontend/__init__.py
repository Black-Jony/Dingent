from fastapi import APIRouter

from .ewas import router as ewas_router
from .genbase import router as genbase_router
from .gwh import router as gwh_router
from .gwh_download import router as gwh_download_router
from .threads import router as threads_router

api_router = APIRouter(tags=["frontend"])

api_router.include_router(threads_router)
api_router.include_router(ewas_router)
api_router.include_router(genbase_router)
api_router.include_router(gwh_router)
api_router.include_router(gwh_download_router)
