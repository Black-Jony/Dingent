from fastapi import APIRouter

from .genbase import router as genbase_router
from .threads import router as threads_router

api_router = APIRouter(tags=["frontend"])

api_router.include_router(threads_router)
api_router.include_router(genbase_router)
